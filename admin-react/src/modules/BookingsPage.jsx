import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearch } from 'wouter';
import {
  restRequest,
  formatCurrency,
  formatIstDate,
  extractIstDate,
  shiftIstDate,
  formatIstDateTime,
} from '../lib/apiClient';
import { formatIstDateDisplay, formatIstTime } from '../lib/dateTime';
import { isStaffActive, staffMatchesCategory } from '../lib/staffFilters';
import { useAuth } from '../lib/authContext';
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
  DateRangePicker,
  Dialog,
  Drawer,
  Input,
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
  PersistenceStatusPill,
} from '../components/OperationalStatePanel';
import { EntitlementHistoryModal } from '../components/EntitlementHistoryModal';
import { CompactKpiStrip } from '../components/CompactKpiStrip';
import { CustomerContextPanel } from '../components/CustomerContextPanel';
import { StaffCalendarView } from '../components/StaffCalendarView';
import { NewBookingModal } from '../components/NewBookingModal';

const BOOKING_STATUS_OPTIONS = [
  { value: 'all', label: 'All Statuses' },
  { value: 'active', label: 'Active' },
  { value: 'paused', label: 'Paused' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'expired', label: 'Expired' },
];

const PAYMENT_STATUS_OPTIONS = [
  { value: 'all', label: 'All Payments' },
  { value: 'unpaid', label: 'Payment Due' },
  { value: 'partial', label: 'Partially Paid' },
  { value: 'paid', label: 'Paid' },
  { value: 'overpaid', label: 'Overpaid' },
  { value: 'legacy_unverified', label: 'Needs Review' },
];

const BOOKING_TYPE_OPTIONS = [
  { value: 'all', label: 'All Types' },
  { value: 'package', label: 'Package / Plan' },
  { value: 'one_time', label: 'One-Time Service' },
];

const CATEGORY_OPTIONS = [
  { value: 'all', label: 'All Categories' },
  { value: 'dcc', label: 'Daily Cleaning (DCC)' },
  { value: 'car_wash', label: 'Car Wash' },
  { value: 'detailing', label: 'Detailing' },
  { value: 'solar', label: 'Solar Cleaning' },
];

const ASSIGNED_OPTIONS = [
  { value: 'all', label: 'All Assignments' },
  { value: 'assigned', label: 'Staff Assigned' },
  { value: 'unassigned', label: 'Needs Assignment' },
];

const CATEGORY_LABELS = {
  dcc: 'Daily Cleaning',
  car_wash: 'Car Wash',
  solar: 'Solar Cleaning',
  detailing: 'Detailing',
};

function normalizeCategory(raw) {
  const s = String(raw || '').toLowerCase().trim();
  if (s === 'daily_car_cleaning' || s === 'dcc') return 'dcc';
  if (s === 'car_washing' || s === 'car_wash') return 'car_wash';
  if (s === 'solar_cleaning' || s === 'solar') return 'solar';
  if (s === 'interior_detailing' || s === 'exterior_detailing' || s === 'detailing') return 'detailing';
  return s || 'unknown';
}

function getBookingCategory(b) {
  if (!b) return 'unknown';
  const explicit = normalizeCategory(b.resolved_category || b.service_category);
  if (['dcc', 'car_wash', 'solar', 'detailing'].includes(explicit)) return explicit;
  if (/daily car cleaning|\bdcc\b/i.test(`${b.service_name || ''} ${b.package_name || ''}`)) return 'dcc';
  if (b.frequency === 'daily' || b.frequency === 'alternate') return 'dcc';
  if (b.asset_type === 'solar') return 'solar';
  return normalizeCategory(b.service_name || b.package_name);
}

function getBookingType(b) {
  if (b?.package_id) return 'package';
  if (b?.frequency === 'daily' || b?.frequency === 'alternate') return 'package';
  return 'one_time';
}

function isBookingAssigned(b, jobsByBookingId) {
  if (!b) return false;
  if (b.route_id || b.assigned_dcc_staff_id) return true;
  const linked = jobsByBookingId?.get(String(b.id)) || [];
  return linked.some((j) => Boolean(j.assigned_staff_id));
}

function formatPaymentLabel(raw) {
  const val = String(raw || 'unpaid').toLowerCase();
  if (val === 'unpaid') return 'Payment Due';
  if (val === 'partial') return 'Partial';
  if (val === 'paid') return 'Paid';
  if (val === 'overpaid') return 'Overpaid';
  if (val === 'legacy_unverified') return 'Needs Review';
  return val.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
}

function mapLegacyTab(tab) {
  if (tab === 'unassigned') return 'list';
  if (tab === 'calendar' || tab === 'slots' || tab === 'list') return tab;
  return 'list';
}

export default function BookingsPage() {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const wouterSearch = useSearch();

  const canManageBookings = hasPermission('ops.bookings.manage');
  const canReadCustomers = hasPermission('crm.customers.read');
  const canAssignWork = hasPermission('workforce.operations.assign') || canManageBookings;
  const canManageCalendar = hasPermission('org.zone.manage') || canManageBookings;
  const canReadWorkforce = hasPermission('workforce.staff.read') || canManageBookings;

  const urlParams = useMemo(() => parseDrillDownSearch(wouterSearch), [wouterSearch]);

  const [activeTab, setActiveTab] = useState(mapLegacyTab(urlParams.tab));
  const [search, setSearch] = useState(urlParams.search || '');
  const [bookingTypeFilter, setBookingTypeFilter] = useState('all');
  const [categoryFilter, setCategoryFilter] = useState(urlParams.category || 'all');
  const [statusFilter, setStatusFilter] = useState(urlParams.status || 'all');
  const [paymentFilter, setPaymentFilter] = useState(urlParams.paymentStatus || 'all');
  const [assignedFilter, setAssignedFilter] = useState(
    urlParams.tab === 'unassigned' ? 'unassigned' : (urlParams.assigned || 'all')
  );
  const [dateRange, setDateRange] = useState({ startDate: '', endDate: urlParams.date || '' });
  const [calendarDate, setCalendarDate] = useState(urlParams.date || formatIstDate());

  // Time Slots tab state
  const [slotDate, setSlotDate] = useState(urlParams.date || formatIstDate());
  const [slotServiceId, setSlotServiceId] = useState('');
  const [closurePreview, setClosurePreview] = useState(null);
  const [reserveTargetSlot, setReserveTargetSlot] = useState(null);
  const [reserveIdempotencyKey, setReserveIdempotencyKey] = useState('');
  const [replaceOverrideConfirm, setReplaceOverrideConfirm] = useState(null);
  const [lastReservation, setLastReservation] = useState(null);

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

  const [orgScope, setOrgScope] = useState({
    businessUnitId: urlParams.businessUnitId || '',
    cityId: urlParams.cityId || '',
    zoneId: urlParams.zoneId || '',
  });

  // Modals & Drawers
  const [newBookingState, setNewBookingState] = useState({
    open: false,
    flow: '',
    customerId: '',
    date: '',
    time: '',
    staffId: '',
  });
  const [selectedBooking, setSelectedBooking] = useState(null);
  const [historyModalTarget, setHistoryModalTarget] = useState(null);
  const [editModalBooking, setEditModalBooking] = useState(null);
  const [editForm, setEditForm] = useState({ status: 'active', frequency: '', startDate: '', endDate: '', totalAmount: '', notes: '', reason: '' });
  const [editError, setEditError] = useState(null);
  const [cancelBookingTarget, setCancelBookingTarget] = useState(null);
  const [cancelForm, setCancelForm] = useState({ reason: '', remarks: '', settlementMode: 'keep', settledAmount: '' });
  const [scheduleJobTarget, setScheduleJobTarget] = useState(null);
  const [scheduleJobForm, setScheduleJobForm] = useState({
    scheduledDate: formatIstDate(),
    consumableId: '',
    scheduledTime: '',
    assignedStaffId: '',
    notes: '',
  });
  const [assignJobTarget, setAssignJobTarget] = useState(null);
  const [assignStaffId, setAssignStaffId] = useState('');
  const [rescheduleTarget, setRescheduleTarget] = useState(null);
  const [rescheduleForm, setRescheduleForm] = useState({ scheduledDate: formatIstDate(), scheduledTime: '', staffId: '', reason: '' });

  useEffect(() => {
    if (urlParams.tab) {
      setActiveTab(mapLegacyTab(urlParams.tab));
      if (urlParams.tab === 'unassigned') setAssignedFilter('unassigned');
    }
    if (urlParams.search !== undefined) setSearch(urlParams.search);
    if (urlParams.status) setStatusFilter(urlParams.status);
    if (urlParams.paymentStatus) setPaymentFilter(urlParams.paymentStatus);
    if (urlParams.category) setCategoryFilter(urlParams.category);
    if (urlParams.assigned) setAssignedFilter(urlParams.assigned);
    if (urlParams.date) setCalendarDate(urlParams.date);
    const sp = new URLSearchParams(wouterSearch || '');
    if (sp.get('newBooking') === '1' && canManageBookings) {
      setNewBookingState({
        open: true,
        flow: sp.get('flow') || '',
        customerId: sp.get('customerId') || urlParams.customerId || '',
        date: sp.get('date') || '',
        time: '',
        staffId: '',
      });
      updateCurrentQueryParams({ newBooking: '', customerId: '', flow: '' });
    }
    setOrgScope({
      businessUnitId: urlParams.businessUnitId || '',
      cityId: urlParams.cityId || '',
      zoneId: urlParams.zoneId || '',
    });
  }, [urlParams, wouterSearch, canManageBookings]);

  // Core Queries (single authoritative bookings fetch — no duplicate registry query!)
  const bookingsQuery = useQuery({
    queryKey: ['bookings'],
    queryFn: () => restRequest('/api/v1/bookings?limit=500'),
    staleTime: 25_000,
  });

  const jobsQuery = useQuery({
    queryKey: ['special-jobs', 'bookings-view'],
    queryFn: () => restRequest('/api/v1/bookings/special-jobs'),
    staleTime: 25_000,
  });

  const unassignedDccQuery = useQuery({
    queryKey: ['unassigned-dcc-vehicles'],
    queryFn: () => restRequest('/api/v1/ops/routes/unassigned-vehicles'),
    staleTime: 30_000,
  });

  const routesQuery = useQuery({
    queryKey: ['routes', 'bookings-calendar'],
    queryFn: () => restRequest('/api/v1/ops/routes?activeOnly=true'),
    enabled: activeTab === 'calendar',
    staleTime: 60_000,
  });

  const staffQuery = useQuery({
    queryKey: ['staff-list', 'active'],
    queryFn: () => restRequest('/api/v1/workforce/staff?status=active'),
    staleTime: 120_000,
  });

  const leaveRequestsQuery = useQuery({
    queryKey: ['leave-requests', 'approved'],
    queryFn: () => restRequest('/api/v1/workforce/leave-requests?status=approved&limit=200'),
    enabled: Boolean(canReadWorkforce && (activeTab === 'calendar' || newBookingState.open)),
    staleTime: 60_000,
  });

  const packagesQuery = useQuery({
    queryKey: ['package-catalog'],
    queryFn: () => restRequest('/api/v1/catalogue/packages'),
    staleTime: 120_000,
  });

  const servicesQuery = useQuery({
    queryKey: ['services-catalog'],
    queryFn: () => restRequest('/api/v1/catalogue/services'),
    staleTime: 120_000,
  });

  const slotsQuery = useQuery({
    queryKey: ['booking-slots', activeTab === 'calendar' ? calendarDate : slotDate, slotServiceId, orgScope.businessUnitId, orgScope.cityId, orgScope.zoneId],
    queryFn: () => {
      const targetDate = activeTab === 'calendar' ? calendarDate : slotDate;
      const params = new URLSearchParams({ date: targetDate });
      if (activeTab === 'slots' && slotServiceId) params.set('serviceId', slotServiceId);
      if (orgScope.businessUnitId) params.set('businessUnitId', orgScope.businessUnitId);
      if (orgScope.cityId) params.set('cityId', orgScope.cityId);
      if (orgScope.zoneId) params.set('zoneId', orgScope.zoneId);
      return restRequest(`/api/v1/bookings/slots?${params.toString()}`);
    },
    enabled: activeTab === 'slots' || activeTab === 'calendar',
    staleTime: 20_000,
  });

  const dateOverrideQuery = useQuery({
    queryKey: ['booking-date-override', dateOverrideForm.date, orgScope],
    queryFn: () => {
      const params = new URLSearchParams({ date: dateOverrideForm.date });
      if (orgScope.businessUnitId) params.set('businessUnitId', orgScope.businessUnitId);
      if (orgScope.cityId) params.set('cityId', orgScope.cityId);
      if (orgScope.zoneId) params.set('zoneId', orgScope.zoneId);
      return restRequest(`/api/v1/bookings/calendar/date-override?${params.toString()}`);
    },
    enabled: activeTab === 'slots' && Boolean(dateOverrideForm.date),
    staleTime: 10_000,
  });

  const calendarHistoryQuery = useQuery({
    queryKey: ['booking-calendar-history', orgScope],
    queryFn: () => {
      const params = new URLSearchParams({ limit: '25' });
      if (orgScope.businessUnitId) params.set('businessUnitId', orgScope.businessUnitId);
      if (orgScope.cityId) params.set('cityId', orgScope.cityId);
      if (orgScope.zoneId) params.set('zoneId', orgScope.zoneId);
      return restRequest(`/api/v1/bookings/calendar/history?${params.toString()}`);
    },
    enabled: activeTab === 'slots',
    staleTime: 30_000,
  });

  const selectedCustomerProfileQuery = useQuery({
    queryKey: ['customer-profile', selectedBooking?.customer_id],
    queryFn: () => restRequest(`/api/v1/crm/customers/${encodeURIComponent(selectedBooking.customer_id)}/profile`),
    enabled: Boolean(canReadCustomers && selectedBooking?.customer_id),
  });

  const cancelPreviewQuery = useQuery({
    queryKey: ['booking-cancel-preview', cancelBookingTarget?.id],
    queryFn: () => restRequest(`/api/v1/bookings/${encodeURIComponent(cancelBookingTarget.id)}/cancellation-preview`),
    enabled: Boolean(cancelBookingTarget?.id && canManageBookings),
  });

  const scheduleEntitlementsQuery = useQuery({
    queryKey: ['booking-entitlements', scheduleJobTarget?.id, scheduleJobForm.scheduledDate],
    queryFn: () =>
      restRequest(
        `/api/v1/bookings/${encodeURIComponent(scheduleJobTarget.id)}/entitlements?date=${encodeURIComponent(scheduleJobForm.scheduledDate)}`
      ),
    enabled: Boolean(scheduleJobTarget?.id),
  });

  const scheduleEntitlements = scheduleEntitlementsQuery.data?.entitlements || [];
  const selectedScheduleEntitlement =
    scheduleEntitlements.find((e) => String(e.id) === String(scheduleJobForm.consumableId)) || null;

  const scheduleSlotsQuery = useQuery({
    queryKey: ['entitlement-slots', selectedScheduleEntitlement?.service_id, scheduleJobForm.scheduledDate],
    queryFn: () =>
      restRequest(
        `/api/v1/bookings/slots?date=${encodeURIComponent(scheduleJobForm.scheduledDate)}&serviceId=${encodeURIComponent(selectedScheduleEntitlement.service_id)}`
      ),
    enabled: Boolean(scheduleJobTarget?.id && selectedScheduleEntitlement?.service_id && selectedScheduleEntitlement?.eligible),
  });

  const bookings = bookingsQuery.data?.bookings || [];
  const bookingsPersistence = bookingsQuery.data?.persistenceMode || (bookingsQuery.isSuccess ? 'postgresql' : 'unknown');
  const jobs = jobsQuery.data?.jobs || [];
  const unassignedDccVehicles = unassignedDccQuery.data?.unassigned || unassignedDccQuery.data?.vehicles || [];
  const routes = routesQuery.data?.routes || [];
  const staffList = staffQuery.data?.staff || staffQuery.data?.staffList || [];
  const leaveRequests = leaveRequestsQuery.data?.leaveRequests || leaveRequestsQuery.data?.requests || [];
  const packages = packagesQuery.data?.packages || packagesQuery.data?.catalog || [];
  const services = servicesQuery.data?.services || [];

  const nonDccServices = useMemo(
    () => services.filter((s) => s.is_active !== false && s.category !== 'dcc'),
    [services]
  );

  // Sync default service picker on Time Slots tab so real duration-aware slots load automatically
  useEffect(() => {
    if (activeTab === 'slots' && !slotServiceId && nonDccServices.length > 0) {
      const withDuration = nonDccServices.find((s) => Number(s.duration_minutes) > 0) || nonDccServices[0];
      if (withDuration?.id) setSlotServiceId(withDuration.id);
    }
  }, [activeTab, slotServiceId, nonDccServices]);

  // Sync operating hours config (respecting BOTH working_days and weekly_off_days!)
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

  const jobsByBookingId = useMemo(() => {
    const map = new Map();
    for (const j of jobs) {
      if (!j?.booking_id || String(j.status || '').toLowerCase() === 'cancelled') continue;
      const key = String(j.booking_id);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(j);
    }
    return map;
  }, [jobs]);

  const filteredBookings = useMemo(() => {
    const q = search.trim().toLowerCase();
    return bookings.filter((b) => {
      if (!matchesOrgScopeParams(b, orgScope)) return false;
      if (bookingTypeFilter !== 'all' && getBookingType(b) !== bookingTypeFilter) return false;
      if (statusFilter !== 'all' && String(b.status || '').toLowerCase() !== statusFilter) return false;
      if (paymentFilter !== 'all' && String(b.payment_status || 'unpaid').toLowerCase() !== paymentFilter) return false;
      if (categoryFilter !== 'all' && getBookingCategory(b) !== categoryFilter) return false;
      const assigned = isBookingAssigned(b, jobsByBookingId);
      if (assignedFilter === 'unassigned' && assigned) return false;
      if (assignedFilter === 'assigned' && !assigned) return false;
      if (dateRange.startDate || dateRange.endDate) {
        const s = extractIstDate(b.start_date);
        const e = extractIstDate(b.end_date) || s;
        if (dateRange.startDate && e && e < dateRange.startDate) return false;
        if (dateRange.endDate && s && s > dateRange.endDate) return false;
      }
      if (q) {
        const hay = [
          b.customer_name,
          b.customer_phone,
          b.customer_code,
          b.booking_code,
          b.registration_no,
          b.package_name,
          b.service_name,
          b.route_name,
          b.location_label,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [bookings, orgScope, bookingTypeFilter, statusFilter, paymentFilter, categoryFilter, assignedFilter, dateRange, search, jobsByBookingId]);

  const unassignedJobs = useMemo(
    () =>
      jobs.filter(
        (j) =>
          matchesOrgScopeParams(j, orgScope) &&
          !j.assigned_staff_id &&
          !['cancelled', 'verified', 'completed'].includes(String(j.status || '').toLowerCase())
      ),
    [jobs, orgScope]
  );

  const kpis = useMemo(() => {
    const scoped = bookings.filter((b) => matchesOrgScopeParams(b, orgScope));
    const active = scoped.filter((b) => String(b.status || '').toLowerCase() === 'active').length;
    const unpaidOrPartial = scoped.filter(
      (b) =>
        String(b.status || '').toLowerCase() !== 'cancelled' &&
        ['unpaid', 'partial', 'legacy_unverified'].includes(String(b.payment_status || 'unpaid').toLowerCase())
    ).length;
    const totalDue = scoped
      .filter((b) => String(b.status || '').toLowerCase() !== 'cancelled')
      .reduce((acc, b) => acc + Math.max(0, Number(b.total_amount || 0) - Number(b.paid_amount || 0)), 0);
    return {
      total: scoped.length,
      active,
      unpaidOrPartial,
      totalDue,
      needsAssignment: unassignedJobs.length + unassignedDccVehicles.length,
    };
  }, [bookings, orgScope, unassignedJobs.length, unassignedDccVehicles.length]);

  const syncUrl = (patch) => {
    updateCurrentQueryParams({
      tab: patch.tab ?? activeTab,
      status: patch.status ?? statusFilter,
      paymentStatus: patch.paymentStatus ?? paymentFilter,
      category: patch.category ?? categoryFilter,
      assigned: patch.assigned ?? assignedFilter,
      date: patch.date ?? calendarDate,
      search: patch.search ?? search,
    });
  };

  const clearAllFilters = () => {
    setSearch('');
    setBookingTypeFilter('all');
    setCategoryFilter('all');
    setStatusFilter('all');
    setPaymentFilter('all');
    setAssignedFilter('all');
    setDateRange({ startDate: '', endDate: '' });
    setOrgScope({ businessUnitId: '', cityId: '', zoneId: '' });
    updateCurrentQueryParams({
      tab: activeTab,
      status: '',
      paymentStatus: '',
      category: '',
      assigned: '',
      date: '',
      search: '',
      businessUnitId: '',
      cityId: '',
      zoneId: '',
    });
  };

  // Mutations
  const updateBookingMutation = useMutation({
    mutationFn: (body) =>
      restRequest(`/api/v1/bookings/${encodeURIComponent(body.bookingId || body.id)}`, { method: 'PATCH', body }),
    onSuccess: (res) => {
      setEditError(null);
      toast.success('Booking updated.');
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      if (selectedBooking && res?.booking && selectedBooking.id === res.booking.id) {
        setSelectedBooking((prev) => ({ ...prev, ...res.booking }));
      }
      setEditModalBooking(null);
    },
    onError: (err) => {
      const msg = err?.message || 'Failed to update booking';
      setEditError(msg);
      toast.error(msg);
    },
  });

  const cancelBookingMutation = useMutation({
    mutationFn: (body) =>
      restRequest(`/api/v1/bookings/${encodeURIComponent(body.bookingId || body.id)}/cancel-and-settle`, { method: 'POST', body }),
    onSuccess: () => {
      toast.success('Booking cancelled and settled.');
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['special-jobs'] });
      setCancelBookingTarget(null);
      setSelectedBooking(null);
    },
    onError: (err) => toast.error(err?.message || 'Failed to cancel booking'),
  });

  const scheduleVisitV1Mutation = useMutation({
    mutationFn: ({ bookingId, ...body }) =>
      restRequest(`/api/v1/bookings/${encodeURIComponent(bookingId)}/visits/schedule`, { method: 'POST', body }),
    onSuccess: () => {
      toast.success('Service visit scheduled & entitlement reserved.');
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['special-jobs'] });
      queryClient.invalidateQueries({ queryKey: ['booking-entitlements'] });
      setScheduleJobTarget(null);
    },
    onError: (err) => toast.error(err?.message || 'Failed to schedule service visit'),
  });

  const assignJobMutation = useMutation({
    mutationFn: (body) =>
      restRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(body.jobId || body.id)}/assign`, { method: 'POST', body }),
    onSuccess: () => {
      toast.success('Staff assigned to service visit.');
      queryClient.invalidateQueries({ queryKey: ['special-jobs'] });
      setAssignJobTarget(null);
      setAssignStaffId('');
    },
    onError: (err) => toast.error(err?.message || 'Failed to assign staff'),
  });

  const rescheduleJobMutation = useMutation({
    mutationFn: (body) =>
      restRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(body.jobId || body.id)}/reschedule`, { method: 'POST', body }),
    onSuccess: () => {
      toast.success('Service visit rescheduled.');
      queryClient.invalidateQueries({ queryKey: ['special-jobs'] });
      setRescheduleTarget(null);
    },
    onError: (err) => toast.error(err?.message || 'Failed to reschedule visit'),
  });

  const reserveSlotMutation = useMutation({
    mutationFn: (payload) =>
      restRequest('/api/v1/bookings/slots/reserve', { method: 'POST', body: payload }),
    onSuccess: async (res) => {
      setLastReservation(res?.reservation || res);
      await queryClient.invalidateQueries({ queryKey: ['booking-slots'] });
      toast.success('15-minute slot hold reserved.');
    },
    onError: (err) => toast.error(err?.message || 'Unable to reserve slot.'),
  });

  const previewClosureMutation = useMutation({
    mutationFn: (payload) =>
      restRequest('/api/v1/bookings/calendar/closures/preview', { method: 'POST', body: payload }),
    onSuccess: (res) => {
      setClosurePreview(res);
      toast.info('Closure impact preview calculated.');
    },
    onError: (err) => toast.error(err?.message || 'Unable to preview closure impact.'),
  });

  const saveCalendarConfigMutation = useMutation({
    mutationFn: (body) => restRequest('/api/v1/bookings/calendar/config', { method: 'POST', body }),
    onSuccess: () => {
      toast.success('Weekly operating hours saved.');
      queryClient.invalidateQueries({ queryKey: ['booking-slots'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to save operating hours'),
  });

  const saveDateOverrideMutation = useMutation({
    mutationFn: (body) => restRequest('/api/v1/bookings/calendar/date-override', { method: 'POST', body }),
    onSuccess: (res) => {
      toast.success(`Date override saved for ${res?.date || dateOverrideForm.date}.`);
      queryClient.invalidateQueries({ queryKey: ['booking-date-override'] });
      queryClient.invalidateQueries({ queryKey: ['booking-slots'] });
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
    mutationFn: (dateStr) => {
      const params = new URLSearchParams({ date: dateStr });
      if (orgScope.businessUnitId) params.set('businessUnitId', orgScope.businessUnitId);
      if (orgScope.cityId) params.set('cityId', orgScope.cityId);
      if (orgScope.zoneId) params.set('zoneId', orgScope.zoneId);
      return restRequest(`/api/v1/bookings/calendar/date-override?${params.toString()}`, { method: 'DELETE' });
    },
    onSuccess: () => {
      toast.success('Restored weekly default hours for this date.');
      queryClient.invalidateQueries({ queryKey: ['booking-date-override'] });
      queryClient.invalidateQueries({ queryKey: ['booking-slots'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to restore weekly default'),
  });

  const addClosureMutation = useMutation({
    mutationFn: (body) => restRequest('/api/v1/bookings/calendar/closures', { method: 'POST', body }),
    onSuccess: () => {
      toast.success('Holiday / closure saved.');
      queryClient.invalidateQueries({ queryKey: ['booking-slots'] });
      setClosurePreview(null);
      setClosureForm((f) => ({ ...f, reason: '' }));
    },
    onError: (err) => toast.error(err?.message || 'Failed to add closure'),
  });

  // Booking Detail helpers
  const selectedProfile = selectedCustomerProfileQuery.data?.profile;
  const selectedBookingConsumables = useMemo(() => {
    if (!selectedBooking || !selectedProfile?.consumables) return [];
    return selectedProfile.consumables.filter((c) => String(c.booking_id) === String(selectedBooking.id));
  }, [selectedBooking, selectedProfile]);

  const canScheduleSelectedBooking = useMemo(() => {
    if (!selectedBooking) return false;
    if (['cancelled', 'expired', 'completed'].includes(selectedBooking.status)) return false;
    const hasSchedulable = selectedBookingConsumables.some(
      (c) =>
        c.cadence_mode !== 'dcc_recurring' &&
        Math.max(0, Number(c.total_qty || 0) - Number(c.reserved_qty || 0) - Number(c.consumed_qty || 0)) > 0
    );
    if (hasSchedulable) return true;
    return getBookingCategory(selectedBooking) !== 'dcc' && Number(selectedBooking.remaining_count ?? 0) > 0;
  }, [selectedBooking, selectedBookingConsumables]);

  const selectedBookingJobs = useMemo(
    () => (selectedBooking ? jobs.filter((j) => String(j.booking_id) === String(selectedBooking.id)) : []),
    [selectedBooking, jobs]
  );

  // Real backend slots only — NEVER fabricate fake capacity-8 slots!
  const realSlots = Array.isArray(slotsQuery.data?.slots) ? slotsQuery.data.slots : [];

  const bookingColumns = [
    {
      key: 'customer',
      label: 'Customer',
      sortable: true,
      sortValue: (b) => b.customer_name || '',
      render: (b) => (
        <div className="min-w-0">
          <p className="font-semibold text-slate-900 truncate">{b.customer_name || '—'}</p>
          <p className="text-[11px] text-slate-500">{b.customer_phone || b.customer_code || '—'}</p>
        </div>
      ),
    },
    {
      key: 'asset',
      label: 'Vehicle / Asset',
      render: (b) => (
        <span className="text-xs font-medium text-slate-800 whitespace-nowrap">
          {b.asset_type === 'solar'
            ? `Solar (${b.panel_count || '?'} panels)`
            : b.registration_no || 'Vehicle'}
        </span>
      ),
    },
    {
      key: 'service',
      label: 'Service / Package',
      sortable: true,
      sortValue: (b) => b.package_name || b.service_name || '',
      render: (b) => {
        const cat = getBookingCategory(b);
        return (
          <div className="min-w-0">
            <p className="font-medium text-slate-900 truncate">{b.package_name || b.service_name || 'Service'}</p>
            <p className="text-[11px] text-slate-500">
              {CATEGORY_LABELS[cat] || cat}
              {cat !== 'dcc' && b.total_count > 0 ? ` · ${b.remaining_count ?? 0}/${b.total_count} left` : ''}
            </p>
          </div>
        );
      },
    },
    {
      key: 'type',
      label: 'Type',
      render: (b) => {
        const isPkg = getBookingType(b) === 'package';
        return <StatusBadge label={isPkg ? 'Package' : 'One-Time'} tone={isPkg ? 'info' : 'neutral'} className="whitespace-nowrap" />;
      },
    },
    {
      key: 'dates',
      label: 'Schedule',
      sortable: true,
      sortValue: (b) => b.start_date || '',
      render: (b) => (
        <div className="text-[11px] text-slate-700 whitespace-nowrap tabular-nums">
          <p className="font-medium">{formatIstDateDisplay(b.start_date, { compact: true })}</p>
          <p className="text-slate-500">{b.end_date ? `to ${formatIstDateDisplay(b.end_date, { compact: true })}` : 'Single / Open'}</p>
        </div>
      ),
    },
    {
      key: 'status',
      label: 'Status',
      sortable: true,
      sortValue: (b) => b.status || '',
      render: (b) => (
        <StatusBadge
          label={String(b.status || 'active').replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase())}
          tone={statusToneFor(b.status)}
          dot
        />
      ),
    },
    {
      key: 'payment',
      label: 'Payment',
      sortable: true,
      sortValue: (b) => b.payment_status || 'unpaid',
      render: (b) => {
        const payStatus = String(b.payment_status || 'unpaid').toLowerCase();
        const due = Math.max(0, Number(b.total_amount || 0) - Number(b.paid_amount || 0));
        const tone = payStatus === 'paid' ? 'success' : payStatus === 'partial' ? 'warning' : payStatus === 'legacy_unverified' ? 'info' : 'danger';
        return (
          <div className="whitespace-nowrap">
            <StatusBadge label={formatPaymentLabel(payStatus)} tone={tone} />
            <p className="text-[11px] text-slate-600 tabular-nums mt-0.5">
              {due > 0 ? `Due ${formatCurrency(due)}` : formatCurrency(b.total_amount || 0)}
            </p>
          </div>
        );
      },
    },
    {
      key: 'assignment',
      label: 'Staff',
      render: (b) => {
        const linked = jobsByBookingId.get(String(b.id)) || [];
        if (b.route_name) {
          return (
            <div className="text-[11px] whitespace-nowrap">
              <p className="font-semibold text-sky-800 truncate">{b.route_name}</p>
              <p className="text-slate-500 truncate">{b.assigned_dcc_staff_name || 'No cleaner'}</p>
            </div>
          );
        }
        if (b.assigned_dcc_staff_name) {
          return <span className="text-xs font-medium text-slate-800 whitespace-nowrap">{b.assigned_dcc_staff_name}</span>;
        }
        if (linked.length > 0) {
          const unassigned = linked.filter((j) => !j.assigned_staff_id).length;
          return (
            <StatusBadge
              label={unassigned > 0 ? `${unassigned} Unassigned` : linked.find((j) => j.assigned_staff_name)?.assigned_staff_name || 'Assigned'}
              tone={unassigned > 0 ? 'warning' : 'success'}
              className="whitespace-nowrap"
            />
          );
        }
        return <StatusBadge label="Needs Staff" tone="warning" className="whitespace-nowrap" />;
      },
    },
    {
      key: 'next',
      label: 'Next Action',
      render: (b) => {
        const isDcc = getBookingCategory(b) === 'dcc';
        const linked = jobsByBookingId.get(String(b.id)) || [];
        const unassignedVisit = linked.find((j) => !j.assigned_staff_id && !['cancelled', 'completed', 'verified'].includes(j.status));
        if (unassignedVisit && canAssignWork) {
          return (
            <Button
              size="xs"
              variant="primary"
              onClick={(e) => {
                e.stopPropagation();
                setAssignJobTarget(unassignedVisit);
                setAssignStaffId('');
              }}
            >
              Assign Staff
            </Button>
          );
        }
        if (isDcc && !b.route_id && b.status === 'active') {
          return (
            <Link href="/routes" onClick={(e) => e.stopPropagation()}>
              <Button size="xs" variant="secondary" icon="alt_route" className="whitespace-nowrap">
                Route
              </Button>
            </Link>
          );
        }
        return (
          <Button
            size="xs"
            variant="ghost"
            onClick={(e) => {
              e.stopPropagation();
              setSelectedBooking(b);
            }}
          >
            View
          </Button>
        );
      },
    },
  ];

  const openEditModal = (booking) => {
    setEditError(null);
    setEditModalBooking(booking);
    setEditForm({
      status: booking.status || 'active',
      frequency: booking.frequency || '',
      startDate: extractIstDate(booking.start_date) || '',
      endDate: extractIstDate(booking.end_date) || '',
      totalAmount: booking.total_amount !== undefined && booking.total_amount !== null ? String(booking.total_amount) : '',
      notes: booking.notes || '',
      reason: '',
    });
  };

  const openScheduleModal = (booking) => {
    setScheduleJobTarget(booking);
    setScheduleJobForm({
      scheduledDate: formatIstDate(),
      consumableId: '',
      scheduledTime: '',
      assignedStaffId: '',
      notes: '',
    });
  };

  return (
    <div className="space-y-3">
      {/* Compact Header Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3 py-2">
        <div className="flex items-center gap-2.5 flex-wrap">
          <PersistenceStatusPill persistenceMode={bookingsPersistence} />
          <span className="text-xs text-slate-600">
            <strong className="text-slate-900">{kpis.active}</strong> active plan{kpis.active === 1 ? '' : 's'}
            {kpis.needsAssignment > 0 ? (
              <>
                {' · '}
                <strong className="text-amber-700">{kpis.needsAssignment}</strong> needing staff/route
              </>
            ) : null}
          </span>
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="ghost"
            icon="refresh"
            loading={bookingsQuery.isFetching || jobsQuery.isFetching}
            onClick={() => {
              bookingsQuery.refetch();
              jobsQuery.refetch();
              unassignedDccQuery.refetch();
            }}
          >
            Refresh
          </Button>
          <Link href="/operations">
            <Button size="sm" variant="secondary" icon="engineering">
              Daily Operations →
            </Button>
          </Link>
          {canManageBookings ? (
            <Button
              size="sm"
              variant="primary"
              icon="add_circle"
              onClick={() => setNewBookingState({ open: true, flow: '', customerId: '', date: '', time: '', staffId: '' })}
            >
              New Booking
            </Button>
          ) : null}
        </div>
      </div>

      {/* Slim Clickable KPI Strip */}
      <CompactKpiStrip
        items={[
          {
            id: 'total',
            label: 'Total Bookings',
            value: kpis.total,
            icon: 'event_note',
            tone: 'info',
            active: activeTab === 'list' && statusFilter === 'all' && paymentFilter === 'all' && assignedFilter === 'all',
            onClick: () => {
              setActiveTab('list');
              setStatusFilter('all');
              setPaymentFilter('all');
              setAssignedFilter('all');
            },
          },
          {
            id: 'active',
            label: 'Active Plans',
            value: kpis.active,
            hint: 'Live now',
            icon: 'check_circle',
            tone: 'success',
            active: activeTab === 'list' && statusFilter === 'active',
            onClick: () => {
              setActiveTab('list');
              setStatusFilter(statusFilter === 'active' ? 'all' : 'active');
            },
          },
          {
            id: 'due',
            label: 'Payment Due',
            value: formatCurrency(kpis.totalDue),
            hint: `${kpis.unpaidOrPartial} booking${kpis.unpaidOrPartial === 1 ? '' : 's'}`,
            icon: 'payments',
            tone: kpis.unpaidOrPartial > 0 ? 'warning' : 'neutral',
            active: activeTab === 'list' && paymentFilter === 'unpaid',
            onClick: () => {
              setActiveTab('list');
              setPaymentFilter(paymentFilter === 'unpaid' ? 'all' : 'unpaid');
            },
          },
          {
            id: 'unassigned',
            label: 'Needs Assignment',
            value: kpis.needsAssignment,
            hint: `${unassignedJobs.length} visit · ${unassignedDccVehicles.length} DCC`,
            icon: 'assignment_late',
            tone: kpis.needsAssignment > 0 ? 'danger' : 'success',
            active: activeTab === 'list' && assignedFilter === 'unassigned',
            onClick: () => {
              setActiveTab('list');
              setAssignedFilter(assignedFilter === 'unassigned' ? 'all' : 'unassigned');
            },
          },
        ]}
      />

      <DrillDownScopeBanner
        params={{
          status: statusFilter,
          paymentStatus: paymentFilter,
          category: categoryFilter,
          assigned: assignedFilter,
          ...orgScope,
        }}
        onClear={clearAllFilters}
      />

      {bookingsPersistence === 'unavailable' ? (
        <DatabaseUnavailableCard title="Central Bookings Unavailable" onRetry={() => bookingsQuery.refetch()} />
      ) : null}

      {/* Primary 3-Tab Navigation */}
      <Tabs
        activeId={activeTab}
        onChange={(next) => {
          setActiveTab(next);
          syncUrl({ tab: next });
        }}
        ariaLabel="Bookings and calendar views"
        tabs={[
          { id: 'list', label: 'Bookings', icon: 'list_alt', badge: filteredBookings.length },
          { id: 'calendar', label: 'Calendar', icon: 'calendar_month', badge: jobs.filter((j) => extractIstDate(j.scheduled_date) === calendarDate && j.status !== 'cancelled').length },
          { id: 'slots', label: 'Time Slots', icon: 'schedule' },
        ]}
      />

      {/* TAB 1: BOOKINGS REGISTRY */}
      {activeTab === 'list' ? (
        <div className="space-y-3">
          <div className="rounded-xl border border-slate-200 bg-white p-2.5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 items-end">
            <Input
              label="Search"
              placeholder="Customer, phone, reg…"
              leadingIcon="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                syncUrl({ search: e.target.value });
              }}
              className="lg:col-span-2"
            />
            <DateRangePicker
              label="Date Range (IST)"
              startDate={dateRange.startDate}
              endDate={dateRange.endDate}
              compact
              className="lg:col-span-2"
              onChange={({ startDate, endDate }) => setDateRange({ startDate: startDate || '', endDate: endDate || '' })}
            />
            <Select
              label="Type"
              value={bookingTypeFilter}
              options={BOOKING_TYPE_OPTIONS}
              onChange={(e) => setBookingTypeFilter(e.target.value)}
            />
            <Select
              label="Category"
              value={categoryFilter}
              options={CATEGORY_OPTIONS}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                syncUrl({ category: e.target.value });
              }}
            />
            <Select
              label="Status"
              value={statusFilter}
              options={BOOKING_STATUS_OPTIONS}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                syncUrl({ status: e.target.value });
              }}
            />
            <div className="grid grid-cols-2 gap-2">
              <Select
                label="Payment"
                value={paymentFilter}
                options={PAYMENT_STATUS_OPTIONS}
                onChange={(e) => {
                  setPaymentFilter(e.target.value);
                  syncUrl({ paymentStatus: e.target.value });
                }}
              />
              <Select
                label="Staff"
                value={assignedFilter}
                options={ASSIGNED_OPTIONS}
                onChange={(e) => {
                  setAssignedFilter(e.target.value);
                  syncUrl({ assigned: e.target.value });
                }}
              />
            </div>
            {(search || bookingTypeFilter !== 'all' || categoryFilter !== 'all' || statusFilter !== 'all' || paymentFilter !== 'all' || assignedFilter !== 'all' || dateRange.startDate || dateRange.endDate) ? (
              <div className="sm:col-span-2 lg:col-span-4 flex justify-end">
                <Button size="xs" variant="ghost" icon="filter_alt_off" onClick={clearAllFilters}>
                  Clear Filters
                </Button>
              </div>
            ) : null}
          </div>

          <Card padding="p-0">
            <DataTable
              columns={bookingColumns}
              rows={filteredBookings}
              loading={bookingsQuery.isLoading}
              error={bookingsQuery.error?.message}
              onRetry={() => bookingsQuery.refetch()}
              onRowClick={(row) => setSelectedBooking(row)}
              emptyTitle="No matching bookings"
              emptyDescription="Try clearing filters or click New Booking to create a package or one-time service."
              ariaLabel="Bookings registry"
            />
          </Card>

          {/* Compact Unassigned DCC Alert Strip if vehicles need Route Planning */}
          {unassignedDccVehicles.length > 0 ? (
            <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
              <span className="inline-flex items-center gap-1.5">
                <AppIcon name="alt_route" size={16} />
                <strong>{unassignedDccVehicles.length} active DCC vehicle{unassignedDccVehicles.length === 1 ? '' : 's'}</strong> not yet mapped to a permanent route.
              </span>
              <Link href="/routes">
                <Button size="xs" variant="secondary" icon="open_in_new">
                  Assign in Route Planning
                </Button>
              </Link>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* TAB 2: STAFF-LEVEL OPERATIONAL CALENDAR */}
      {activeTab === 'calendar' ? (
        <StaffCalendarView
          calendarDate={calendarDate}
          onChangeDate={(next) => {
            setCalendarDate(next);
            syncUrl({ date: next });
          }}
          jobs={jobs}
          staffList={staffList}
          routes={routes}
          leaveRequests={leaveRequests}
          operatingHours={slotsQuery.data?.operatingHours || null}
          closures={slotsQuery.data?.closures || []}
          canManageBookings={canManageBookings}
          onSelectJob={(job) => {
            setRescheduleTarget(job);
            setRescheduleForm({
              scheduledDate: extractIstDate(job.scheduled_date) || calendarDate,
              scheduledTime: job.scheduled_time ? String(job.scheduled_time).slice(0, 5) : '',
              staffId: job.assigned_staff_id || '',
              reason: '',
            });
          }}
          onQuickBookSlot={({ date, time, staffId }) =>
            setNewBookingState({ open: true, flow: 'one_time', customerId: '', date, time, staffId })
          }
        />
      ) : null}

      {/* TAB 3: TIME SLOTS + COLLAPSIBLE OPERATING SETTINGS */}
      {activeTab === 'slots' ? (
        <div className="space-y-3">
          <Card
            title={`Time Slot Availability — ${formatIstDateDisplay(slotDate)}`}
            subtitle="Real area-level slot capacity based on operating hours, closures, service duration, and active reservations."
            padding="p-4"
          >
            <div className="flex flex-wrap items-end gap-2.5 mb-3">
              <div className="flex items-end gap-1.5">
                <Button size="sm" variant="secondary" icon="chevron_left" onClick={() => setSlotDate((d) => shiftIstDate(d, -1))} />
                <DatePicker
                  label="Date (IST)"
                  value={slotDate}
                  clearable={false}
                  onChange={(val) => val && setSlotDate(val)}
                  className="min-w-[185px]"
                />
                <Button size="sm" variant="secondary" onClick={() => setSlotDate(formatIstDate())}>Today</Button>
                <Button size="sm" variant="secondary" icon="chevron_right" onClick={() => setSlotDate((d) => shiftIstDate(d, 1))} />
              </div>
              <Select
                label="Service (sets duration)"
                value={slotServiceId}
                options={[
                  { value: '', label: nonDccServices.length ? 'Select service…' : 'No non-DCC services' },
                  ...nonDccServices.map((s) => ({
                    value: s.id,
                    label: `${s.name}${s.duration_minutes ? ` (${s.duration_minutes} min)` : ' (No duration)'}`,
                  })),
                ]}
                onChange={(e) => setSlotServiceId(e.target.value)}
                className="w-60"
              />
              <Button size="sm" variant="secondary" icon="refresh" loading={slotsQuery.isFetching} onClick={() => slotsQuery.refetch()}>
                Refresh
              </Button>
            </div>

            {(slotsQuery.data?.closures || []).length > 0 ? (
              <div className="mb-3 space-y-1.5">
                {slotsQuery.data.closures.map((c, idx) => (
                  <div
                    key={c.id || idx}
                    className={`rounded-lg border px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2 ${
                      c.is_special_working_day
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-rose-50 border-rose-200 text-rose-900'
                    }`}
                  >
                    <span>
                      <strong>{c.is_special_working_day ? 'Special Working Day' : 'Closure / Holiday'}</strong>
                      {c.reason ? ` · ${c.reason}` : ''}
                    </span>
                    <StatusBadge label={c.closure_policy || 'exclude'} tone={c.is_special_working_day ? 'success' : 'danger'} />
                  </div>
                ))}
              </div>
            ) : null}

            {slotsQuery.isLoading ? (
              <div className="py-8 text-center text-sm text-slate-500">Checking real slot availability…</div>
            ) : slotsQuery.isError ? (
              <div className="py-8 text-center text-sm text-rose-600">{slotsQuery.error?.message || 'Unable to load slots.'}</div>
            ) : !slotsQuery.data?.isOpen ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 text-xs text-slate-700">
                <strong>Closed on {formatIstDateDisplay(slotDate)}:</strong> {slotsQuery.data?.reason || 'No operating hours configured.'}
              </div>
            ) : realSlots.length === 0 ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-950">
                {slotsQuery.data?.reason === 'SERVICE_DURATION_NOT_CONFIGURED'
                  ? 'Select a service with a configured duration (in Services & Add-ons) to view real overlapping slot availability.'
                  : 'No open slots fit within operating hours for this date.'}
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2">
                {realSlots.map((slot) => {
                  const timeLabel = slot.time;
                  const cap = Number(slot.capacity ?? 0);
                  const rem = Number(slot.remainingCapacity ?? 0);
                  const booked = Math.max(0, cap - rem);
                  const isFull = !slot.available || rem <= 0;
                  const toneClasses = isFull
                    ? 'border-rose-200 bg-rose-50 text-rose-800'
                    : booked > 0
                      ? 'border-amber-200 bg-amber-50 text-amber-900'
                      : 'border-emerald-200 bg-emerald-50/70 text-emerald-900';

                  return (
                    <button
                      type="button"
                      key={timeLabel}
                      disabled={!canManageBookings || isFull}
                      onClick={() => {
                        setReserveIdempotencyKey(`res-${slotDate}-${timeLabel}-${Date.now()}`);
                        setLastReservation(null);
                        setReserveTargetSlot({ timeLabel, booked, cap, avail: rem, duration: slotsQuery.data?.durationMinutes || 30 });
                      }}
                      className={`rounded-lg border px-2 py-2 text-center transition ${toneClasses} ${
                        canManageBookings && !isFull ? 'hover:ring-2 hover:ring-blue-500/30 cursor-pointer' : 'cursor-default'
                      }`}
                    >
                      <p className="text-xs font-bold tabular-nums">{formatIstTime(timeLabel, { includeSeconds: false })}</p>
                      <p className="text-[10px] mt-0.5 tabular-nums">
                        {isFull ? 'Full' : `${rem}/${cap} free`}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}
          </Card>

          {/* Secondary / Advanced Operating Settings (collapsed by default) */}
          <details className="rounded-xl border border-slate-200 bg-white overflow-hidden">
            <summary className="px-4 py-3 cursor-pointer flex items-center justify-between text-sm font-semibold text-slate-800 hover:bg-slate-50 select-none">
              <span className="inline-flex items-center gap-2">
                <AppIcon name="tune" size={18} className="text-slate-500" />
                Operating Hours, Holidays &amp; Override Settings
              </span>
              <span className="text-xs font-normal text-slate-500">
                Weekly schedule, date overrides, closures &amp; history
              </span>
            </summary>

            <div className="p-4 border-t border-slate-100 space-y-4">
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {/* Weekly Hours */}
                <Card title="Weekly Operating Hours" subtitle="Effective open/closed days respect both working days and weekly off days." padding="p-4">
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
                        businessUnitId: orgScope.businessUnitId || undefined,
                        cityId: orgScope.cityId || undefined,
                        zoneId: orgScope.zoneId || undefined,
                      });
                    }}
                  >
                    <div className="grid grid-cols-2 gap-3">
                      <TimePicker label="Open (IST)" required clearable={false} value={calendarConfigForm.openTime} onChange={(val) => setCalendarConfigForm((f) => ({ ...f, openTime: val }))} />
                      <TimePicker label="Close (IST)" required clearable={false} value={calendarConfigForm.closeTime} onChange={(val) => setCalendarConfigForm((f) => ({ ...f, closeTime: val }))} />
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
                            className={`rounded-lg border px-1 py-1.5 text-center text-[11px] font-semibold cursor-pointer ${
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
                        label="Concurrent Capacity"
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

                {/* Date Override */}
                <Card title="Date-Specific Override" subtitle="Custom hours, full-day closure, or partial closure." padding="p-4">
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
                        businessUnitId: orgScope.businessUnitId || undefined,
                        cityId: orgScope.cityId || undefined,
                        zoneId: orgScope.zoneId || undefined,
                      });
                    }}
                  >
                    <div className="grid grid-cols-2 gap-3">
                      <DatePicker label="Date (IST)" required clearable={false} value={dateOverrideForm.date} onChange={(val) => setDateOverrideForm((f) => ({ ...f, date: val }))} />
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
                      <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-1.5 text-xs flex justify-between items-center">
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
                    <Input label="Reason" placeholder="Festival hours / maintenance" value={dateOverrideForm.reason} onChange={(e) => setDateOverrideForm((f) => ({ ...f, reason: e.target.value }))} />
                    {canManageCalendar ? (
                      <div className="flex justify-between gap-2">
                        <Button type="button" size="sm" variant="secondary" loading={restoreDateDefaultMutation.isPending} onClick={() => restoreDateDefaultMutation.mutate(dateOverrideForm.date)}>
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

              {/* Holiday / Range Closure */}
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
                      businessUnitId: orgScope.businessUnitId || undefined,
                      cityId: orgScope.cityId || undefined,
                      zoneId: orgScope.zoneId || undefined,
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
                      <input type="checkbox" checked={closureForm.isSpecialWorkingDay} onChange={(e) => setClosureForm((f) => ({ ...f, isSpecialWorkingDay: e.target.checked }))} />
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
                              businessUnitId: orgScope.businessUnitId || undefined,
                              cityId: orgScope.cityId || undefined,
                              zoneId: orgScope.zoneId || undefined,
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
                    <div className="rounded-lg bg-sky-50 border border-sky-200 px-3 py-2 text-xs text-sky-900">
                      Affected active reservations: <strong>{closurePreview.affectedCount ?? 0}</strong>
                    </div>
                  ) : null}
                </form>
              </Card>

              {/* Change History */}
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
            </div>
          </details>
        </div>
      ) : null}

      {/* Booking + Full Customer Context Drawer */}
      <Drawer
        open={Boolean(selectedBooking)}
        onClose={() => setSelectedBooking(null)}
        title={selectedBooking ? `${selectedBooking.package_name || selectedBooking.service_name || 'Booking'}` : 'Booking Details'}
        subtitle={
          selectedBooking
            ? `${selectedBooking.customer_name || 'Customer'} · ${
                selectedBooking.asset_type === 'solar'
                  ? `Solar (${selectedBooking.panel_count || '?'} panels)`
                  : selectedBooking.registration_no || 'Vehicle'
              }`
            : ''
        }
        widthClass="max-w-2xl"
        footer={
          selectedBooking && canManageBookings ? (
            <div className="flex flex-wrap justify-between gap-2 w-full">
              <div className="flex flex-wrap gap-2">
                {!['cancelled', 'expired', 'completed'].includes(selectedBooking.status) ? (
                  <>
                    <Button size="sm" variant="secondary" icon="edit" onClick={() => openEditModal(selectedBooking)}>
                      Edit Booking
                    </Button>
                    {canScheduleSelectedBooking ? (
                      <Button size="sm" variant="primary" icon="event" onClick={() => openScheduleModal(selectedBooking)}>
                        Schedule Visit
                      </Button>
                    ) : null}
                  </>
                ) : null}
              </div>
              {!['cancelled', 'completed'].includes(selectedBooking.status) ? (
                <Button
                  size="sm"
                  variant="danger"
                  icon="cancel"
                  onClick={() => {
                    setCancelBookingTarget(selectedBooking);
                    setCancelForm({ reason: '', remarks: '', settlementMode: 'keep', settledAmount: '' });
                  }}
                >
                  Cancel &amp; Settle
                </Button>
              ) : null}
            </div>
          ) : null
        }
      >
        {selectedBooking ? (
          <div className="space-y-4 text-xs">
            {/* Booking Status & Value Strip */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5">
                <p className="text-[10px] font-semibold uppercase text-slate-500">Booking Status</p>
                <div className="mt-1">
                  <StatusBadge
                    label={String(selectedBooking.status || 'active').replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase())}
                    tone={statusToneFor(selectedBooking.status)}
                    dot
                  />
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5">
                <p className="text-[10px] font-semibold uppercase text-slate-500">Payment</p>
                <div className="mt-1">
                  <StatusBadge
                    label={formatPaymentLabel(selectedBooking.payment_status)}
                    tone={selectedBooking.payment_status === 'paid' ? 'success' : selectedBooking.payment_status === 'partial' ? 'warning' : 'danger'}
                  />
                </div>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5 tabular-nums">
                <p className="text-[10px] font-semibold uppercase text-slate-500">Validity</p>
                <p className="font-semibold text-slate-900 mt-1">{formatIstDateDisplay(selectedBooking.start_date, { compact: true })}</p>
                <p className="text-[10px] text-slate-500">to {selectedBooking.end_date ? formatIstDateDisplay(selectedBooking.end_date, { compact: true }) : 'Open'}</p>
              </div>
              <div className="rounded-xl bg-slate-50 border border-slate-200 p-2.5 tabular-nums">
                <p className="text-[10px] font-semibold uppercase text-slate-500">Value</p>
                <p className="font-bold text-slate-900 mt-1">{formatCurrency(selectedBooking.total_amount || 0)}</p>
                <p className="text-[10px] text-slate-500">Paid {formatCurrency(selectedBooking.paid_amount || 0)}</p>
              </div>
            </div>

            {/* Complete Customer Context Panel */}
            <CustomerContextPanel
              customerId={selectedBooking.customer_id}
              customerNameFallback={selectedBooking.customer_name}
              customerPhoneFallback={selectedBooking.customer_phone}
              activeBooking={selectedBooking}
              onNewPackage={(cid) => {
                setSelectedBooking(null);
                setNewBookingState({ open: true, flow: 'package', customerId: cid, date: '', time: '', staffId: '' });
              }}
              onBookOneTime={(cid) => {
                setSelectedBooking(null);
                setNewBookingState({ open: true, flow: 'one_time', customerId: cid, date: '', time: '', staffId: '' });
              }}
            />

            {/* Package Entitlements Breakdown */}
            {selectedBookingConsumables.length > 0 ? (
              <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Included Services &amp; Balances
                </p>
                <div className="space-y-1.5">
                  {selectedBookingConsumables.map((c) => {
                    const isDcc = c.service_category === 'dcc' || c.cadence_mode === 'dcc_recurring';
                    const avail = Math.max(0, Number(c.total_qty || 0) - Number(c.reserved_qty || 0) - Number(c.consumed_qty || 0));
                    return (
                      <div key={c.id} className="rounded-lg border border-slate-100 bg-slate-50 px-2.5 py-2 flex items-center justify-between gap-2">
                        <div>
                          <p className="font-semibold text-slate-900">{c.service_name}</p>
                          <p className="text-[11px] text-slate-500">
                            {isDcc ? 'Recurring daily schedule' : `${c.consumed_qty || 0} completed · ${c.reserved_qty || 0} booked · ${avail} left`}
                          </p>
                        </div>
                        <Button size="xs" variant="secondary" icon="history" onClick={() => setHistoryModalTarget({ bookingId: selectedBooking.id, consumable: c })}>
                          History
                        </Button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {/* Linked Scheduled Visits */}
            <div className="rounded-xl border border-slate-200 bg-white p-3 space-y-2">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Scheduled Visits ({selectedBookingJobs.length})
              </p>
              {selectedBookingJobs.length === 0 ? (
                <p className="text-slate-500">
                  {canScheduleSelectedBooking
                    ? 'No visits scheduled yet. Click "Schedule Visit" below to pick a date & time.'
                    : 'No individual service visits logged for this booking.'}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {selectedBookingJobs.map((j) => {
                    const openVisit = !['cancelled', 'verified', 'completed'].includes(String(j.status || '').toLowerCase());
                    return (
                      <div key={j.id} className="rounded-lg border border-slate-200 px-2.5 py-2 flex items-center justify-between gap-2">
                        <div>
                          <p className="font-semibold text-slate-900">{j.service_name || j.service_category}</p>
                          <p className="text-[11px] text-slate-500">
                            {formatIstDateDisplay(j.scheduled_date, { compact: true })}
                            {j.scheduled_time ? ` · ${formatIstTime(j.scheduled_time, { includeSeconds: false })}` : ''} ·{' '}
                            <span className={j.assigned_staff_name ? 'text-slate-700 font-medium' : 'text-amber-700 font-medium'}>
                              {j.assigned_staff_name || 'Unassigned'}
                            </span>
                          </p>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <StatusBadge label={String(j.status || '').replace(/_/g, ' ')} tone={statusToneFor(j.status)} />
                          {canAssignWork && openVisit ? (
                            <Button
                              size="xs"
                              variant={j.assigned_staff_id ? 'secondary' : 'primary'}
                              onClick={() => {
                                setAssignJobTarget(j);
                                setAssignStaffId(j.assigned_staff_id || '');
                              }}
                            >
                              {j.assigned_staff_id ? 'Reassign' : 'Assign Staff'}
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <details className="text-[11px] text-slate-500 px-1">
              <summary className="cursor-pointer hover:text-slate-700">Technical Details</summary>
              <p className="font-mono mt-1">Booking ID: {selectedBooking.id}</p>
            </details>
          </div>
        ) : null}
      </Drawer>

      {/* Redesigned Separated New Booking Modal */}
      <NewBookingModal
        open={newBookingState.open}
        onClose={() => setNewBookingState((s) => ({ ...s, open: false }))}
        initialFlow={newBookingState.flow}
        initialCustomerId={newBookingState.customerId}
        initialDate={newBookingState.date}
        initialTime={newBookingState.time}
        initialStaffId={newBookingState.staffId}
        packages={packages}
        services={services}
        staffList={staffList}
        existingJobs={jobs}
        existingBookings={bookings}
        leaveRequests={leaveRequests}
        onOpenExistingBooking={(booking) => setSelectedBooking(booking)}
      />

      {/* Slot Hold Reservation Dialog */}
      <Dialog
        open={Boolean(reserveTargetSlot)}
        onClose={() => setReserveTargetSlot(null)}
        size="sm"
        title="Hold Time Slot (15 min)"
        subtitle={reserveTargetSlot ? `${formatIstDateDisplay(slotDate)} · ${formatIstTime(reserveTargetSlot.timeLabel, { includeSeconds: false })} IST` : ''}
        footer={
          <>
            <Button variant="ghost" onClick={() => setReserveTargetSlot(null)}>Close</Button>
            <Button
              variant="primary"
              loading={reserveSlotMutation.isPending}
              disabled={Boolean(lastReservation)}
              onClick={() =>
                reserveSlotMutation.mutate({
                  slotDate,
                  slotTime: reserveTargetSlot.timeLabel,
                  durationMinutes: reserveTargetSlot.duration || 30,
                  businessUnitId: orgScope.businessUnitId || undefined,
                  cityId: orgScope.cityId || undefined,
                  zoneId: orgScope.zoneId || undefined,
                  idempotencyKey: reserveIdempotencyKey,
                })
              }
            >
              Confirm Hold
            </Button>
          </>
        }
      >
        <div className="space-y-2 text-xs text-slate-700">
          <p>
            <strong>{reserveTargetSlot?.avail ?? 0}</strong> of <strong>{reserveTargetSlot?.cap ?? 0}</strong> slots free.
            Temporary holds expire automatically after 15 minutes.
          </p>
          {lastReservation ? (
            <div className="rounded-lg bg-emerald-50 border border-emerald-200 p-2.5 text-emerald-900">
              Slot held until {formatIstDateTime(lastReservation.expires_at)}.
            </div>
          ) : null}
        </div>
      </Dialog>

      {/* Edit Booking Modal */}
      <Dialog
        open={Boolean(editModalBooking)}
        onClose={() => setEditModalBooking(null)}
        title="Edit Booking"
        subtitle={editModalBooking ? `${editModalBooking.customer_name} · ${editModalBooking.package_name || editModalBooking.service_name}` : ''}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditModalBooking(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={updateBookingMutation.isPending}
              onClick={() => {
                const origTotal = Number(editModalBooking?.total_amount ?? 0);
                const nextTotal = editForm.totalAmount === '' ? origTotal : Number(editForm.totalAmount);
                const priceChanged = Number.isFinite(nextTotal) && Math.abs(nextTotal - origTotal) > 0.001;
                if (priceChanged && !String(editForm.reason || '').trim()) {
                  setEditError('An audit reason is required to override booking price.');
                  return;
                }
                updateBookingMutation.mutate({
                  bookingId: editModalBooking.id,
                  status: editForm.status,
                  frequency: editForm.frequency || null,
                  startDate: editForm.startDate || undefined,
                  endDate: editForm.endDate || null,
                  ...(priceChanged ? { totalAmount: nextTotal } : {}),
                  notes: editForm.notes,
                  reason: editForm.reason || undefined,
                });
              }}
            >
              Save Changes
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <Select label="Status" value={editForm.status} options={BOOKING_STATUS_OPTIONS.filter((o) => o.value !== 'all')} onChange={(e) => setEditForm((f) => ({ ...f, status: e.target.value }))} />
          <div className="grid grid-cols-2 gap-3">
            <DatePicker label="Start Date (IST)" value={editForm.startDate} clearable={false} onChange={(val) => setEditForm((f) => ({ ...f, startDate: val }))} />
            <DatePicker label="End Date (IST)" value={editForm.endDate} minDate={editForm.startDate} onChange={(val) => setEditForm((f) => ({ ...f, endDate: val }))} />
          </div>
          <Input label="Total Amount (₹ — role & reason required to change)" type="number" min="0" value={editForm.totalAmount} onChange={(e) => setEditForm((f) => ({ ...f, totalAmount: e.target.value }))} />
          <Textarea label="Notes" rows={2} value={editForm.notes} onChange={(e) => setEditForm((f) => ({ ...f, notes: e.target.value }))} />
          <Input label="Audit Reason (if changing price/status)" value={editForm.reason} onChange={(e) => setEditForm((f) => ({ ...f, reason: e.target.value }))} />
          {editError ? <p role="alert" className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2">{editError}</p> : null}
        </div>
      </Dialog>

      {/* Cancel & Settle Booking Modal */}
      <Dialog
        open={Boolean(cancelBookingTarget)}
        onClose={() => setCancelBookingTarget(null)}
        title="Cancel & Settle Booking"
        subtitle={cancelBookingTarget ? `${cancelBookingTarget.customer_name}` : ''}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCancelBookingTarget(null)}>Keep Active</Button>
            <Button
              variant="danger"
              loading={cancelBookingMutation.isPending}
              onClick={() => {
                if (!cancelForm.reason.trim()) return toast.error('Cancellation reason is required.');
                cancelBookingMutation.mutate({
                  bookingId: cancelBookingTarget.id,
                  reason: cancelForm.reason.trim(),
                  remarks: cancelForm.remarks.trim(),
                  settlementMode: cancelForm.settlementMode,
                  settledAmount: cancelForm.settledAmount ? Number(cancelForm.settledAmount) : undefined,
                });
              }}
            >
              Confirm Cancellation
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          {cancelPreviewQuery.data ? (
            <div className="p-3 rounded-lg bg-amber-50 border border-amber-200">
              Total: <strong>{formatCurrency(cancelPreviewQuery.data.totalAmount)}</strong> · Paid:{' '}
              <strong>{formatCurrency(cancelPreviewQuery.data.paidAmount)}</strong> · Due:{' '}
              <strong>{formatCurrency(cancelPreviewQuery.data.dueAmount)}</strong>
            </div>
          ) : null}
          <Input label="Reason" required value={cancelForm.reason} onChange={(e) => setCancelForm((f) => ({ ...f, reason: e.target.value }))} />
          <Select
            label="Settlement Option"
            value={cancelForm.settlementMode}
            options={[
              { value: 'keep', label: 'Keep Existing Balance' },
              { value: 'waive', label: 'Waive Remaining Due' },
              { value: 'prorata_paid', label: 'Settle Prorata' },
            ]}
            onChange={(e) => setCancelForm((f) => ({ ...f, settlementMode: e.target.value }))}
          />
          {cancelForm.settlementMode === 'prorata_paid' ? (
            <Input label="Settled Amount (₹)" type="number" value={cancelForm.settledAmount} onChange={(e) => setCancelForm((f) => ({ ...f, settledAmount: e.target.value }))} />
          ) : null}
          <Textarea label="Remarks" rows={2} value={cancelForm.remarks} onChange={(e) => setCancelForm((f) => ({ ...f, remarks: e.target.value }))} />
        </div>
      </Dialog>

      {/* Schedule Visit Against Existing Entitlement */}
      <Dialog
        open={Boolean(scheduleJobTarget)}
        onClose={() => setScheduleJobTarget(null)}
        title="Schedule Service Visit"
        size="lg"
        subtitle={scheduleJobTarget ? `${scheduleJobTarget.customer_name} · Uses an existing entitlement credit` : ''}
        footer={
          <>
            <Button variant="secondary" onClick={() => setScheduleJobTarget(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={scheduleVisitV1Mutation.isPending}
              disabled={!selectedScheduleEntitlement?.eligible || !scheduleJobForm.scheduledTime}
              onClick={() =>
                scheduleVisitV1Mutation.mutate({
                  bookingId: scheduleJobTarget.id,
                  consumableId: selectedScheduleEntitlement.id,
                  scheduledDate: scheduleJobForm.scheduledDate,
                  scheduledTime: scheduleJobForm.scheduledTime,
                  staffId: scheduleJobForm.assignedStaffId || null,
                  notes: scheduleJobForm.notes || null,
                })
              }
            >
              Confirm Visit
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-xs">
          {scheduleEntitlementsQuery.isLoading ? (
            <p className="text-slate-500">Loading available entitlements…</p>
          ) : scheduleEntitlements.length === 0 ? (
            <p className="rounded-lg bg-amber-50 border border-amber-200 p-2.5 text-amber-900">
              No schedulable entitlements found for this booking.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {scheduleEntitlements.map((ent) => {
                const active = String(scheduleJobForm.consumableId) === String(ent.id);
                return (
                  <button
                    key={ent.id}
                    type="button"
                    disabled={!ent.eligible}
                    onClick={() => setScheduleJobForm((f) => ({ ...f, consumableId: ent.id, scheduledTime: '', assignedStaffId: '' }))}
                    className={`text-left rounded-xl border p-2.5 ${
                      !ent.eligible
                        ? 'border-slate-200 bg-slate-50 opacity-60 cursor-not-allowed'
                        : active
                          ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600 cursor-pointer'
                          : 'border-slate-200 bg-white hover:border-slate-300 cursor-pointer'
                    }`}
                  >
                    <div className="flex justify-between gap-2 font-semibold text-slate-900">
                      <span>{ent.service_name}</span>
                      <StatusBadge label={ent.eligible ? `${ent.available_qty} left` : ent.eligibility_status.replace(/_/g, ' ')} tone={ent.eligible ? 'success' : 'warning'} />
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      {ent.consumed_qty} done · {ent.reserved_qty} booked · {ent.duration_minutes ? `${ent.duration_minutes} min` : 'No duration'}
                    </p>
                    {!ent.eligible ? <p className="text-[11px] text-amber-700 mt-0.5">{ent.eligibility_reason}</p> : null}
                  </button>
                );
              })}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <DatePicker label="Date (IST)" value={scheduleJobForm.scheduledDate} clearable={false} onChange={(val) => setScheduleJobForm((f) => ({ ...f, scheduledDate: val, scheduledTime: '' }))} />
            <Select
              label="Assign Staff (Optional)"
              value={scheduleJobForm.assignedStaffId}
              options={[
                { value: '', label: 'Leave unassigned' },
                ...staffList
                  .filter((s) => isStaffActive(s) && staffMatchesCategory(s, selectedScheduleEntitlement?.service_category || 'car_wash'))
                  .map((s) => ({ value: s.id, label: s.name || s.staff_name })),
              ]}
              onChange={(e) => setScheduleJobForm((f) => ({ ...f, assignedStaffId: e.target.value }))}
            />
          </div>

          {selectedScheduleEntitlement?.eligible ? (
            scheduleSlotsQuery.isLoading ? (
              <p className="text-slate-500">Checking available slots…</p>
            ) : !scheduleSlotsQuery.data?.isOpen ? (
              <p className="rounded-lg bg-amber-50 border border-amber-200 p-2.5 text-amber-900">
                Closed on this date: {scheduleSlotsQuery.data?.reason || 'No operating hours'}
              </p>
            ) : (
              <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5 max-h-36 overflow-y-auto p-1 border border-slate-200 rounded-xl bg-slate-50/50">
                {(scheduleSlotsQuery.data?.slots || []).map((slot) => (
                  <button
                    key={slot.time}
                    type="button"
                    disabled={!slot.available}
                    onClick={() => setScheduleJobForm((f) => ({ ...f, scheduledTime: slot.time }))}
                    className={`rounded-lg border px-2 py-1.5 tabular-nums ${
                      !slot.available
                        ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                        : scheduleJobForm.scheduledTime === slot.time
                          ? 'border-blue-600 bg-blue-600 text-white font-semibold'
                          : 'border-slate-200 bg-white text-slate-800 hover:border-blue-400 cursor-pointer'
                    }`}
                  >
                    {formatIstTime(slot.time, { includeSeconds: false })}
                  </button>
                ))}
              </div>
            )
          ) : null}

          <Textarea label="Instructions" rows={2} value={scheduleJobForm.notes} onChange={(e) => setScheduleJobForm((f) => ({ ...f, notes: e.target.value }))} />
        </div>
      </Dialog>

      {/* Assign Staff Modal */}
      <Dialog
        open={Boolean(assignJobTarget)}
        onClose={() => setAssignJobTarget(null)}
        title="Assign Staff"
        subtitle={assignJobTarget ? `${assignJobTarget.customer_name} · ${assignJobTarget.service_name || assignJobTarget.service_category}` : ''}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAssignJobTarget(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={assignJobMutation.isPending}
              onClick={() => {
                if (!assignStaffId) return toast.error('Select a capable staff member.');
                assignJobMutation.mutate({ jobId: assignJobTarget.id, staffId: assignStaffId });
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
              .filter((s) => staffMatchesCategory(s, normalizeCategory(assignJobTarget?.service_category)))
              .map((s) => ({ value: s.id, label: `${s.name || s.staff_name}${s.staff_code ? ` (${s.staff_code})` : ''}` })),
          ]}
          onChange={(e) => setAssignStaffId(e.target.value)}
        />
      </Dialog>

      {/* Reschedule Job Modal (opened from Calendar click) */}
      <Dialog
        open={Boolean(rescheduleTarget)}
        onClose={() => setRescheduleTarget(null)}
        title="Reschedule Service Visit"
        subtitle={rescheduleTarget ? `${rescheduleTarget.customer_name} · ${rescheduleTarget.service_name || rescheduleTarget.service_category}` : ''}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRescheduleTarget(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={rescheduleJobMutation.isPending}
              onClick={() =>
                rescheduleJobMutation.mutate({
                  jobId: rescheduleTarget.id,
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
            <DatePicker label="New Date (IST)" value={rescheduleForm.scheduledDate} clearable={false} onChange={(val) => setRescheduleForm((f) => ({ ...f, scheduledDate: val }))} />
            <TimePicker label="Time (IST)" value={rescheduleForm.scheduledTime} onChange={(val) => setRescheduleForm((f) => ({ ...f, scheduledTime: val }))} />
          </div>
          <Select
            label="Staff"
            value={rescheduleForm.staffId}
            options={[
              { value: '', label: 'Leave unassigned' },
              ...staffList
                .filter((s) => staffMatchesCategory(s, normalizeCategory(rescheduleTarget?.service_category)))
                .map((s) => ({ value: s.id, label: s.name || s.staff_name })),
            ]}
            onChange={(e) => setRescheduleForm((f) => ({ ...f, staffId: e.target.value }))}
          />
          <Input label="Reason" value={rescheduleForm.reason} onChange={(e) => setRescheduleForm((f) => ({ ...f, reason: e.target.value }))} />
        </div>
      </Dialog>

      <EntitlementHistoryModal
        open={Boolean(historyModalTarget)}
        bookingId={historyModalTarget?.bookingId}
        consumable={historyModalTarget?.consumable}
        onClose={() => setHistoryModalTarget(null)}
      />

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

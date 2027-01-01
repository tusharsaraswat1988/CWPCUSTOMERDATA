import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearch } from 'wouter';
import {
  restRequest,
  formatCurrency,
  formatIstDate,
  extractIstDate,
  shiftIstDate,
} from '../lib/apiClient';
import { formatIstDateDisplay, formatIstTime } from '../lib/dateTime';
import { formatSolarPanelsLabel } from '../lib/serviceClassification';
import { getDomainStatusMeta } from '../lib/businessLanguage';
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
import DccCancellationModal from '../components/DccCancellationModal';
import { EntitlementHistoryModal } from '../components/EntitlementHistoryModal';
import { EntitlementAssignDialog } from '../components/EntitlementAssignDialog';
import { JobBookingAssignmentDialog } from '../components/JobBookingAssignmentDialog';
import { AddressReviewQueuePanel } from '../components/AddressReviewQueuePanel';
import { MatchedCustomerBookingCard } from '../components/MatchedCustomerBookingCard';
import { CompactKpiStrip } from '../components/CompactKpiStrip';
import { StaffCalendarView } from '../components/StaffCalendarView';
import { EmbeddedSlotPicker } from '../components/EmbeddedSlotPicker';
import { CustomerContextPanel } from '../components/CustomerContextPanel';
import { normalizeOpsRoutesResponse } from '../lib/useOpsRoutesQueries';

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
  { value: 'open', label: 'All Open Dues' },
  { value: 'unpaid', label: 'Due' },
  { value: 'partial', label: 'Partially Paid' },
  { value: 'paid', label: 'Paid' },
  { value: 'overpaid', label: 'Overpaid' },
  { value: 'legacy_unverified', label: 'Needs Review' },
];

const CATEGORY_OPTIONS = [
  { value: 'all', label: 'All Categories' },
  { value: 'dcc', label: 'Daily Cleaning (DCC)' },
  { value: 'car_wash', label: 'Car Wash' },
  { value: 'detailing', label: 'Detailing' },
  { value: 'solar', label: 'Solar Cleaning' },
];

const ONE_TIME_CATEGORY_OPTIONS = [
  { value: 'all', label: 'All Services' },
  { value: 'car_wash', label: 'Car Wash' },
  { value: 'detailing', label: 'Detailing' },
  { value: 'solar', label: 'Solar Cleaning' },
];

const ASSIGNED_OPTIONS = [
  { value: 'all', label: 'All Assignments' },
  { value: 'assigned', label: 'Assigned' },
  { value: 'unassigned', label: 'Needs Staff / Route' },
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
  if (b.asset_type === 'solar') return 'solar';
  return 'unknown';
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
  return getDomainStatusMeta(raw || 'unpaid', 'payment').label;
}

function paymentTone(raw) {
  return getDomainStatusMeta(raw || 'unpaid', 'payment').tone;
}

function mapLegacyTab(tab) {
  if (tab === 'plans') return 'plans';
  if (tab === 'calendar') return 'calendar';
  return 'bookings';
}

function normalizePhoneDigits(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}

function getCustomerVehiclesText(c) {
  if (Array.isArray(c?.vehicles) && c.vehicles.length > 0) {
    const regs = c.vehicles.map((v) => v?.registration_no || v?.registrationNo).filter(Boolean);
    if (regs.length > 0) return regs.join(', ');
  }
  return c?.vehicle && c.vehicle !== '—' ? String(c.vehicle) : '';
}

export default function BookingsPage() {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const wouterSearch = useSearch();

  const canManageBookings = hasPermission('ops.bookings.manage');
  const canReadCustomers = hasPermission('crm.customers.read');
  const canViewContracts = hasPermission('ops.contracts.read') || canManageBookings;
  const canViewFinance = hasPermission('finance.ar.view');
  const canAssignWork = hasPermission('workforce.operations.assign') || canManageBookings;
  const canManageRoutes = hasPermission('ops.routes.manage');
  const canManageCalendar = hasPermission('org.zone.manage') || canManageBookings;
  const canReadWorkforce = hasPermission('workforce.staff.read') || canManageBookings;

  const urlParams = useMemo(() => parseDrillDownSearch(wouterSearch), [wouterSearch]);

  const [activeTab, setActiveTab] = useState(mapLegacyTab(urlParams.tab));
  const [search, setSearch] = useState(urlParams.search || '');
  const [debouncedSearch, setDebouncedSearch] = useState(urlParams.search || '');
  const pendingAutoTabRef = useRef(urlParams.tab === 'list');
  const handledBookingIdRef = useRef('');
  const [categoryFilter, setCategoryFilter] = useState(urlParams.category || 'all');
  const [statusFilter, setStatusFilter] = useState(urlParams.status || 'all');
  const [paymentFilter, setPaymentFilter] = useState(urlParams.paymentStatus || 'all');
  const [assignedFilter, setAssignedFilter] = useState(
    urlParams.tab === 'unassigned' ? 'unassigned' : (urlParams.assigned || 'all')
  );
  const [dateRange, setDateRange] = useState({ startDate: '', endDate: '' });
  const [calendarDate, setCalendarDate] = useState(urlParams.date || formatIstDate());

  const [orgScope, setOrgScope] = useState({
    businessUnitId: urlParams.businessUnitId || '',
    cityId: urlParams.cityId || '',
    zoneId: urlParams.zoneId || '',
  });

  // Modals & Drawers
  const [guidedDialog, setGuidedDialog] = useState({
    open: false,
    mode: 'new_booking',
    initialCommercialMode: null,
    initialCustomerId: null,
    initialDate: null,
    initialTime: null,
    initialStaffId: null,
    initialJob: null,
  });
  const openUnifiedBooking = ({
    mode = 'new_booking',
    commercialMode = null,
    customerId = null,
    date = null,
    time = null,
    staffId = null,
    initialJob = null,
  } = {}) => {
    setGuidedDialog({
      open: true,
      mode,
      initialCommercialMode: commercialMode,
      initialCustomerId: customerId || null,
      initialDate: date || null,
      initialTime: time || null,
      initialStaffId: staffId || null,
      initialJob: initialJob || null,
    });
  };
  const [addressReviewOpen, setAddressReviewOpen] = useState(false);
  const [selectedBooking, setSelectedBooking] = useState(null);
  const [routeTarget, setRouteTarget] = useState(null);
  const [routeChoice, setRouteChoice] = useState('');
  const [selectedSolarEvent, setSelectedSolarEvent] = useState(null);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);

  const activeSecondaryFiltersCount = useMemo(() => {
    let count = 0;
    if (dateRange.startDate || dateRange.endDate) count += 1;
    if (categoryFilter !== 'all') count += 1;
    if (statusFilter !== 'all') count += 1;
    if (paymentFilter !== 'all') count += 1;
    if (assignedFilter !== 'all') count += 1;
    return count;
  }, [dateRange.startDate, dateRange.endDate, categoryFilter, statusFilter, paymentFilter, assignedFilter]);
  const [historyModalTarget, setHistoryModalTarget] = useState(null);
  const [editModalBooking, setEditModalBooking] = useState(null);
  const [editForm, setEditForm] = useState({ status: 'active', frequency: '', startDate: '', endDate: '', totalAmount: '', notes: '', reason: '' });
  const [editError, setEditError] = useState(null);
  const [cancelBookingTarget, setCancelBookingTarget] = useState(null);
  const [cancelForm, setCancelForm] = useState({ reason: '', remarks: '', settlementMode: 'keep', settledAmount: '' });
  const [bookingCancelStaleConflict, setBookingCancelStaleConflict] = useState('');
  const [bookingCancelStaleRevision, setBookingCancelStaleRevision] = useState(0);
  const isDccBookingCancel = Boolean(
    cancelBookingTarget && (
      getBookingCategory(cancelBookingTarget) === 'dcc'
      || cancelBookingTarget.frequency === 'daily'
      || cancelBookingTarget.frequency === 'alternate'
    )
  );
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
  const [assignEntModal, setAssignEntModal] = useState({
    open: false,
    customerId: '',
    customerName: '',
    account: null,
    addresses: [],
    vehicles: [],
    solars: [],
  });

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedSearch(search.trim());
    }, 250);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    if (urlParams.tab) {
      setActiveTab(mapLegacyTab(urlParams.tab));
      if (urlParams.tab === 'list') pendingAutoTabRef.current = true;
      else pendingAutoTabRef.current = false;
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
      const urlFlow = sp.get('flow') || '';
      openUnifiedBooking({
        commercialMode: urlFlow === 'package' ? 'new_package' : urlFlow === 'existing' ? 'existing_entitlement' : 'one_time_paid',
        customerId: sp.get('customerId') || urlParams.customerId || '',
        date: sp.get('date') || '',
      });
      updateCurrentQueryParams({ newBooking: '', customerId: '', flow: '' });
    }
    setOrgScope({
      businessUnitId: urlParams.businessUnitId || '',
      cityId: urlParams.cityId || '',
      zoneId: urlParams.zoneId || '',
    });
  }, [urlParams, wouterSearch, canManageBookings]);

  // Core Queries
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

  // Unified Calendar Projection (service_jobs + Solar AMC work_occurrences + DCC route summaries)
  const calendarWindowFrom = useMemo(() => shiftIstDate(calendarDate, -2), [calendarDate]);
  const calendarWindowTo = useMemo(() => shiftIstDate(calendarDate, 6), [calendarDate]);

  const unifiedCalendarQuery = useQuery({
    queryKey: ['unified-calendar-events', calendarWindowFrom, calendarWindowTo, orgScope.businessUnitId, orgScope.cityId, orgScope.zoneId],
    queryFn: () => {
      const params = new URLSearchParams({ from: calendarWindowFrom, to: calendarWindowTo });
      if (orgScope.businessUnitId) params.set('businessUnitId', orgScope.businessUnitId);
      if (orgScope.cityId) params.set('cityId', orgScope.cityId);
      if (orgScope.zoneId) params.set('zoneId', orgScope.zoneId);
      return restRequest(`/api/v1/bookings/calendar/events?${params.toString()}`);
    },
    enabled: activeTab === 'calendar',
    staleTime: 20_000,
  });

  const routesQuery = useQuery({
    queryKey: ['routes', 'bookings-calendar'],
    queryFn: () => restRequest('/api/v1/ops/routes?activeOnly=true'),
    enabled: activeTab === 'calendar' || Boolean(routeTarget && canManageRoutes),
    staleTime: 60_000,
  });

  const routeAssignMutation = useMutation({
    mutationFn: ({routeId, vehicleId, bookingId}) => restRequest(`/api/v1/ops/routes/${encodeURIComponent(routeId)}/stops`, {method: 'POST', body: {vehicleId, bookingId}}),
    onSuccess: () => { toast.success('Vehicle assigned to route.'); setRouteTarget(null); setSelectedBooking(null); for (const key of ['routes', 'bookings', 'unassigned-dcc-vehicles', 'dcc-overview', 'unified-calendar-events']) queryClient.invalidateQueries({queryKey: [key]}); },
    onError: (err) => toast.error(err?.message || 'Unable to assign route.'),
  });
  const openRouteAssignment = (booking) => {setRouteChoice(''); setRouteTarget(booking);};
  const staffQuery = useQuery({
    queryKey: ['staff-list', 'active'],
    queryFn: () => restRequest('/api/v1/workforce/staff?status=active'),
    staleTime: 120_000,
  });

  const leaveRequestsQuery = useQuery({
    queryKey: ['leave-requests', 'approved'],
    queryFn: () => restRequest('/api/v1/workforce/leave-requests?status=approved&limit=200'),
    enabled: Boolean(canReadWorkforce && (activeTab === 'calendar' || guidedDialog.open)),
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

  const calendarHoursQuery = useQuery({
    queryKey: ['booking-slots', calendarDate, orgScope.businessUnitId, orgScope.cityId, orgScope.zoneId],
    queryFn: () => {
      const params = new URLSearchParams({ date: calendarDate });
      if (orgScope.businessUnitId) params.set('businessUnitId', orgScope.businessUnitId);
      if (orgScope.cityId) params.set('cityId', orgScope.cityId);
      if (orgScope.zoneId) params.set('zoneId', orgScope.zoneId);
      return restRequest(`/api/v1/bookings/slots?${params.toString()}`);
    },
    enabled: activeTab === 'calendar',
    staleTime: 20_000,
  });

  const selectedCustomerProfileQuery = useQuery({
    queryKey: ['customer-profile', selectedBooking?.customer_id],
    queryFn: () => restRequest(`/api/v1/crm/customers/${encodeURIComponent(selectedBooking.customer_id)}/profile`),
    enabled: Boolean(canReadCustomers && selectedBooking?.customer_id),
  });

  const stopNoticeHistoryQuery=useQuery({
    queryKey:['booking-dcc-stop-notices',selectedBooking?.id],
    queryFn:()=>restRequest('/api/v1/bookings/'+encodeURIComponent(selectedBooking.id)+'/stop-notices'),
    enabled:Boolean(selectedBooking?.id&&canManageBookings&&['cancelled','expired'].includes(selectedBooking.status)&&getBookingCategory(selectedBooking)==='dcc'),retry:false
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

  const matchingCustomersQuery = useQuery({
    queryKey: ['crm-customers-booking-search', debouncedSearch],
    queryFn: () =>
      restRequest(
        `/api/v1/crm/customers?search=${encodeURIComponent(debouncedSearch)}&limit=5&includeSummary=false`
      ),
    enabled: Boolean(
      canReadCustomers &&
      (activeTab === 'bookings' || activeTab === 'plans') &&
      debouncedSearch.length >= 3
    ),
    staleTime: 20_000,
  });

  const scheduleEntitlements = scheduleEntitlementsQuery.data?.entitlements || [];
  const selectedScheduleEntitlement =
    scheduleEntitlements.find((e) => String(e.id) === String(scheduleJobForm.consumableId)) || null;

  const bookings = bookingsQuery.data?.bookings || [];
  const bookingsPersistence = bookingsQuery.data?.persistenceMode || (bookingsQuery.isSuccess ? 'postgresql' : 'unknown');
  const jobs = jobsQuery.data?.jobs || [];
  const unassignedDccVehicles = unassignedDccQuery.data?.unassigned || unassignedDccQuery.data?.vehicles || [];
  const routes = normalizeOpsRoutesResponse(routesQuery.data).filter((r) => r.is_active !== false);
  const staffList = staffQuery.data?.staff || staffQuery.data?.staffList || [];
  const leaveRequests = leaveRequestsQuery.data?.leaveRequests || leaveRequestsQuery.data?.requests || [];
  const packages = packagesQuery.data?.packages || packagesQuery.data?.catalog || [];
  const services = servicesQuery.data?.services || [];

  const unifiedEvents = unifiedCalendarQuery.data?.events || [];
  const dccRouteSummaries = unifiedCalendarQuery.data?.dccRouteSummaries || [];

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

  const scopedBookings = useMemo(
    () => bookings.filter((b) => matchesOrgScopeParams(b, orgScope)),
    [bookings, orgScope]
  );

  const oneTimeRows = useMemo(
    () => scopedBookings.filter((b) => getBookingType(b) === 'one_time'),
    [scopedBookings]
  );

  const planRows = useMemo(
    () => scopedBookings.filter((b) => getBookingType(b) === 'package'),
    [scopedBookings]
  );

  const applyCommonFilters = (list) => {
    const q = search.trim().toLowerCase();
    const qDigits = normalizePhoneDigits(q);
    const isPhoneLike = qDigits.length >= 4 && !/[a-z]/.test(q);
    return list.filter((b) => {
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
          b.customer_name_hi,
          b.customer_phone,
          b.customer_alt_phone,
          b.customer_code,
          b.booking_code,
          b.registration_no,
          b.package_name,
          b.service_name,
          b.route_name,
          b.location_label,
          b.address_text,
        ]
          .filter(Boolean)
          .join(' ')
          .toLowerCase();
        const phoneMatched = isPhoneLike && [b.customer_phone, b.customer_alt_phone]
          .filter(Boolean)
          .some((ph) => {
            const pDigits = normalizePhoneDigits(ph);
            const rawDigits = String(ph).replace(/\D/g, '');
            return pDigits.includes(qDigits) || rawDigits.includes(qDigits);
          });
        if (!hay.includes(q) && !phoneMatched) return false;
      }
      return true;
    });
  };

  const filteredOneTimeBookings = useMemo(
    () => applyCommonFilters(oneTimeRows),
    [oneTimeRows, search, statusFilter, paymentFilter, categoryFilter, assignedFilter, dateRange, jobsByBookingId]
  );

  const filteredPlans = useMemo(
    () => applyCommonFilters(planRows),
    [planRows, search, statusFilter, paymentFilter, categoryFilter, assignedFilter, dateRange, jobsByBookingId]
  );

  const matchingCustomers = useMemo(() => {
    const raw = matchingCustomersQuery.data;
    return Array.isArray(raw) ? raw : (raw?.customers || []);
  }, [matchingCustomersQuery.data]);

  const bookingsByCustomerId = useMemo(() => {
    const map = new Map();
    for (const b of scopedBookings) {
      if (!b?.customer_id) continue;
      const key = String(b.customer_id);
      if (!map.has(key)) map.set(key, []);
      map.get(key).push(b);
    }
    return map;
  }, [scopedBookings]);

  // Legacy ?tab=list link resolution: auto-open Plans tab when only Plans match
  useEffect(() => {
    if (!bookingsQuery.isSuccess || !pendingAutoTabRef.current) return;
    if (activeTab === 'bookings' && filteredOneTimeBookings.length === 0 && filteredPlans.length > 0) {
      pendingAutoTabRef.current = false;
      setActiveTab('plans');
      updateCurrentQueryParams({ tab: 'plans' });
      return;
    }
    if (filteredOneTimeBookings.length > 0 || (filteredOneTimeBookings.length === 0 && filteredPlans.length === 0 && !search.trim())) {
      pendingAutoTabRef.current = false;
    }
  }, [bookingsQuery.isSuccess, activeTab, filteredOneTimeBookings.length, filteredPlans.length, search]);

  // Deep-link ?bookingId=<id>: auto-switch to the matching tab and open its drawer
  useEffect(() => {
    const targetId = urlParams.bookingId;
    if (!targetId || !bookingsQuery.isSuccess || handledBookingIdRef.current === targetId) return;
    const match = bookings.find((b) => String(b.id) === String(targetId));
    if (match) {
      handledBookingIdRef.current = targetId;
      const nextTab = getBookingType(match) === 'package' ? 'plans' : 'bookings';
      setActiveTab(nextTab);
      setSelectedBooking(match);
      updateCurrentQueryParams({ tab: nextTab, bookingId: '' });
    }
  }, [urlParams.bookingId, bookingsQuery.isSuccess, bookings]);

  const unassignedJobsCount = useMemo(
    () =>
      jobs.filter(
        (j) =>
          matchesOrgScopeParams(j, orgScope) &&
          !j.assigned_staff_id &&
          !['cancelled', 'verified', 'completed'].includes(String(j.status || '').toLowerCase())
      ).length,
    [jobs, orgScope]
  );

  const calendarTodayCount = useMemo(
    () =>
      unifiedEvents.filter(
        (ev) => ev.scheduledDate === calendarDate && String(ev.status || '').toLowerCase() !== 'cancelled'
      ).length,
    [unifiedEvents, calendarDate]
  );

  const kpis = useMemo(() => {
    const activePlans = planRows.filter((b) => String(b.status || '').toLowerCase() === 'active').length;
    const activeBookings = oneTimeRows.filter((b) => String(b.status || '').toLowerCase() === 'active').length;
    const needsStaffBookings = oneTimeRows.filter(
      (b) => String(b.status || '').toLowerCase() === 'active' && !isBookingAssigned(b, jobsByBookingId)
    ).length;
    const needsRoutePlans = planRows.filter(
      (b) => String(b.status || '').toLowerCase() === 'active' && !isBookingAssigned(b, jobsByBookingId)
    ).length;
    return {
      oneTimeTotal: oneTimeRows.length,
      activeBookings,
      needsStaffBookings,
      plansTotal: planRows.length,
      activePlans,
      needsRoutePlans,
      unassignedJobsCount,
      unassignedDccCount: unassignedDccVehicles.length,
    };
  }, [oneTimeRows, planRows, jobsByBookingId, unassignedJobsCount, unassignedDccVehicles.length]);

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
      toast.success('Updated successfully.');
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['dcc-reports'] });
      queryClient.invalidateQueries({ queryKey: ['special-jobs'] });
      queryClient.invalidateQueries({ queryKey: ['unified-calendar-events'] });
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
    onSuccess: (res) => {
      if (res?.deferredFinanceReview) {
        toast.warning('Service stopped. Billing marked for Finance review.');
      } else {
        toast.success('Cancelled and settled.');
      }
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['routes'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['customers'] });
      queryClient.invalidateQueries({ queryKey: ['v1-contracts'] });
      queryClient.invalidateQueries({ queryKey: ['v1-dcc-lifecycle'] });
      queryClient.invalidateQueries({ queryKey: ['special-jobs'] });
      queryClient.invalidateQueries({ queryKey: ['unified-calendar-events'] });
      setCancelBookingTarget(null);
      setBookingCancelStaleConflict('');
      setSelectedBooking(null);
    },
    onError: (err, vars) => {
      if (err?.code === 'CANCELLATION_PREVIEW_STALE') {
        const msg = err?.message || 'Booking data changed since preview. Please review the updated summary.';
        setBookingCancelStaleConflict(msg);
        setBookingCancelStaleRevision(n => n + 1);
        if (err?.details?.preview && (vars?.bookingId || vars?.id)) {
          queryClient.setQueryData(['booking-cancel-preview', vars.bookingId || vars.id], err.details.preview);
        } else {
          cancelPreviewQuery.refetch();
        }
        toast.warning(msg);
        return;
      }
      toast.error(err?.message || 'Failed to cancel booking');
    },
  });

  const scheduleVisitV1Mutation = useMutation({
    mutationFn: ({ bookingId, ...body }) =>
      restRequest(`/api/v1/bookings/${encodeURIComponent(bookingId)}/visits/schedule`, { method: 'POST', body }),
    onSuccess: () => {
      toast.success('Service visit scheduled & entitlement reserved.');
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['special-jobs'] });
      queryClient.invalidateQueries({ queryKey: ['unified-calendar-events'] });
      queryClient.invalidateQueries({ queryKey: ['booking-entitlements'] });
      setScheduleJobTarget(null);
    },
    onError: (err) => toast.error(err?.message || 'Failed to schedule service visit'),
  });

  const assignJobMutation = useMutation({
    mutationFn: ({ isReassign, ...body }) =>
      isReassign
        ? restRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(body.jobId || body.id)}/reassign`, {
            method: 'POST',
            body: { ...body, newStaffId: body.staffId, toStaffId: body.staffId },
          })
        : restRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(body.jobId || body.id)}/assign`, { method: 'POST', body }),
    onSuccess: (_data, vars) => {
      toast.success(vars?.isReassign ? 'Staff reassigned for service visit.' : 'Staff assigned to service visit.');
      queryClient.invalidateQueries({ queryKey: ['special-jobs'] });
      queryClient.invalidateQueries({ queryKey: ['unified-calendar-events'] });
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
      queryClient.invalidateQueries({ queryKey: ['unified-calendar-events'] });
      queryClient.invalidateQueries({ queryKey: ['embedded-slots'] });
      setRescheduleTarget(null);
    },
    onError: (err) => toast.error(err?.message || 'Failed to reschedule visit'),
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

  // Table columns for One-Time Bookings tab
  const oneTimeColumns = [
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
      label: 'Asset',
      render: (b) => {
        if (b.asset_type === 'solar') {
          const isEst = Boolean(b.solar_is_estimated || b.solar_verification_status === 'estimated');
          return (
            <div className="flex flex-wrap items-center gap-1 text-xs font-medium text-slate-800">
              <span>Solar ({formatSolarPanelsLabel(b)})</span>
              {isEst && <StatusBadge label="Est. – Verify" tone="warning" />}
            </div>
          );
        }
        const isPend = !b.registration_no || b.vehicle_verification_status === 'pending_registration';
        return (
          <div className="flex flex-col gap-0.5 text-xs">
            <span className="font-medium text-slate-800 whitespace-nowrap">
              {b.registration_no || [b.car_model, b.car_color].filter(Boolean).join(' ') || 'Vehicle'}
            </span>
            {isPend && <StatusBadge label="Number Plate Pending" tone="warning" />}
            {b.vehicle_verification_status === 'recheck_required' && <StatusBadge label="Recheck Plate" tone="warning" />}
          </div>
        );
      },
    },
    {
      key: 'service',
      label: 'Service',
      sortable: true,
      sortValue: (b) => b.service_name || '',
      render: (b) => {
        const cat = getBookingCategory(b);
        return (
          <div className="min-w-0">
            <p className="font-medium text-slate-900 truncate">{b.service_name || b.package_name || 'Service'}</p>
            <p className="text-[11px] text-slate-500">{CATEGORY_LABELS[cat] || cat}</p>
          </div>
        );
      },
    },
    {
      key: 'appointment',
      label: 'Appointment',
      sortable: true,
      sortValue: (b) => b.start_date || '',
      render: (b) => {
        const linked = jobsByBookingId.get(String(b.id)) || [];
        const nextJob = linked[0] || null;
        return (
          <div className="text-[11px] text-slate-700 whitespace-nowrap tabular-nums">
            <p className="font-medium">
              {formatIstDateDisplay(nextJob?.scheduled_date || b.start_date, { compact: true })}
            </p>
            <p className="text-slate-500">
              {nextJob?.scheduled_time ? formatIstTime(nextJob.scheduled_time, { includeSeconds: false }) : 'Flexible time'}
            </p>
          </div>
        );
      },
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
        const isCancelledUnpaid = String(b.status || '').toLowerCase() === 'cancelled'
          && String(b.payment_status || 'unpaid').toLowerCase() === 'unpaid'
          && Number(b.paid_amount || 0) <= 0;
        if (isCancelledUnpaid) {
          return <StatusBadge label="Not Due" tone="neutral" />;
        }
        return <StatusBadge label={formatPaymentLabel(b.payment_status)} tone={paymentTone(b.payment_status)} />;
      },
    },
    {
      key: 'assignment',
      label: 'Staff',
      render: (b) => {
        const linked = jobsByBookingId.get(String(b.id)) || [];
        const firstAssigned = linked.find((j) => j.assigned_staff_name);
        if (firstAssigned) {
          return <span className="text-xs font-medium text-slate-800 whitespace-nowrap">{firstAssigned.assigned_staff_name}</span>;
        }
        return <StatusBadge label="Needs Staff" tone="warning" className="whitespace-nowrap" />;
      },
    },
    {
      key: 'next',
      label: 'Action',
      render: (b) => {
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

  // Table columns for Plans / Subscriptions tab
  const planColumns = [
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
      render: (b) => {
        if (b.asset_type === 'solar') {
          const isEst = Boolean(b.solar_is_estimated || b.solar_verification_status === 'estimated');
          return (
            <div className="flex flex-wrap items-center gap-1 text-xs font-medium text-slate-800">
              <span>Solar ({formatSolarPanelsLabel(b)})</span>
              {isEst && <StatusBadge label="Est. – Verify" tone="warning" />}
            </div>
          );
        }
        const isPend = !b.registration_no || b.vehicle_verification_status === 'pending_registration';
        return (
          <div className="flex flex-col gap-0.5 text-xs">
            <span className="font-medium text-slate-800 whitespace-nowrap">
              {b.registration_no || [b.car_model, b.car_color].filter(Boolean).join(' ') || 'Vehicle'}
            </span>
            {isPend && <StatusBadge label="Number Plate Pending" tone="warning" />}
            {b.vehicle_verification_status === 'recheck_required' && <StatusBadge label="Recheck Plate" tone="warning" />}
          </div>
        );
      },
    },
    {
      key: 'plan',
      label: 'Plan',
      sortable: true,
      sortValue: (b) => b.package_name || b.service_name || '',
      render: (b) => {
        const cat = getBookingCategory(b);
        return (
          <div className="min-w-0">
            <p className="font-medium text-slate-900 truncate">{b.package_name || b.service_name || 'Package'}</p>
            <p className="text-[11px] text-slate-500">{CATEGORY_LABELS[cat] || cat}</p>
          </div>
        );
      },
    },
    {
      key: 'validity',
      label: 'Validity',
      sortable: true,
      sortValue: (b) => b.start_date || '',
      render: (b) => (
        <div className="text-[11px] text-slate-700 whitespace-nowrap tabular-nums">
          <p className="font-medium">{formatIstDateDisplay(b.start_date, { compact: true })}</p>
          <p className="text-slate-500">{b.end_date ? `to ${formatIstDateDisplay(b.end_date, { compact: true })}` : 'Open'}</p>
        </div>
      ),
    },
    {
      key: 'balance',
      label: 'Entitlements',
      render: (b) => {
        const cat = getBookingCategory(b);
        if (cat === 'dcc') {
          return <StatusBadge label="Recurring Daily" tone="info" />;
        }
        const total = Number(b.total_count ?? 0);
        const rem = Number(b.remaining_count ?? 0);
        const used = Math.max(0, total - rem);
        if (total <= 0) return <span className="text-[11px] text-slate-500">—</span>;
        return (
          <span className="text-[11px] tabular-nums text-slate-800 whitespace-nowrap">
            <strong>{rem}</strong> left · {used} used / {total}
          </span>
        );
      },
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
        const isCancelledUnpaid = String(b.status || '').toLowerCase() === 'cancelled'
          && String(b.payment_status || 'unpaid').toLowerCase() === 'unpaid'
          && Number(b.paid_amount || 0) <= 0;
        if (isCancelledUnpaid) {
          return <StatusBadge label="Not Due" tone="neutral" />;
        }
        return <StatusBadge label={formatPaymentLabel(b.payment_status)} tone={paymentTone(b.payment_status)} />;
      },
    },
    {
      key: 'route',
      label: 'Route / Staff',
      render: (b) => {
        if (b.route_name) {
          return (
            <div className="text-[11px] whitespace-nowrap">
              <p className="font-semibold text-slate-800 truncate">{b.route_name}</p>
              <p className="text-slate-500 truncate">{b.assigned_dcc_staff_name || 'No cleaner'}</p>
            </div>
          );
        }
        if (b.assigned_dcc_staff_name) {
          return <span className="text-xs font-medium text-slate-800 whitespace-nowrap">{b.assigned_dcc_staff_name}</span>;
        }
        if (getBookingCategory(b) === 'dcc' && b.status === 'active') {
          return <StatusBadge label="Needs Route" tone="warning" className="whitespace-nowrap" />;
        }
        return <span className="text-[11px] text-slate-500">Per visit</span>;
      },
    },
    {
      key: 'next',
      label: 'Action',
      render: (b) => {
        if (getBookingCategory(b) === 'dcc' && !b.route_id && b.status === 'active') {
          return (
            canManageRoutes && b.vehicle_id ? <Button size="xs" variant="secondary" icon="alt_route" onClick={(e) => {e.stopPropagation(); openRouteAssignment(b);}}>Assign route</Button> : <Link href="/routes" onClick={(e) => e.stopPropagation()}>View routes</Link>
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

  const hasActiveFilters = Boolean(
    search ||
      categoryFilter !== 'all' ||
      statusFilter !== 'all' ||
      paymentFilter !== 'all' ||
      assignedFilter !== 'all' ||
      dateRange.startDate ||
      dateRange.endDate
  );

  return (
    <div className="space-y-3">
      {/* Compact Header Action Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-3 py-2">
        <div className="flex items-center gap-2.5 flex-wrap">
          <PersistenceStatusPill persistenceMode={bookingsPersistence} />
          {canManageCalendar ? (
            <Link href="/settings?tab=calendar" className="text-xs text-slate-600 hover:text-slate-900 inline-flex items-center gap-1">
              <AppIcon name="settings" size={14} />
              Calendar Settings
            </Link>
          ) : null}
        </div>
        <div className="flex items-center gap-2 flex-wrap">
          <Button
            size="sm"
            variant="secondary"
            icon="refresh"
            loading={bookingsQuery.isFetching || jobsQuery.isFetching || unifiedCalendarQuery.isFetching}
            onClick={() => {
              bookingsQuery.refetch();
              jobsQuery.refetch();
              unassignedDccQuery.refetch();
              if (activeTab === 'calendar') unifiedCalendarQuery.refetch();
            }}
          >
            Refresh
          </Button>
          {canManageBookings ? (
            <>
              <Button
                size="sm"
                variant="secondary"
                icon="location_on"
                onClick={() => setAddressReviewOpen((v) => !v)}
              >
                Address Review
              </Button>
              <Button
                size="sm"
                variant="primary"
                icon="calendar_add_on"
                onClick={() => openUnifiedBooking({ commercialMode: 'one_time_paid' })}
              >
                New Booking
              </Button>
            </>
          ) : null}
        </div>
      </div>

      {/* Accurate Tab-Aligned KPI Strip */}
      <CompactKpiStrip
        items={[
          {
            id: 'one-time',
            label: 'One-Time Bookings',
            value: kpis.oneTimeTotal,
            hint: `${kpis.activeBookings} active`,
            icon: 'event_note',
            tone: 'info',
            active: activeTab === 'bookings' && statusFilter === 'all' && assignedFilter === 'all',
            onClick: () => {
              setActiveTab('bookings');
              setStatusFilter('all');
              setAssignedFilter('all');
              syncUrl({ tab: 'bookings' });
            },
          },
          {
            id: 'active-plans',
            label: 'Active Plans',
            value: kpis.activePlans,
            hint: `${kpis.plansTotal} total plans`,
            icon: 'inventory_2',
            tone: 'success',
            active: activeTab === 'plans' && statusFilter === 'active',
            onClick: () => {
              setActiveTab('plans');
              setStatusFilter(statusFilter === 'active' ? 'all' : 'active');
              syncUrl({ tab: 'plans', status: statusFilter === 'active' ? 'all' : 'active' });
            },
          },
          {
            id: 'needs-staff',
            label: 'Unassigned Visits',
            value: kpis.unassignedJobsCount,
            hint: `${kpis.needsStaffBookings} booking${kpis.needsStaffBookings === 1 ? '' : 's'}`,
            icon: 'assignment_late',
            tone: kpis.unassignedJobsCount > 0 ? 'warning' : 'success',
            active: activeTab === 'bookings' && assignedFilter === 'unassigned',
            onClick: () => {
              setActiveTab('bookings');
              setAssignedFilter('unassigned');
              syncUrl({ tab: 'bookings', assigned: 'unassigned' });
            },
          },
          {
            id: 'needs-route',
            label: 'DCC Needs Route',
            value: kpis.unassignedDccCount,
            hint: 'Route Planning',
            icon: 'alt_route',
            tone: kpis.unassignedDccCount > 0 ? 'danger' : 'success',
            active: activeTab === 'plans' && assignedFilter === 'unassigned',
            onClick: () => {
              setActiveTab('plans');
              setCategoryFilter('dcc');
              setAssignedFilter('unassigned');
              syncUrl({ tab: 'plans', category: 'dcc', assigned: 'unassigned' });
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

      {/* Primary 3-Tab Navigation: Bookings | Plans | Unified Calendar */}
      <Tabs
        activeId={activeTab}
        onChange={(next) => {
          pendingAutoTabRef.current = false;
          setActiveTab(next);
          if (next === 'bookings' && categoryFilter === 'dcc') {
            setCategoryFilter('all');
            syncUrl({ tab: next, category: 'all' });
          } else {
            syncUrl({ tab: next });
          }
        }}
        ariaLabel="Bookings, plans, and unified calendar views"
        tabs={[
          { id: 'bookings', label: 'Bookings', icon: 'event_available', badge: filteredOneTimeBookings.length },
          { id: 'plans', label: 'Plans', icon: 'inventory_2', badge: filteredPlans.length },
          { id: 'calendar', label: 'Unified Calendar', icon: 'calendar_month', badge: activeTab === 'calendar' ? calendarTodayCount : undefined },
        ]}
      />

      {/* Mobile Compact Filter Bar (< sm) + Desktop Full Filter Bar (>= sm) */}
      {activeTab === 'bookings' || activeTab === 'plans' ? (
        <>
          <div className="sm:hidden rounded-md border border-[var(--cwp-border)] bg-[var(--cwp-surface-card)] px-2.5 py-2 flex items-end gap-2">
            <Input
              label="Search"
              placeholder="Customer, phone, vehicle..."
              leadingIcon="search"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                syncUrl({ search: e.target.value });
              }}
              className="flex-1 min-w-0"
            />
            <Button
              type="button"
              variant={activeSecondaryFiltersCount > 0 ? 'primary' : 'secondary'}
              size="md"
              icon="tune"
              aria-label={`Filters${activeSecondaryFiltersCount > 0 ? ` (${activeSecondaryFiltersCount} active)` : ''}`}
              onClick={() => setMobileFiltersOpen(true)}
              className="min-h-[44px] shrink-0"
            >
              {activeSecondaryFiltersCount > 0 ? `Filters (${activeSecondaryFiltersCount})` : 'Filters'}
            </Button>
          </div>

          <div className="hidden sm:block rounded-md border border-[var(--cwp-border)] bg-[var(--cwp-surface-card)] px-3 py-2.5 space-y-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 items-end">
              <Input
                label="Search"
                placeholder="Customer, phone, vehicle reg…"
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
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 items-end">
              <Select
                label={activeTab === 'plans' ? 'Category' : 'Service'}
                value={categoryFilter}
                options={activeTab === 'plans' ? CATEGORY_OPTIONS : ONE_TIME_CATEGORY_OPTIONS}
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
                label="Assignment"
                value={assignedFilter}
                options={ASSIGNED_OPTIONS}
                onChange={(e) => {
                  setAssignedFilter(e.target.value);
                  syncUrl({ assigned: e.target.value });
                }}
              />
            </div>
            {hasActiveFilters ? (
              <div className="flex justify-end">
                <Button size="xs" variant="ghost" icon="filter_alt_off" onClick={clearAllFilters}>
                  Clear Filters
                </Button>
              </div>
            ) : null}
          </div>
        </>
      ) : null}

      {/* Cross-Tab Match Banner & Existing Customer Lookup */}
      {(activeTab === 'bookings' || activeTab === 'plans') && activeTab === 'bookings' && filteredOneTimeBookings.length === 0 && filteredPlans.length > 0 ? (
        <div className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-sky-950">
          <span className="inline-flex items-center gap-1.5">
            <AppIcon name="inventory_2" size={16} className="text-sky-700" />
            No one-time bookings matched{search.trim() ? <> for <strong>“{search.trim()}”</strong></> : null}, but{' '}
            <strong>{filteredPlans.length} matching Plan{filteredPlans.length === 1 ? '' : 's'} / Package{filteredPlans.length === 1 ? '' : 's'}</strong> found.
          </span>
          <Button
            size="xs"
            variant="primary"
            icon="arrow_forward"
            onClick={() => {
              pendingAutoTabRef.current = false;
              setActiveTab('plans');
              syncUrl({ tab: 'plans' });
            }}
          >
            View Matching Plans ({filteredPlans.length})
          </Button>
        </div>
      ) : null}

      {(activeTab === 'bookings' || activeTab === 'plans') && activeTab === 'plans' && filteredPlans.length === 0 && filteredOneTimeBookings.length > 0 ? (
        <div className="rounded-md border border-sky-200 bg-sky-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-sky-950">
          <span className="inline-flex items-center gap-1.5">
            <AppIcon name="event_available" size={16} className="text-sky-700" />
            No packages/plans matched{search.trim() ? <> for <strong>“{search.trim()}”</strong></> : null}, but{' '}
            <strong>{filteredOneTimeBookings.length} matching One-Time Booking{filteredOneTimeBookings.length === 1 ? '' : 's'}</strong> found.
          </span>
          <Button
            size="xs"
            variant="primary"
            icon="arrow_forward"
            onClick={() => {
              pendingAutoTabRef.current = false;
              setActiveTab('bookings');
              if (categoryFilter === 'dcc') {
                setCategoryFilter('all');
                syncUrl({ tab: 'bookings', category: 'all' });
              } else {
                syncUrl({ tab: 'bookings' });
              }
            }}
          >
            View Matching Bookings ({filteredOneTimeBookings.length})
          </Button>
        </div>
      ) : null}

      {(activeTab === 'bookings' || activeTab === 'plans') &&
      debouncedSearch.length >= 3 &&
      matchingCustomers.length > 0 &&
      (activeTab === 'bookings' ? filteredOneTimeBookings.length === 0 : filteredPlans.length === 0) ? (
        <div className="rounded-md border border-emerald-200 bg-emerald-50/60 px-3 py-2.5 space-y-2 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-emerald-950 inline-flex items-center gap-1.5">
              <AppIcon name="person_search" size={16} className="text-emerald-700" />
              Matching Customer{matchingCustomers.length === 1 ? '' : 's'} Found ({matchingCustomers.length})
            </span>
            <span className="text-[11px] text-emerald-800">
              Use existing wash credits below to assign a service, or sell a new package / one-time booking
            </span>
          </div>
          <div className="divide-y divide-emerald-100 rounded-md border border-emerald-200/80 bg-white">
            {matchingCustomers.map((c) => (
              <MatchedCustomerBookingCard
                key={c.id}
                customer={c}
                bookings={bookingsByCustomerId.get(String(c.id)) || []}
                allScopedBookings={scopedBookings}
                canManageBookings={canManageBookings}
                canReadCustomers={canReadCustomers}
                canViewContracts={canViewContracts}
                onAssignEntitlement={(payload) => setAssignEntModal({ open: true, ...payload })}
                onOpenBookingPlan={(booking) => {
                  setActiveTab(getBookingType(booking) === 'package' ? 'plans' : 'bookings');
                  setSelectedBooking(booking);
                }}
                onScheduleBooking={(booking) => {
                  setActiveTab(getBookingType(booking) === 'package' ? 'plans' : 'bookings');
                  openScheduleModal(booking);
                }}
                onSellNewPackage={(customerId) =>
                  openUnifiedBooking({ commercialMode: 'new_package', customerId })
                }
                onNewOneTimeBooking={(customerId) =>
                  openUnifiedBooking({ commercialMode: 'one_time_paid', customerId })
                }
              />
            ))}
          </div>
        </div>
      ) : null}

      {/* TAB 1: BOOKINGS (One-Time Services & Appointments) */}
      {activeTab === 'bookings' ? (
        <Card padding="p-0">
          <DataTable
            columns={oneTimeColumns}
            rows={filteredOneTimeBookings}
            loading={bookingsQuery.isLoading}
            error={bookingsQuery.error?.message}
            onRetry={() => bookingsQuery.refetch()}
            onRowClick={(row) => setSelectedBooking(row)}
            emptyTitle={
              hasActiveFilters
                ? `No matching one-time bookings${search.trim() ? ` for “${search.trim()}”` : ''}`
                : 'No one-time bookings found'
            }
            emptyDescription={
              hasActiveFilters && (kpis.oneTimeTotal > 0 || kpis.plansTotal > 0)
                ? `There are ${kpis.oneTimeTotal} one-time booking${kpis.oneTimeTotal === 1 ? '' : 's'} and ${kpis.plansTotal} plan${kpis.plansTotal === 1 ? '' : 's'} in total. Clear filters or check the Plans tab.`
                : 'Click New Booking to book a service, purchase a package/AMC, or schedule a package visit.'
            }
            ariaLabel="One-time bookings registry"
          />
        </Card>
      ) : null}

      {/* TAB 2: PLANS (Active & Historical Packages / DCC Subscriptions) */}
      {activeTab === 'plans' ? (
        <div className="space-y-3">
          <Card padding="p-0">
            <DataTable
              columns={planColumns}
              rows={filteredPlans}
              loading={bookingsQuery.isLoading}
              error={bookingsQuery.error?.message}
              onRetry={() => bookingsQuery.refetch()}
              onRowClick={(row) => setSelectedBooking(row)}
              emptyTitle={
                hasActiveFilters
                  ? `No matching packages or plans${search.trim() ? ` for “${search.trim()}”` : ''}`
                  : 'No packages or plans found'
              }
              emptyDescription={
                hasActiveFilters && (kpis.plansTotal > 0 || kpis.oneTimeTotal > 0)
                  ? `There are ${kpis.plansTotal} plan${kpis.plansTotal === 1 ? '' : 's'} and ${kpis.oneTimeTotal} one-time booking${kpis.oneTimeTotal === 1 ? '' : 's'} in total. Clear filters to view all.`
                  : 'Click New Package to create a DCC subscription or wash combo.'
              }
              ariaLabel="Customer plans and subscriptions registry"
            />
          </Card>

          {unassignedDccVehicles.length > 0 ? (
            <div className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-950">
              <span className="inline-flex items-center gap-1.5">
                <AppIcon name="alt_route" size={16} />
                <strong>{unassignedDccVehicles.length} active DCC vehicle{unassignedDccVehicles.length === 1 ? '' : 's'}</strong> not yet assigned to a permanent route.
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

      {/* TAB 3: UNIFIED CALENDAR (service_jobs + Solar AMC work_occurrences + DCC route summary) */}
      {activeTab === 'calendar' ? (
        <StaffCalendarView
          calendarDate={calendarDate}
          onChangeDate={(next) => {
            setCalendarDate(next);
            syncUrl({ date: next });
          }}
          jobs={jobs}
          unifiedEvents={unifiedEvents}
          dccRouteSummaries={dccRouteSummaries}
          staffList={staffList}
          routes={routes}
          leaveRequests={leaveRequests}
          operatingHours={calendarHoursQuery.data?.operatingHours || null}
          closures={calendarHoursQuery.data?.closures || []}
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
          onSelectSolarVisit={(ev) => setSelectedSolarEvent(ev)}
          onQuickBookSlot={({ date, time, staffId }) =>
            openUnifiedBooking({ commercialMode: 'one_time_paid', date, time, staffId })
          }
        />
      ) : null}

      {/* Compact Booking / Plan Detail Drawer (Payment Status Read-Only, No Embedded CRM/Finance Actions) */}
      <Drawer
        open={Boolean(selectedBooking)}
        onClose={() => setSelectedBooking(null)}
        title={selectedBooking ? `${selectedBooking.package_name || selectedBooking.service_name || 'Booking'}` : 'Details'}
        subtitle={
          selectedBooking
            ? `${selectedBooking.customer_name || 'Customer'} · ${
                selectedBooking.asset_type === 'solar'
                  ? `Solar (${formatSolarPanelsLabel(selectedBooking)})`
                  : selectedBooking.registration_no || 'Vehicle'
              }`
            : ''
        }
        widthClass="max-w-xl"
        footer={
          selectedBooking && canManageBookings ? (
            <div className="flex flex-wrap justify-between gap-2 w-full">
              <div className="flex flex-wrap gap-2">
                {!['cancelled', 'expired', 'completed'].includes(selectedBooking.status) ? (
                  <>
                    <Button size="sm" variant="secondary" icon="edit" onClick={() => openEditModal(selectedBooking)}>
                      Edit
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
                  variant="dangerOutline"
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
            {canManageBookings&&['cancelled','expired'].includes(selectedBooking.status)&&getBookingCategory(selectedBooking)==='dcc' ? <section className="rounded-md border border-slate-200 p-3 space-y-2">
              <div className="font-semibold text-sm">Do not clean • Staff acknowledgments</div>
              {stopNoticeHistoryQuery.isLoading?<div>Loading…</div>:stopNoticeHistoryQuery.isError?<div className="text-rose-700">Unable to load acknowledgments.</div>:!(stopNoticeHistoryQuery.data?.notices||[]).length?<div className="text-slate-500">No route warning recorded for this booking.</div>:(stopNoticeHistoryQuery.data.notices||[]).map(n=><div key={n.id} className="border-t border-slate-200 pt-2"><div className="font-semibold">{n.staff_name||'Staff'} · {n.registration_no}</div><div>Acknowledged: {(n.acknowledgements||[]).length}/3 working days</div>{(n.acknowledgements||[]).map(a=><div key={a.date}>{formatIstDateDisplay(a.date,{compact:true})} ✓</div>)}</div>)}
            </section>:null}
            {/* Key Status & Payment Row (Read-Only Finance Status) */}
            <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2.5 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <StatusBadge
                    label={String(selectedBooking.status || 'active').replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase())}
                    tone={statusToneFor(selectedBooking.status)}
                    dot
                  />
                  <StatusBadge
                    label={`Payment: ${formatPaymentLabel(selectedBooking.payment_status)}`}
                    tone={paymentTone(selectedBooking.payment_status)}
                  />
                </div>
                <span className="font-semibold text-slate-900 tabular-nums">
                  {formatCurrency(selectedBooking.total_amount || 0)}
                </span>
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 tabular-nums">
                <span>
                  {formatIstDateDisplay(selectedBooking.start_date, { compact: true })}
                  {selectedBooking.end_date ? ` – ${formatIstDateDisplay(selectedBooking.end_date, { compact: true })}` : ' (Single / Open)'}
                </span>
                <div className="flex items-center gap-3">
                  {canReadCustomers ? (
                    <Link href={`/customers?customerId=${encodeURIComponent(selectedBooking.customer_id)}`} className="text-slate-700 hover:underline font-medium">
                      Customer Profile →
                    </Link>
                  ) : null}
                  {canViewFinance ? (
                    <Link href="/finance" className="text-slate-700 hover:underline font-medium">
                      View in Finance →
                    </Link>
                  ) : null}
                </div>
              </div>
            </div>

            {/* Customer / Location Summary */}
            <div className="grid grid-cols-2 gap-3 px-1">
              <div>
                <p className="text-[10px] uppercase tracking-wide text-slate-500 font-semibold">Customer</p>
                <p className="font-semibold text-slate-900 mt-0.5">{selectedBooking.customer_name || '—'}</p>
                <p className="text-slate-500">{selectedBooking.customer_phone || selectedBooking.customer_code || '—'}</p>
              </div>
              <div>
                <p className="text-[10px] uppercase tracking-wide text-slate-500 font-semibold">Route / Assignment</p>
                <p className="font-medium text-slate-900 mt-0.5">
                  {selectedBooking.route_name
                    ? `${selectedBooking.route_name} (${selectedBooking.assigned_dcc_staff_name || 'No cleaner'})`
                    : selectedBooking.assigned_dcc_staff_name || (getBookingCategory(selectedBooking) === 'dcc' ? 'Unassigned (Route Planning)' : 'Assigned per visit')}
                </p>
                {getBookingCategory(selectedBooking) === 'dcc' && !selectedBooking.route_id && canManageRoutes && selectedBooking.vehicle_id && selectedBooking.status === 'active' ? (
                  <Button size="xs" variant="secondary" icon="alt_route" onClick={() => openRouteAssignment(selectedBooking)}>Assign route</Button>
                ) : getBookingCategory(selectedBooking) === 'dcc' && !selectedBooking.route_id ? (
                  <Link href="/routes" className="text-sky-700 hover:underline text-[11px]">
                    Open Route Planning →
                  </Link>
                ) : null}
              </div>
            </div>

            {selectedBooking.customer_id ? (
              <details className="rounded-lg border border-slate-200 bg-white overflow-hidden">
                <summary className="cursor-pointer px-3 py-2 bg-slate-50 hover:bg-slate-100 text-xs font-semibold text-slate-800 flex items-center justify-between select-none">
                  <span className="inline-flex items-center gap-1.5">
                    <AppIcon name="folder_shared" size={14} />
                    <span>Customer Context, Assets, Plans &amp; Payment Summary</span>
                  </span>
                  <AppIcon name="expand_more" size={15} className="text-slate-500" />
                </summary>
                <div className="px-3 py-2.5 border-t border-slate-200">
                  <CustomerContextPanel
                    customerId={selectedBooking.customer_id}
                    customerNameFallback={selectedBooking.customer_name}
                    customerPhoneFallback={selectedBooking.customer_phone}
                    activeBooking={selectedBooking}
                    onNewPackage={(cid) => {
                      setSelectedBooking(null);
                      openUnifiedBooking({ commercialMode: 'new_package', customerId: cid });
                    }}
                    onBookOneTime={(cid) => {
                      setSelectedBooking(null);
                      openUnifiedBooking({ commercialMode: 'one_time_paid', customerId: cid });
                    }}
                    onPaymentRecorded={() => {
                      queryClient.invalidateQueries({ queryKey: ['bookings'] });
                    }}
                  />
                </div>
              </details>
            ) : null}

            {/* Package Entitlements Breakdown */}
            {selectedBookingConsumables.length > 0 ? (
              <div className="space-y-2 border-t border-slate-200 pt-3">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                  Included Services &amp; Entitlements
                </p>
                <div className="divide-y divide-slate-100 rounded-md border border-slate-200 bg-white">
                  {selectedBookingConsumables.map((c) => {
                    const isDcc = c.service_category === 'dcc' || c.cadence_mode === 'dcc_recurring';
                    const avail = Math.max(0, Number(c.total_qty || 0) - Number(c.reserved_qty || 0) - Number(c.consumed_qty || 0));
                    return (
                      <div key={c.id} className="px-3 py-2 flex items-center justify-between gap-2">
                        <div>
                          <p className="font-semibold text-slate-900">{c.service_name}</p>
                          <p className="text-[11px] text-slate-500 tabular-nums">
                            {isDcc ? 'Recurring daily schedule' : `${c.consumed_qty || 0} completed · ${c.reserved_qty || 0} booked · ${avail} left`}
                          </p>
                        </div>
                        <Button size="xs" variant="ghost" icon="history" onClick={() => setHistoryModalTarget({ bookingId: selectedBooking.id, consumable: c })}>
                          History
                        </Button>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : null}

            {/* Linked Scheduled Visits */}
            <div className="space-y-2 border-t border-slate-200 pt-3">
              <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
                Scheduled Visits ({selectedBookingJobs.length})
              </p>
              {selectedBookingJobs.length === 0 ? (
                <p className="text-slate-500 px-1">
                  {canScheduleSelectedBooking
                    ? 'No visits scheduled yet. Click "Schedule Visit" below to pick a date and slot.'
                    : 'No individual service visits logged for this record.'}
                </p>
              ) : (
                <div className="divide-y divide-slate-100 rounded-md border border-slate-200 bg-white">
                  {selectedBookingJobs.map((j) => {
                    const openVisit = !['cancelled', 'verified', 'completed'].includes(String(j.status || '').toLowerCase());
                    return (
                      <div key={j.id} className="px-3 py-2 flex items-center justify-between gap-2">
                        <div>
                          <p className="font-semibold text-slate-900">{j.service_name || j.service_category}</p>
                          <p className="text-[11px] text-slate-500 tabular-nums">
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
                              {j.assigned_staff_id ? 'Reassign' : 'Assign'}
                            </Button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {selectedBooking.notes ? (
              <div className="border-t border-slate-200 pt-3 px-1">
                <p className="text-[10px] uppercase tracking-wide text-slate-500 font-semibold">Notes</p>
                <p className="text-slate-700 mt-0.5 whitespace-pre-wrap">{selectedBooking.notes}</p>
              </div>
            ) : null}

            <details className="text-[11px] text-slate-500 px-1 pt-1">
              <summary className="cursor-pointer hover:text-slate-700">Technical Details</summary>
              <p className="font-mono mt-1">Record ID: {selectedBooking.id}</p>
            </details>
          </div>
        ) : null}
      </Drawer>

      {/* Solar AMC Visit Detail Dialog (from Unified Calendar) */}
      <Dialog
        open={Boolean(selectedSolarEvent)}
        onClose={() => setSelectedSolarEvent(null)}
        title="Solar AMC Visit"
        subtitle={selectedSolarEvent?.parentRef?.code ? `Contract ${selectedSolarEvent.parentRef.code}` : 'Solar AMC Contract Visit'}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setSelectedSolarEvent(null)}>Close</Button>
            <Link href="/solar" onClick={() => setSelectedSolarEvent(null)}>
              <Button variant="primary" icon="open_in_new">Open Solar Cleaning</Button>
            </Link>
          </>
        }
      >
        {selectedSolarEvent ? (
          <div className="space-y-2 text-xs text-slate-700">
            <p><strong>Customer:</strong> {selectedSolarEvent.customer?.name || '—'}</p>
            <p><strong>Site:</strong> {selectedSolarEvent.asset?.label || '—'}</p>
            <p><strong>Visit:</strong> {selectedSolarEvent.serviceName}</p>
            <p>
              <strong>Date:</strong> {formatIstDateDisplay(selectedSolarEvent.scheduledDate)}
              {selectedSolarEvent.scheduledTime ? ` at ${formatIstTime(selectedSolarEvent.scheduledTime, { includeSeconds: false })}` : ' (Flexible time)'}
            </p>
            <p><strong>Staff:</strong> {selectedSolarEvent.assignedStaff?.name || 'Unassigned'}</p>
            <div className="pt-1">
              <StatusBadge label={String(selectedSolarEvent.status || '').replace(/_/g, ' ')} tone={statusToneFor(selectedSolarEvent.status)} dot />
            </div>
          </div>
        ) : null}
      </Dialog>

      {/* Edit Booking / Plan Modal */}
      <Dialog
        open={Boolean(editModalBooking)}
        onClose={() => setEditModalBooking(null)}
        title="Edit Booking / Plan"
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
                  setEditError('An audit reason is required to override price.');
                  return;
                }
                updateBookingMutation.mutate({
                  bookingId: editModalBooking.id,
                  status: editForm.status,
                  frequency: editForm.frequency || null,
                  startDate: editForm.startDate || undefined,
                  ...(editForm.endDate
                    ? { endDate: editForm.endDate }
                    : (!editModalBooking?.package_id && editModalBooking?.end_date ? { endDate: null } : {})),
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
            <DatePicker
              label="Start Date (IST)"
              value={editForm.startDate}
              clearable={false}
              onChange={(val) => {
                setEditForm((f) => {
                  const prevStart = f.startDate;
                  const prevEnd = f.endDate;
                  let nextEnd = prevEnd;
                  if (val && prevStart && prevEnd) {
                    const prevStartMs = Date.parse(`${prevStart}T00:00:00Z`);
                    const prevEndMs = Date.parse(`${prevEnd}T00:00:00Z`);
                    const nextStartMs = Date.parse(`${val}T00:00:00Z`);
                    if (Number.isFinite(prevStartMs) && Number.isFinite(prevEndMs) && Number.isFinite(nextStartMs)) {
                      const durationDays = Math.max(0, Math.round((prevEndMs - prevStartMs) / 86400000));
                      nextEnd = shiftIstDate(val, durationDays);
                    }
                  } else if (val && !prevEnd && Number(editModalBooking?.package_validity_days) > 0) {
                    nextEnd = shiftIstDate(val, Number(editModalBooking.package_validity_days));
                  }
                  return { ...f, startDate: val, endDate: nextEnd };
                });
              }}
            />
            <DatePicker
              label="End Date (IST)"
              value={editForm.endDate}
              minDate={editForm.startDate}
              clearable={!editModalBooking?.package_id}
              onChange={(val) => setEditForm((f) => ({ ...f, endDate: val }))}
            />
          </div>
          {editModalBooking?.package_id ? (
            <p className="text-[11px] text-slate-500 -mt-1.5">
              Changing Start Date automatically shifts End Date to preserve plan duration{Number(editModalBooking?.package_validity_days) > 0 ? ` (${editModalBooking.package_validity_days} days)` : ''}.
            </p>
          ) : null}
          <Input label="Total Amount (₹ — role & reason required to change)" type="number" min="0" value={editForm.totalAmount} onChange={(e) => setEditForm((f) => ({ ...f, totalAmount: e.target.value }))} />
          <Textarea label="Notes" rows={2} value={editForm.notes} onChange={(e) => setEditForm((f) => ({ ...f, notes: e.target.value }))} />
          <Input label="Audit Reason (if changing price/status)" value={editForm.reason} onChange={(e) => setEditForm((f) => ({ ...f, reason: e.target.value }))} />
          {editError ? <p role="alert" className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-md p-2">{editError}</p> : null}
        </div>
      </Dialog>

      <Dialog open={Boolean(routeTarget)} onClose={() => !routeAssignMutation.isPending && setRouteTarget(null)} title="Assign recurring DCC route" subtitle={routeTarget?.customer_name || ''} size="md" footer={<><Button variant="secondary" onClick={() => setRouteTarget(null)} disabled={routeAssignMutation.isPending}>Cancel</Button><Button disabled={!routeChoice || !routeTarget?.vehicle_id || routesQuery.isError || routesQuery.isFetching} loading={routeAssignMutation.isPending} onClick={() => routeAssignMutation.mutate({routeId: routeChoice, vehicleId: routeTarget.vehicle_id, bookingId: routeTarget.id})}>Assign route</Button></>}>
        <div className="space-y-3"><p className="text-sm text-slate-700">Vehicle: <strong>{routeTarget?.registration_no || 'Selected vehicle'}</strong></p><p className="text-xs text-slate-600">Choose the permanent cleaning route. The server checks the vehicle and route scope before saving.</p>{routesQuery.isError ? <Button variant="secondary" onClick={() => routesQuery.refetch()}>Retry loading routes</Button> : <Select label="Active route" value={routeChoice} onChange={(e) => setRouteChoice(e.target.value)} options={[{value: '', label: routesQuery.isFetching ? 'Loading routes...' : 'Select route'}, ...routes.map((r) => ({value: r.id, label: `${r.name || r.route_name || 'Route'}${r.staff_name ? ' - '+r.staff_name : ' - Unassigned staff'}`}))]} />}</div>
      </Dialog>
      {/* Contract-Managed DCC Booking Redirect Dialog */}
      <Dialog
        open={Boolean(isDccBookingCancel && cancelPreviewQuery.data?.managedByContract)}
        onClose={() => setCancelBookingTarget(null)}
        size="sm"
        title="Manage DCC Cancellation in Contracts"
        subtitle={cancelBookingTarget?.customer_name || ''}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCancelBookingTarget(null)}>Close</Button>
            <Link href={`/contracts?tab=lifecycle&search=${encodeURIComponent(cancelBookingTarget?.registration_no || cancelBookingTarget?.customer_name || '')}`}>
              <Button variant="primary" icon="open_in_new" onClick={() => setCancelBookingTarget(null)}>
                Open DCC Lifecycle
              </Button>
            </Link>
          </>
        }
      >
        <p className="text-xs text-slate-700 leading-relaxed">
          This Daily Car Cleaning booking is managed by its active contract cycle. Open <strong>Contracts &amp; Entitlements → DCC Lifecycle</strong> to stop future cleanings, stop renewals, and settle the bill in one step.
        </p>
      </Dialog>

      {/* Unified DCC Cancellation Modal for standalone legacy DCC bookings */}
      <DccCancellationModal
        open={Boolean(isDccBookingCancel && !cancelPreviewQuery.data?.managedByContract)}
        onClose={() => {
          setCancelBookingTarget(null);
          setBookingCancelStaleConflict('');
        }}
        preview={cancelPreviewQuery.data}
        loading={cancelPreviewQuery.isLoading || cancelPreviewQuery.isFetching}
        error={cancelPreviewQuery.isError ? (cancelPreviewQuery.error?.message || 'Unable to verify cancellation summary.') : null}
        staleConflict={bookingCancelStaleConflict}
        staleRevision={bookingCancelStaleRevision}
        submitting={cancelBookingMutation.isPending}
        onRetryPreview={() => {
          setBookingCancelStaleConflict('');
          setBookingCancelStaleRevision(n => n + 1);
          cancelPreviewQuery.refetch();
        }}
        onSubmit={(payload) => {
          cancelBookingMutation.mutate({
            bookingId: cancelBookingTarget.id,
            reason: payload.reason,
            remarks: '',
            decision: payload.decision,
            finalCharge: payload.finalCharge,
            settlements: payload.settlements,
            previewVersion: payload.previewVersion,
            idempotencyKey: payload.idempotencyKey,
            effectiveEndDate: payload.effectiveDate,
          });
        }}
      />

      {/* Cancel & Settle Non-DCC Booking Modal */}
      <Dialog
        open={Boolean(cancelBookingTarget && !isDccBookingCancel)}
        onClose={() => setCancelBookingTarget(null)}
        title={cancelBookingTarget && getBookingType(cancelBookingTarget) === 'package' ? 'Cancel service plan' : 'Cancel booking'}
        subtitle={cancelBookingTarget ? `${cancelBookingTarget.customer_name}` : ''}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCancelBookingTarget(null)}>Keep Active</Button>
            <Button
              variant="danger"
              loading={cancelBookingMutation.isPending}
              disabled={!cancelPreviewQuery.data || cancelPreviewQuery.isFetching || cancelPreviewQuery.isError || !cancelForm.reason.trim()}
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
          <div className="rounded-md border border-rose-200 bg-rose-50/70 px-3 py-2 text-rose-900">
            Cancelling stops future scheduled work. Financial settlements, refunds, and waivers are finalized in Finance.
          </div>
          {cancelPreviewQuery.isFetching && <p role="status" className="text-slate-600">Checking cancellation impact...</p>}
          {cancelPreviewQuery.isError && <div role="alert" className="space-y-2 text-rose-700">Unable to verify cancellation impact. No cancellation has been submitted.<br /><Button size="sm" variant="secondary" onClick={() => cancelPreviewQuery.refetch()}>Retry preview</Button></div>}
          {cancelPreviewQuery.data ? (
            <div className="px-3 py-2 rounded-md bg-slate-50 border border-slate-200 tabular-nums">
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

      {/* Schedule Visit Against Existing Entitlement (uses EmbeddedSlotPicker) */}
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
            <p className="rounded-md bg-amber-50 border border-amber-200 p-2.5 text-amber-900">
              No schedulable entitlements found for this plan.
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
                    className={`text-left rounded-md border p-2.5 ${
                      !ent.eligible
                        ? 'border-slate-200 bg-slate-50 opacity-60 cursor-not-allowed'
                        : active
                          ? 'border-slate-900 bg-slate-50 ring-1 ring-slate-900 cursor-pointer'
                          : 'border-slate-200 bg-white hover:border-slate-400 cursor-pointer'
                    }`}
                  >
                    <div className="flex justify-between gap-2 font-semibold text-slate-900">
                      <span>{ent.service_name}</span>
                      <StatusBadge label={ent.eligible ? `${ent.available_qty} left` : ent.eligibility_status.replace(/_/g, ' ')} tone={ent.eligible ? 'success' : 'warning'} />
                    </div>
                    <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
                      {ent.consumed_qty} done · {ent.reserved_qty} booked · {ent.duration_minutes ? `${ent.duration_minutes} min` : 'No duration'}
                    </p>
                    {!ent.eligible ? <p className="text-[11px] text-amber-700 mt-0.5">{ent.eligibility_reason}</p> : null}
                  </button>
                );
              })}
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <DatePicker
              label="Date (IST)"
              value={scheduleJobForm.scheduledDate}
              clearable={false}
              onChange={(val) => setScheduleJobForm((f) => ({ ...f, scheduledDate: val, scheduledTime: '' }))}
            />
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
            <EmbeddedSlotPicker
              date={scheduleJobForm.scheduledDate}
              serviceId={selectedScheduleEntitlement.service_id}
              selectedTime={scheduleJobForm.scheduledTime}
              allowClear={false}
              onSelectTime={(time) => setScheduleJobForm((f) => ({ ...f, scheduledTime: time }))}
            />
          ) : null}

          <Textarea label="Instructions" rows={2} value={scheduleJobForm.notes} onChange={(e) => setScheduleJobForm((f) => ({ ...f, notes: e.target.value }))} />
        </div>
      </Dialog>

      {/* Assign Staff Modal */}
      <Dialog
        open={Boolean(assignJobTarget)}
        onClose={() => setAssignJobTarget(null)}
        title={assignJobTarget?.assigned_staff_id ? 'Reassign staff' : 'Assign staff'}
        subtitle={assignJobTarget ? `${assignJobTarget.customer_name} · ${assignJobTarget.service_name || assignJobTarget.service_category}` : ''}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setAssignJobTarget(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={assignJobMutation.isPending}
              disabled={!assignStaffId || String(assignStaffId) === String(assignJobTarget?.assigned_staff_id || '')}
              onClick={() => {
                if (!assignStaffId) return toast.error('Select a capable staff member.');
                assignJobMutation.mutate({
                  jobId: assignJobTarget.id,
                  staffId: assignStaffId,
                  isReassign: Boolean(assignJobTarget?.assigned_staff_id),
                });
              }}
            >
              {assignJobTarget?.assigned_staff_id ? 'Confirm reassignment' : 'Assign staff'}
            </Button>
          </>
        }
      >
        <div className="space-y-3">
        {assignJobTarget?.assigned_staff_id && <p className="rounded-md bg-slate-50 border border-slate-200 p-3 text-sm">Current assignee: <strong>{staffList.find((s) => String(s.id) === String(assignJobTarget.assigned_staff_id))?.name || assignJobTarget.assigned_staff_name || 'Assigned staff'}</strong></p>}
        <p className="text-xs text-slate-600">Choose a staff member qualified for this service. The server validates the assignment before saving.</p>
        <Select
          label="Eligible staff"
          value={assignStaffId}
          options={[
            { value: '', label: 'Select staff…' },
            ...staffList
              .filter((s) => staffMatchesCategory(s, normalizeCategory(assignJobTarget?.service_category)))
              .map((s) => ({ value: s.id, label: `${s.name || s.staff_name}${s.staff_code ? ` (${s.staff_code})` : ''}` })),
          ]}
          onChange={(e) => setAssignStaffId(e.target.value)}
        />
        </div>
      </Dialog>

      {/* Reschedule Visit Modal (Unified Policy enforced server-side) */}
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
                  staffId: rescheduleForm.staffId || null,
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
          <p className="rounded-lg bg-sky-50 border border-sky-200 px-3 py-2 text-xs text-sky-900">
            Rescheduling updates the scheduled date, time slot, and assigned staff member. It does not change billed invoice totals or deduct an extra package credit.
          </p>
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

      {addressReviewOpen && (
        <Dialog open={addressReviewOpen} onClose={() => setAddressReviewOpen(false)} title="Address Serviceability Review Queue" size="lg">
          <AddressReviewQueuePanel />
        </Dialog>
      )}

      <JobBookingAssignmentDialog
        open={guidedDialog.open}
        mode={guidedDialog.mode}
        initialCommercialMode={guidedDialog.initialCommercialMode}
        initialCustomerId={guidedDialog.initialCustomerId}
        initialDate={guidedDialog.initialDate}
        initialTime={guidedDialog.initialTime}
        initialStaffId={guidedDialog.initialStaffId}
        initialJob={guidedDialog.initialJob}
        packages={packages}
        services={services}
        staffList={staffList}
        onClose={() =>
          setGuidedDialog({
            open: false,
            mode: 'new_booking',
            initialCommercialMode: null,
            initialCustomerId: null,
            initialDate: null,
            initialTime: null,
            initialStaffId: null,
            initialJob: null,
          })
        }
        onSuccess={(res, message) => {
          queryClient.invalidateQueries({ queryKey: ['bookings'] });
          queryClient.invalidateQueries({ queryKey: ['special-jobs'] });
          queryClient.invalidateQueries({ queryKey: ['unified-calendar-events'] });
          queryClient.invalidateQueries({ queryKey: ['embedded-slots'] });
          queryClient.invalidateQueries({ queryKey: ['booking-slots'] });
          queryClient.invalidateQueries({ queryKey: ['unassigned-dcc-vehicles'] });
          queryClient.invalidateQueries({ queryKey: ['solarContracts'] });
          queryClient.invalidateQueries({ queryKey: ['solarVisits'] });
          queryClient.invalidateQueries({ queryKey: ['finance'] });
          queryClient.invalidateQueries({ queryKey: ['customer-finance-summary'] });
          toast?.success?.(message || 'Booking saved successfully.');
          if (res?.settlement?.warnings?.length) {
            toast?.info?.(res.settlement.warnings[0]);
          }
        }}
      />

      <EntitlementAssignDialog
        open={assignEntModal.open}
        customerId={assignEntModal.customerId}
        customerName={assignEntModal.customerName}
        account={assignEntModal.account}
        addresses={assignEntModal.addresses}
        vehicles={assignEntModal.vehicles}
        solars={assignEntModal.solars}
        onClose={() =>
          setAssignEntModal({
            open: false,
            customerId: '',
            customerName: '',
            account: null,
            addresses: [],
            vehicles: [],
            solars: [],
          })
        }
        onAssigned={() => {
          queryClient.invalidateQueries({ queryKey: ['bookings'] });
          queryClient.invalidateQueries({ queryKey: ['special-jobs'] });
          queryClient.invalidateQueries({ queryKey: ['unified-calendar-events'] });
          queryClient.invalidateQueries({ queryKey: ['customer-entitlements-lookup', assignEntModal.customerId] });
          queryClient.invalidateQueries({ queryKey: ['customer-profile', assignEntModal.customerId] });
        }}
      />
      {/* Mobile Bookings & Plans Filter Drawer */}
      <Drawer
        open={mobileFiltersOpen}
        onClose={() => setMobileFiltersOpen(false)}
        title={`Filter ${activeTab === 'plans' ? 'Plans' : 'Bookings'}`}
        subtitle="Narrow down records by date, service, status, payment, or staff assignment"
        footer={
          <div className="flex items-center justify-between gap-2 w-full">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              icon="filter_alt_off"
              onClick={() => {
                clearAllFilters();
                setMobileFiltersOpen(false);
              }}
            >
              Reset All
            </Button>
            <Button
              type="button"
              variant="primary"
              size="sm"
              onClick={() => setMobileFiltersOpen(false)}
            >
              Show Results ({activeTab === 'plans' ? filteredPlans.length : filteredOneTimeBookings.length})
            </Button>
          </div>
        }
      >
        <div className="space-y-3">
          <DateRangePicker
            label="Date Range (IST)"
            startDate={dateRange.startDate}
            endDate={dateRange.endDate}
            onChange={({ startDate, endDate }) => setDateRange({ startDate: startDate || '', endDate: endDate || '' })}
          />
          <Select
            label={activeTab === 'plans' ? 'Category' : 'Service'}
            value={categoryFilter}
            options={activeTab === 'plans' ? CATEGORY_OPTIONS : ONE_TIME_CATEGORY_OPTIONS}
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
            label="Assignment"
            value={assignedFilter}
            options={ASSIGNED_OPTIONS}
            onChange={(e) => {
              setAssignedFilter(e.target.value);
              syncUrl({ assigned: e.target.value });
            }}
          />
        </div>
      </Drawer>
    </div>
  );
}

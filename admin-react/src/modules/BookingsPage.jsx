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
import { useAuth } from '../lib/authContext';
import {
  buildDrillDownHref,
  matchesOrgScopeParams,
  parseDrillDownSearch,
  updateCurrentQueryParams,
} from '../lib/drillDown';
import {
  Button,
  Card,
  DataTable,
  DatePicker,
  Dialog,
  Drawer,
  Input,
  KpiCard,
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

const BOOKING_STATUS_OPTIONS = [
  { value: 'all', label: 'All Booking Statuses' },
  { value: 'active', label: 'Active' },
  { value: 'paused', label: 'Paused' },
  { value: 'completed', label: 'Completed' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'expired', label: 'Expired' },
];

const PAYMENT_STATUS_OPTIONS = [
  { value: 'all', label: 'All Payment Statuses' },
  { value: 'unpaid', label: 'Unpaid' },
  { value: 'partial', label: 'Partial' },
  { value: 'paid', label: 'Paid' },
  { value: 'overpaid', label: 'Overpaid' },
  { value: 'legacy_unverified', label: 'Legacy Unverified' },
];

const CATEGORY_OPTIONS = [
  { value: 'all', label: 'All Categories' },
  { value: 'dcc', label: 'Daily Car Cleaning' },
  { value: 'car_wash', label: 'Car Wash' },
  { value: 'solar', label: 'Solar Cleaning' },
  { value: 'detailing', label: 'Detailing' },
];

const ASSIGNED_OPTIONS = [
  { value: 'all', label: 'All Assignment States' },
  { value: 'assigned', label: 'Assigned' },
  { value: 'unassigned', label: 'Unassigned Only' },
];

const CATEGORY_LABELS = {
  dcc: 'Daily Car Cleaning',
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

function isBookingAssigned(b) {
  if (!b) return false;
  return Boolean(b.route_id || b.assigned_dcc_staff_id);
}

function formatPaymentStatusLabel(raw) {
  const val = String(raw || 'unpaid').toLowerCase();
  if (val === 'legacy_unverified') return 'Legacy Unverified';
  return val.replace(/_/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
}

function sanitizeCustomerField(raw) {
  if (raw === null || raw === undefined) return '';
  const s = String(raw).trim();
  if (!s || /^(undefined|null|\[object\s+object\])$/i.test(s)) return '';
  return s;
}

function getCustomerVehicleRegs(c) {
  if (!c) return [];
  const regs = [];
  if (Array.isArray(c.vehicles)) {
    for (const v of c.vehicles) {
      const reg = sanitizeCustomerField(v?.registration_no || v?.registrationNo);
      if (reg && !regs.includes(reg)) regs.push(reg);
    }
  }
  if (regs.length === 0) {
    const single = sanitizeCustomerField(c.vehicle);
    if (single) regs.push(single);
  }
  return regs;
}

function formatCustomerOptionLabel(c) {
  if (!c) return 'Unnamed Customer';
  const name = sanitizeCustomerField(c.customerName || c.name || c.full_name) || 'Unnamed Customer';
  const phone = sanitizeCustomerField(c.phone || c.customerNumber || c.customer_phone);
  const code = sanitizeCustomerField(c.customerCode || c.customer_code);
  const regs = getCustomerVehicleRegs(c);
  const details = [phone || code, regs.join(', ')].filter(Boolean);
  return details.length > 0 ? `${name} (${details.join(' · ')})` : name;
}

function customerMatchesSearch(c, query) {
  const q = String(query || '').trim().toLowerCase();
  if (!q) return true;
  const hay = [
    sanitizeCustomerField(c.customerName || c.name || c.full_name),
    sanitizeCustomerField(c.phone || c.customerNumber || c.customer_phone),
    sanitizeCustomerField(c.customerCode || c.customer_code),
    ...getCustomerVehicleRegs(c),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return hay.includes(q);
}

function staffMatchesCategory(staff, category) {
  if (!staff) return false;
  const active = staff.is_active === true || staff.active === true || staff.isActive === true || staff.active === 'Yes';
  if (!active || String(staff.status || '').toLowerCase() === 'inactive') return false;
  if (category === 'dcc') return staff.can_dcc !== false && Boolean(staff.can_dcc ?? true);
  if (category === 'car_wash') return Boolean(staff.can_wash ?? staff.can_car_wash ?? true);
  if (category === 'solar') return Boolean(staff.can_solar ?? true);
  if (category === 'detailing') return Boolean(staff.can_detailing ?? true);
  return true;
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

  const urlParams = useMemo(() => parseDrillDownSearch(wouterSearch), [wouterSearch]);

  const [activeTab, setActiveTab] = useState(urlParams.tab || 'list');
  const [search, setSearch] = useState(urlParams.search || '');
  const [statusFilter, setStatusFilter] = useState(urlParams.status || 'all');
  const [paymentFilter, setPaymentFilter] = useState(urlParams.paymentStatus || 'all');
  const [categoryFilter, setCategoryFilter] = useState(urlParams.category || 'all');
  const [assignedFilter, setAssignedFilter] = useState(urlParams.assigned || 'all');
  const [calendarDate, setCalendarDate] = useState(urlParams.date || formatIstDate());
  const [slotDate, setSlotDate] = useState(urlParams.date || formatIstDate());
  const [slotDuration, setSlotDuration] = useState(30);
  const [calendarConfigForm, setCalendarConfigForm] = useState({
    openTime: '06:00',
    closeTime: '20:00',
    slotStepMinutes: '15',
    hourlyCapacity: '8',
    workingDays: [0, 1, 2, 3, 4, 5, 6],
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

  useEffect(() => {
    if (urlParams.tab) setActiveTab(urlParams.tab);
    if (urlParams.search !== undefined) setSearch(urlParams.search);
    if (urlParams.status) setStatusFilter(urlParams.status);
    if (urlParams.paymentStatus) setPaymentFilter(urlParams.paymentStatus);
    if (urlParams.category) setCategoryFilter(urlParams.category);
    if (urlParams.assigned) setAssignedFilter(urlParams.assigned);
    if (urlParams.date) setCalendarDate(urlParams.date);
    setOrgScope({
      businessUnitId: urlParams.businessUnitId || '',
      cityId: urlParams.cityId || '',
      zoneId: urlParams.zoneId || '',
    });
  }, [urlParams]);

  // Selection & Modals
  const [selectedBooking, setSelectedBooking] = useState(null);
  const [historyModalTarget, setHistoryModalTarget] = useState(null);
  const [editModalBooking, setEditModalBooking] = useState(null);
  const [editForm, setEditForm] = useState({ status: 'active', frequency: '', startDate: '', endDate: '', totalAmount: '', notes: '', reason: '' });
  const [editError, setEditError] = useState(null);
  const [createError, setCreateError] = useState(null);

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

  const [createOpen, setCreateOpen] = useState(false);
  const [customerSearch, setCustomerSearch] = useState('');
  const [addingSolarSite, setAddingSolarSite] = useState(false);
  const [newSolarSiteForm, setNewSolarSiteForm] = useState({ siteLabel: '', panelCount: '', kwLoad: '' });
  const [solarQuotePreview, setSolarQuotePreview] = useState(null);
  const [solarQuoteError, setSolarQuoteError] = useState(null);
  const [createForm, setCreateForm] = useState({
    customerId: '',
    assetType: 'vehicle',
    vehicleId: '',
    solarId: '',
    locationId: '',
    mode: 'package',
    packageId: '',
    serviceId: '',
    frequency: 'monthly',
    assignedDccStaffId: '',
    startDate: formatIstDate(),
    endDate: '',
    notes: '',
    solarBookingMode: 'new_purchase',
    solarContractId: '',
    solarPlanTarget: '',
    solarVisitsCount: '1',
    solarFrequency: 'quarterly',
    solarCustomDates: '',
  });

  // Primary Data Queries
  const bookingsQuery = useQuery({
    queryKey: ['bookings'],
    queryFn: () => restRequest('/api/v1/bookings'),
    staleTime: 25_000,
  });

  const bookingsRegistryQuery = useQuery({
    queryKey: ['bookings', 'registry', categoryFilter],
    queryFn: () =>
      restRequest(
        `/api/v1/bookings${categoryFilter !== 'all' ? `?category=${encodeURIComponent(categoryFilter)}` : ''}`
      ),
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

  const staffQuery = useQuery({
    queryKey: ['staff-list', 'active'],
    queryFn: () => restRequest('/api/v1/workforce/staff?status=active'),
    staleTime: 120_000,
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

  const customersQuery = useQuery({
    queryKey: ['customers', 'booking-picker'],
    queryFn: () => restRequest('/api/v1/crm/customers'),
    enabled: canReadCustomers && createOpen,
    staleTime: 60_000,
  });

  const createCustomerProfileQuery = useQuery({
    queryKey: ['customer-profile', createForm.customerId],
    queryFn: () => restRequest(`/api/v1/crm/customers/${encodeURIComponent(createForm.customerId)}/profile`),
    enabled: canReadCustomers && createOpen && Boolean(createForm.customerId),
  });

  const customerSolarContractsQuery = useQuery({
    queryKey: ['customer-solar-contracts', createForm.customerId],
    queryFn: () => restRequest(`/api/v1/contracts?contractType=solar_amc&customerId=${encodeURIComponent(createForm.customerId)}`),
    enabled: createOpen && createForm.assetType === 'solar' && Boolean(createForm.customerId),
  });

  const selectedCustomerProfileQuery = useQuery({
    queryKey: ['customer-profile', selectedBooking?.customer_id],
    queryFn: () => restRequest(`/api/v1/crm/customers/${encodeURIComponent(selectedBooking.customer_id)}/profile`),
    enabled: canReadCustomers && Boolean(selectedBooking?.customer_id),
  });

  const cancelPreviewQuery = useQuery({
    queryKey: ['booking-cancel-preview', cancelBookingTarget?.id],
    queryFn: () =>
      restRequest(`/api/v1/bookings/${encodeURIComponent(cancelBookingTarget.id)}/cancellation-preview`),
    enabled: Boolean(cancelBookingTarget?.id) && canManageBookings,
  });

  const slotsQuery = useQuery({
    queryKey: ['booking-slots', slotDate, slotDuration, orgScope.businessUnitId, orgScope.cityId, orgScope.zoneId],
    queryFn: () => {
      const params = new URLSearchParams({
        date: slotDate,
        durationMinutes: String(slotDuration),
      });
      if (orgScope.businessUnitId) params.set('businessUnitId', orgScope.businessUnitId);
      if (orgScope.cityId) params.set('cityId', orgScope.cityId);
      if (orgScope.zoneId) params.set('zoneId', orgScope.zoneId);
      return restRequest(`/api/v1/bookings/slots?${params.toString()}`);
    },
    enabled: activeTab === 'slots',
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

  const [closurePreview, setClosurePreview] = useState(null);
  const [reserveTargetSlot, setReserveTargetSlot] = useState(null);
  const [reserveIdempotencyKey, setReserveIdempotencyKey] = useState('');
  const [replaceOverrideConfirm, setReplaceOverrideConfirm] = useState(null);
  const [lastReservation, setLastReservation] = useState(null);

  const reserveSlotMutation = useMutation({
    mutationFn: (payload) =>
      restRequest('/api/v1/bookings/slots/reserve', {
        method: 'POST',
        body: payload,
      }),
    onSuccess: async (res) => {
      setLastReservation(res?.reservation || res);
      await queryClient.invalidateQueries({ queryKey: ['booking-slots'] });
      toast.success('15-minute slot hold reserved.');
    },
    onError: (err) => toast.error(err?.message || 'Unable to reserve slot.'),
  });

  const previewClosureMutation = useMutation({
    mutationFn: (payload) =>
      restRequest('/api/v1/bookings/calendar/closures/preview', {
        method: 'POST',
        body: payload,
      }),
    onSuccess: (res) => {
      setClosurePreview(res);
      toast.info('Closure impact preview calculated.');
    },
    onError: (err) => toast.error(err?.message || 'Unable to preview closure impact.'),
  });

  useEffect(() => {
    const oh = slotsQuery.data?.operatingHours;
    if (!oh) return;
    setCalendarConfigForm({
      openTime: String(oh.open_time || oh.openTime || '06:00').slice(0, 5),
      closeTime: String(oh.close_time || oh.closeTime || '20:00').slice(0, 5),
      slotStepMinutes: String(oh.slot_step_minutes ?? oh.slotStepMinutes ?? 15),
      hourlyCapacity: String(oh.hourly_capacity ?? oh.hourlyCapacity ?? 8),
      workingDays: Array.isArray(oh.working_days || oh.workingDays)
        ? (oh.working_days || oh.workingDays).map(Number)
        : [0, 1, 2, 3, 4, 5, 6],
    });
  }, [slotsQuery.data?.operatingHours]);

  const bookings = bookingsQuery.data?.bookings || [];
  const registryBookings = bookingsRegistryQuery.data?.bookings || bookings;
  const bookingsPersistence = bookingsQuery.data?.persistenceMode || (bookingsQuery.isSuccess ? 'postgresql' : 'unknown');
  const jobs = jobsQuery.data?.jobs || [];
  const unassignedDccVehicles = unassignedDccQuery.data?.unassigned || unassignedDccQuery.data?.vehicles || [];
  const staffList = staffQuery.data?.staff || staffQuery.data?.staffList || [];
  const packages = packagesQuery.data?.packages || packagesQuery.data?.catalog || [];
  const services = servicesQuery.data?.services || [];
  const customers = Array.isArray(customersQuery.data)
    ? customersQuery.data
    : (customersQuery.data?.customers || []);

  const filteredCustomerOptions = useMemo(() => {
    const matched = customers.filter((c) => customerMatchesSearch(c, customerSearch));
    if (createForm.customerId && !matched.some((c) => String(c.id) === String(createForm.customerId))) {
      const selected = customers.find((c) => String(c.id) === String(createForm.customerId));
      if (selected) matched.unshift(selected);
    }
    return matched;
  }, [customers, customerSearch, createForm.customerId]);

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

  // Derived Filtered Bookings
  const filteredBookings = useMemo(() => {
    const q = search.trim().toLowerCase();
    return registryBookings.filter((b) => {
      if (!matchesOrgScopeParams(b, orgScope)) return false;
      if (statusFilter !== 'all' && String(b.status || '').toLowerCase() !== statusFilter) return false;
      if (paymentFilter !== 'all' && String(b.payment_status || 'unpaid').toLowerCase() !== paymentFilter) return false;
      const cat = getBookingCategory(b);
      if (categoryFilter !== 'all' && cat !== categoryFilter) return false;
      const assigned = isBookingAssigned(b);
      if (assignedFilter === 'unassigned' && assigned) return false;
      if (assignedFilter === 'assigned' && !assigned) return false;
      if (urlParams.date && activeTab === 'list') {
        const s = extractIstDate(b.start_date);
        const e = extractIstDate(b.end_date);
        if (s && s > urlParams.date) return false;
        if (e && e < urlParams.date) return false;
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
  }, [bookings, orgScope, statusFilter, paymentFilter, categoryFilter, assignedFilter, search, urlParams.date, activeTab]);

  // 7-day Calendar Strip around calendarDate
  const calendarDays = useMemo(() => {
    const days = [];
    for (let offset = -2; offset <= 4; offset += 1) {
      const ymd = shiftIstDate(calendarDate, offset);
      const dayJobs = jobs.filter((j) => matchesOrgScopeParams(j, orgScope) && extractIstDate(j.scheduled_date) === ymd);
      const dayActiveBookings = bookings.filter((b) => {
        if (!matchesOrgScopeParams(b, orgScope)) return false;
        if (String(b.status || '').toLowerCase() !== 'active') return false;
        const s = extractIstDate(b.start_date);
        const e = extractIstDate(b.end_date);
        if (s && ymd < s) return false;
        if (e && ymd > e) return false;
        return true;
      });
      days.push({
        ymd,
        jobsCount: dayJobs.length,
        unassignedCount: dayJobs.filter((j) => !j.assigned_staff_id && !['cancelled', 'verified', 'completed'].includes(j.status)).length,
        activeBookingsCount: dayActiveBookings.length,
      });
    }
    return days;
  }, [calendarDate, jobs, bookings, orgScope]);

  const jobsForCalendarDate = useMemo(() => {
    return jobs.filter((j) => {
      if (!matchesOrgScopeParams(j, orgScope)) return false;
      if (extractIstDate(j.scheduled_date) !== calendarDate) return false;
      if (categoryFilter !== 'all' && normalizeCategory(j.service_category) !== categoryFilter) return false;
      return true;
    });
  }, [jobs, calendarDate, orgScope, categoryFilter]);

  const unassignedJobs = useMemo(() => {
    return jobs.filter(
      (j) =>
        matchesOrgScopeParams(j, orgScope) &&
        !j.assigned_staff_id &&
        !['cancelled', 'verified', 'completed'].includes(String(j.status || '').toLowerCase())
    );
  }, [jobs, orgScope]);

  // KPI Counters (strictly from real PG rows)
  const kpis = useMemo(() => {
    const scoped = bookings.filter((b) => matchesOrgScopeParams(b, orgScope));
    const active = scoped.filter((b) => String(b.status || '').toLowerCase() === 'active').length;
    const unpaidOrPartial = scoped.filter((b) =>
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
      unassignedQueue: unassignedJobs.length + unassignedDccVehicles.length,
    };
  }, [bookings, orgScope, unassignedJobs.length, unassignedDccVehicles.length]);

  // Sync URL on interactive tab/filter updates
  function syncFilterState(patch) {
    updateCurrentQueryParams({
      tab: patch.tab ?? activeTab,
      status: patch.status ?? statusFilter,
      paymentStatus: patch.paymentStatus ?? paymentFilter,
      category: patch.category ?? categoryFilter,
      assigned: patch.assigned ?? assignedFilter,
      date: patch.date ?? calendarDate,
      search: patch.search ?? search,
    });
  }

  function clearAllFilters() {
    setSearch('');
    setStatusFilter('all');
    setPaymentFilter('all');
    setCategoryFilter('all');
    setAssignedFilter('all');
    setOrgScope({ businessUnitId: '', cityId: '', zoneId: '' });
    setCalendarDate(formatIstDate());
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
  }

  // Mutations
  const updateBookingMutation = useMutation({
    mutationFn: (body) =>
      restRequest(`/api/v1/bookings/${encodeURIComponent(body.bookingId || body.id)}`, {
        method: 'PATCH',
        body,
      }),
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
      const msg = err?.code === 'PRICE_OVERRIDE_FORBIDDEN' || err?.status === 403
        ? `Role denied: ${err?.message || 'Your role is not permitted to override booking price.'}`
        : (err?.message || 'Failed to update booking');
      setEditError(msg);
      toast.error(msg);
    },
  });

  const cancelBookingMutation = useMutation({
    mutationFn: (body) =>
      restRequest(`/api/v1/bookings/${encodeURIComponent(body.bookingId || body.id)}/cancel-and-settle`, {
        method: 'POST',
        body,
      }),
    onSuccess: () => {
      toast.success('Booking cancelled & settled cleanly.');
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['special-jobs'] });
      setCancelBookingTarget(null);
      setSelectedBooking(null);
    },
    onError: (err) => toast.error(err?.message || 'Failed to cancel booking'),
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

  const createServiceJobMutation = useMutation({
    mutationFn: (body) => restRequest('/api/v1/bookings/service-jobs', { method: 'POST', body }),
    onSuccess: () => {
      toast.success('Service visit scheduled.');
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['special-jobs'] });
      setScheduleJobTarget(null);
    },
    onError: (err) => toast.error(err?.message || 'Failed to schedule visit'),
  });

  const assignJobMutation = useMutation({
    mutationFn: (body) =>
      restRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(body.jobId || body.id)}/assign`, {
        method: 'POST',
        body,
      }),
    onSuccess: () => {
      toast.success('Staff assigned to service job.');
      queryClient.invalidateQueries({ queryKey: ['special-jobs'] });
      setAssignJobTarget(null);
      setAssignStaffId('');
    },
    onError: (err) => toast.error(err?.message || 'Failed to assign job'),
  });

  const rescheduleJobMutation = useMutation({
    mutationFn: (body) =>
      restRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(body.jobId || body.id)}/reschedule`, {
        method: 'POST',
        body,
      }),
    onSuccess: () => {
      toast.success('Service job rescheduled.');
      queryClient.invalidateQueries({ queryKey: ['special-jobs'] });
      setRescheduleTarget(null);
    },
    onError: (err) => toast.error(err?.message || 'Failed to reschedule job'),
  });

  const addSolarSiteMutation = useMutation({
    mutationFn: (body) => restRequest('/api/v1/crm/solar-installations', { method: 'POST', body }),
    onSuccess: (res) => {
      toast.success('Solar installation added.');
      setAddingSolarSite(false);
      setNewSolarSiteForm({ siteLabel: '', panelCount: '', kwLoad: '' });
      queryClient.invalidateQueries({ queryKey: ['customer-profile', createForm.customerId] });
      const newId = res?.solarInstallation?.id;
      if (newId) setCreateForm((f) => ({ ...f, solarId: newId }));
    },
    onError: (err) => toast.error(err?.message || 'Failed to add solar installation'),
  });

  const solarBookingMutation = useMutation({
    mutationFn: async (params) => {
      if (params.solarBookingMode === 'existing_amc') {
        return restRequest(`/api/v1/contracts/${encodeURIComponent(params.solarContractId)}/solar-book-visit`, {
          method: 'POST',
          body: {
            scheduledDate: params.startDate,
            notes: params.notes || undefined,
          },
        });
      }
      const quoteRes = await restRequest('/api/v1/catalogue/pricing/quote', {
        method: 'POST',
        body: {
          ...(params.targetKind === 'package'
            ? { packageVersionId: params.versionId }
            : { serviceVersionId: params.versionId }),
          customerId: params.customerId,
          solarInstallationId: params.solarId,
          visitCount: Number(params.visitsCount || 1),
          saveQuote: true,
        },
      });
      const savedQuoteId = quoteRes?.savedQuote?.id;
      if (!savedQuoteId) throw new Error('Failed to save Solar quote.');
      const contractRes = await restRequest('/api/v1/contracts/solar/from-quote', {
        method: 'POST',
        body: {
          quoteId: savedQuoteId,
          startDate: params.startDate,
          serviceFrequency: params.frequency,
          billingModel: 'advance',
        },
      });
      const contractId = contractRes?.contract?.id;
      if (!contractId) throw new Error('Failed to create Solar contract.');
      const customDatesList = params.frequency === 'custom' && params.customDates
        ? String(params.customDates).split(',').map((d) => d.trim()).filter(Boolean)
        : null;
      return restRequest(`/api/v1/contracts/${encodeURIComponent(contractId)}/solar-activate`, {
        method: 'POST',
        body: {
          issueAdvanceInvoice: true,
          ...(customDatesList && customDatesList.length > 0 ? { customVisitDates: customDatesList } : {}),
        },
      });
    },
    onSuccess: () => {
      setCreateError(null);
      toast.success(
        createForm.solarBookingMode === 'existing_amc'
          ? 'Visit scheduled against active Solar AMC contract.'
          : 'Solar contract created, entitlements issued & visits scheduled.'
      );
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['solarContracts'] });
      queryClient.invalidateQueries({ queryKey: ['solarVisits'] });
      queryClient.invalidateQueries({ queryKey: ['solarQuotes'] });
      queryClient.invalidateQueries({ queryKey: ['customer-solar-contracts', createForm.customerId] });
      setCreateOpen(false);
    },
    onError: (err) => {
      const msg = err?.message || 'Failed to complete Solar booking';
      setCreateError(msg);
      toast.error(msg);
    },
  });

  const createBookingMutation = useMutation({
    mutationFn: (body) => restRequest('/api/v1/bookings/legacy-create', { method: 'POST', body }),
    onSuccess: () => {
      setCreateError(null);
      toast.success('Booking created.');
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['unassigned-dcc-vehicles'] });
      setCreateOpen(false);
    },
    onError: (err) => {
      const msg = err?.code === 'ADDON_CAP_EXCEEDED'
        ? `Add-on limit exceeded: ${err.message}`
        : (err?.message || 'Failed to create booking');
      setCreateError(msg);
      toast.error(msg);
    },
  });

  const saveCalendarConfigMutation = useMutation({
    mutationFn: (body) =>
      restRequest('/api/v1/bookings/calendar/config', {
        method: 'POST',
        body,
      }),
    onSuccess: () => {
      toast.success('Operational hours & slot capacity saved.');
      queryClient.invalidateQueries({ queryKey: ['booking-slots'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to save calendar config'),
  });

  const saveDateOverrideMutation = useMutation({
    mutationFn: (body) =>
      restRequest('/api/v1/bookings/calendar/date-override', {
        method: 'POST',
        body,
      }),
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
      return restRequest(`/api/v1/bookings/calendar/date-override?${params.toString()}`, {
        method: 'DELETE',
      });
    },
    onSuccess: () => {
      toast.success('Restored weekly default operating hours for this date.');
      queryClient.invalidateQueries({ queryKey: ['booking-date-override'] });
      queryClient.invalidateQueries({ queryKey: ['booking-slots'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to restore weekly default'),
  });

  const addClosureMutation = useMutation({
    mutationFn: (body) =>
      restRequest('/api/v1/bookings/calendar/closures', {
        method: 'POST',
        body,
      }),
    onSuccess: () => {
      toast.success('Operational closure / holiday saved.');
      queryClient.invalidateQueries({ queryKey: ['booking-slots'] });
      setClosureForm((f) => ({ ...f, reason: '' }));
    },
    onError: (err) => toast.error(err?.message || 'Failed to add closure'),
  });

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

  const handleSubmitCreateBooking = (e) => {
    e.preventDefault();
    if (!createForm.customerId) return toast.error('Select a customer');
    if (createForm.assetType === 'solar') {
      if (!createForm.solarId) return toast.error('Select a solar installation');
      if (!createForm.locationId) return toast.error('Select a service location');
      if (createForm.solarBookingMode === 'existing_amc') {
        if (!createForm.solarContractId) return toast.error('Select an active Solar AMC contract');
        solarBookingMutation.mutate({
          solarBookingMode: 'existing_amc',
          solarContractId: createForm.solarContractId,
          startDate: createForm.startDate || formatIstDate(),
          notes: createForm.notes || '',
        });
        return;
      }
      if (!createForm.solarPlanTarget) return toast.error('Select a published Solar plan or service');
      const [targetKind, versionId] = String(createForm.solarPlanTarget).split(':');
      solarBookingMutation.mutate({
        solarBookingMode: 'new_purchase',
        targetKind,
        versionId,
        customerId: createForm.customerId,
        solarId: createForm.solarId,
        visitsCount: createForm.solarVisitsCount || '1',
        frequency: createForm.solarFrequency || 'quarterly',
        customDates: createForm.solarCustomDates || '',
        startDate: createForm.startDate || formatIstDate(),
      });
      return;
    }
    if (createForm.mode === 'package' && !createForm.packageId) return toast.error('Select a package');
    if (createForm.mode === 'service' && !createForm.serviceId) return toast.error('Select a service');
    if (createForm.assetType === 'vehicle' && !createForm.vehicleId) return toast.error('Select a vehicle asset');
    if (!createForm.locationId) return toast.error('Select a service location');

    const selectedCreatePkg = createForm.mode === 'package'
      ? packages.find((p) => String(p.id) === String(createForm.packageId)) || null
      : null;
    const pkgValidityDays = selectedCreatePkg ? Number(selectedCreatePkg.validity_days || 30) : null;
    let customValidityDays = undefined;
    if (createForm.mode === 'service') {
      if (createForm.endDate && createForm.startDate) {
        const diff = Math.round((Date.parse(`${createForm.endDate}T00:00:00Z`) - Date.parse(`${createForm.startDate}T00:00:00Z`)) / 86400000);
        if (diff > 0) customValidityDays = diff;
      }
      if (!customValidityDays) {
        customValidityDays = ['quarterly', 'semi_annual', 'annual'].includes(createForm.frequency) ? 365 : 30;
      }
    }

    const payload = {
      customerId: createForm.customerId,
      assetType: createForm.assetType,
      vehicleId: createForm.assetType === 'vehicle' ? createForm.vehicleId : undefined,
      solarId: createForm.assetType === 'solar' ? createForm.solarId : undefined,
      locationId: createForm.locationId,
      packageId: createForm.mode === 'package' ? createForm.packageId : undefined,
      serviceId: createForm.mode === 'service' ? createForm.serviceId : undefined,
      frequency: createForm.mode === 'package'
        ? (selectedCreatePkg?.items?.[0]?.frequency || createForm.frequency || undefined)
        : (createForm.frequency || undefined),
      validityDays: createForm.mode === 'package' ? pkgValidityDays : customValidityDays,
      assignedDccStaffId: createForm.assignedDccStaffId || undefined,
      startDate: createForm.startDate || formatIstDate(),
      endDate: createForm.endDate || undefined,
      notes: createForm.notes || undefined,
    };
    createBookingMutation.mutate(payload);
  };

  const bookingColumns = [
    {
      key: 'customer',
      label: 'Customer & Asset',
      sortable: true,
      sortValue: (b) => b.customer_name || '',
      render: (b) => (
        <div>
          <p className="font-semibold text-slate-900">{b.customer_name || '—'}</p>
          <p className="text-xs text-slate-500">
            {b.customer_phone || b.customer_code || '—'} ·{' '}
            {b.asset_type === 'solar'
              ? `Solar (${b.panel_count || '?'} panels)`
              : b.registration_no || 'Vehicle'}
          </p>
        </div>
      ),
    },
    {
      key: 'service',
      label: 'Package / Service',
      sortable: true,
      sortValue: (b) => b.package_name || b.service_name || '',
      render: (b) => {
        const cat = getBookingCategory(b);
        return (
          <div>
            <p className="font-medium text-slate-900">{b.package_name || b.service_name || 'Service Booking'}</p>
            <p className="text-xs text-slate-500">
              {CATEGORY_LABELS[cat] || cat} · {b.frequency || 'one_time'} · Rem{' '}
              <span className="font-semibold text-slate-700">{b.remaining_count ?? 0}/{b.total_count ?? 0}</span>
            </p>
          </div>
        );
      },
    },
    {
      key: 'bookingStatus',
      label: 'Booking Status',
      sortable: true,
      sortValue: (b) => b.status || '',
      render: (b) => (
        <div className="space-y-1">
          <StatusBadge label={b.status || 'active'} tone={statusToneFor(b.status)} dot />
          <p className="text-[11px] text-slate-500">
            {formatIstDateDisplay(b.start_date, { compact: true })} → {b.end_date ? formatIstDateDisplay(b.end_date, { compact: true }) : 'Open'}
          </p>
        </div>
      ),
    },
    {
      key: 'paymentStatus',
      label: 'Payment Status',
      sortable: true,
      sortValue: (b) => b.payment_status || 'unpaid',
      render: (b) => {
        const paid = Number(b.paid_amount || 0);
        const total = Number(b.total_amount || 0);
        const due = Math.max(0, total - paid);
        const payStatus = String(b.payment_status || 'unpaid').toLowerCase();
        const tone = payStatus === 'paid' ? 'success' : payStatus === 'partial' ? 'warning' : payStatus === 'legacy_unverified' ? 'info' : 'danger';
        return (
          <div className="space-y-1">
            <StatusBadge label={formatPaymentStatusLabel(payStatus)} tone={tone} />
            <p className="text-[11px] text-slate-600 tabular-nums">
              {formatCurrency(total)} {due > 0 ? `(Due ${formatCurrency(due)})` : ''}
            </p>
          </div>
        );
      },
    },
    {
      key: 'assignment',
      label: 'Schedule & Assignment',
      render: (b) => {
        const linkedJobs = jobsByBookingId.get(String(b.id)) || [];
        if (b.route_name) {
          return (
            <div>
              <StatusBadge label={b.route_name} tone="info" />
              <p className="text-[11px] text-slate-500 mt-0.5">{b.assigned_dcc_staff_name || 'Unstaffed route'}</p>
              {linkedJobs.length > 0 ? (
                <p className="text-[11px] text-slate-500">{linkedJobs.length} scheduled visit{linkedJobs.length > 1 ? 's' : ''}</p>
              ) : null}
            </div>
          );
        }
        if (b.assigned_dcc_staff_name) {
          return <span className="text-xs font-medium text-slate-700">{b.assigned_dcc_staff_name}</span>;
        }
        if (linkedJobs.length > 0) {
          const assignedVisit = linkedJobs.find((j) => j.assigned_staff_name);
          const unassignedCount = linkedJobs.filter((j) => !j.assigned_staff_id).length;
          return (
            <div className="space-y-0.5">
              <StatusBadge
                label={unassignedCount > 0 ? `${unassignedCount} visit unassigned` : `${linkedJobs.length} visit assigned`}
                tone={unassignedCount > 0 ? 'warning' : 'success'}
              />
              <p className="text-[11px] text-slate-500">
                {assignedVisit ? assignedVisit.assigned_staff_name : 'Assign in detail or queue'}
              </p>
            </div>
          );
        }
        return (
          <div className="space-y-0.5">
            <StatusBadge label="Unassigned" tone="warning" />
            <p className="text-[11px] text-slate-500">
              {getBookingCategory(b) === 'dcc' ? 'Needs route / staff' : 'No visit scheduled'}
            </p>
          </div>
        );
      },
    },
  ];

  const customerAssets = createCustomerProfileQuery.data?.profile;
  const selectedProfile = selectedCustomerProfileQuery.data?.profile;
  const selectedBookingConsumables = useMemo(() => {
    if (!selectedBooking || !selectedProfile?.consumables) return [];
    return selectedProfile.consumables.filter((c) => String(c.booking_id) === String(selectedBooking.id));
  }, [selectedBooking, selectedProfile]);

  const hasSchedulableConsumable = useMemo(() => {
    return selectedBookingConsumables.some(
      (c) =>
        c.cadence_mode !== 'dcc_recurring' &&
        Math.max(0, Number(c.total_qty || 0) - Number(c.reserved_qty || 0) - Number(c.consumed_qty || 0)) > 0
    );
  }, [selectedBookingConsumables]);

  const canScheduleSelectedBooking = useMemo(() => {
    if (!selectedBooking) return false;
    if (['cancelled', 'expired', 'completed'].includes(selectedBooking.status)) return false;
    if (hasSchedulableConsumable) return true;
    return getBookingCategory(selectedBooking) !== 'dcc' && Number(selectedBooking.remaining_count ?? 0) > 0;
  }, [selectedBooking, hasSchedulableConsumable]);

  const scheduleTargetCategory = useMemo(() => {
    if (!scheduleJobTarget) return 'car_wash';
    const baseCat = getBookingCategory(scheduleJobTarget);
    if (baseCat !== 'dcc') return baseCat;
    const nonDccConsumable = selectedBookingConsumables.find(
      (c) =>
        c.cadence_mode !== 'dcc_recurring' &&
        Math.max(0, Number(c.total_qty || 0) - Number(c.reserved_qty || 0) - Number(c.consumed_qty || 0)) > 0
    );
    if (nonDccConsumable?.service_category) {
      return normalizeCategory(nonDccConsumable.service_category);
    }
    return 'car_wash';
  }, [scheduleJobTarget, selectedBookingConsumables]);

  const selectedBookingJobs = useMemo(() => {
    if (!selectedBooking) return [];
    return jobs.filter((j) => String(j.booking_id) === String(selectedBooking.id));
  }, [selectedBooking, jobs]);

  const dccStaffOptions = useMemo(
    () => [
      { value: '', label: 'Unassigned (Assign later in Route Planning)' },
      ...staffList
        .filter((s) => staffMatchesCategory(s, 'dcc'))
        .map((s) => ({ value: s.id, label: `${s.name} (${s.staff_code || s.id.slice(0, 6)})` })),
    ],
    [staffList]
  );

  const computedSlots = useMemo(() => {
    const data = slotsQuery.data;
    if (!data) return [];
    if (Array.isArray(data.slots)) return data.slots;

    const oh = data.operatingHours || {};
    const openStr = String(oh.open_time || oh.openTime || '06:00').slice(0, 5);
    const closeStr = String(oh.close_time || oh.closeTime || '20:00').slice(0, 5);
    const step = Math.max(5, Number(oh.slot_step_minutes ?? oh.slotStepMinutes ?? 15));
    const capacity = Math.max(1, Number(oh.hourly_capacity ?? oh.hourlyCapacity ?? 8));

    const toMin = (hhmm) => {
      const [h, m] = String(hhmm).split(':').map(Number);
      return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
    };
    const startMin = toMin(openStr);
    const endMin = toMin(closeStr);

    const bookedByTime = new Map();
    for (const r of data.reservations || []) {
      const key = String(r.slot_time || r.slotTime || '').slice(0, 5);
      if (key) bookedByTime.set(key, Number(r.booked || 0));
    }

    const closures = data.closures || [];
    const isClosedDay = closures.some((c) => !c.is_special_working_day);

    const out = [];
    for (let m = startMin; m + slotDuration <= endMin; m += step) {
      const hh = String(Math.floor(m / 60)).padStart(2, '0');
      const mm = String(m % 60).padStart(2, '0');
      const time = `${hh}:${mm}`;
      const booked = bookedByTime.get(time) || 0;
      const available = isClosedDay ? 0 : Math.max(0, capacity - booked);
      out.push({ time, booked, capacity, available, closed: isClosedDay });
    }
    return out;
  }, [slotsQuery.data, slotDuration]);

  const selectedPackageObj = useMemo(
    () => packages.find((p) => String(p.id) === String(createForm.packageId)),
    [packages, createForm.packageId]
  );
  const selectedServiceObj = useMemo(
    () => services.find((s) => String(s.id) === String(createForm.serviceId)),
    [services, createForm.serviceId]
  );
  const createRequiresDccStaff = useMemo(() => {
    if (createForm.mode === 'package' && selectedPackageObj) {
      return Boolean(
        selectedPackageObj.items?.some((it) => it.service_category === 'dcc' || it.category === 'dcc') ||
          String(selectedPackageObj.name || '').toLowerCase().includes('dcc')
      );
    }
    return selectedServiceObj?.category === 'dcc';
  }, [createForm.mode, selectedPackageObj, selectedServiceObj]);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <PersistenceStatusPill persistenceMode={bookingsPersistence} />
        <div className="flex items-center gap-2 ml-auto">
          <Link href="/operations">
            <Button variant="secondary" icon="engineering">
              Operations &amp; DCC
            </Button>
          </Link>
          {canManageBookings ? (
            <Button
              variant="primary"
              icon="add_circle"
              onClick={() => {
                setCustomerSearch('');
                setCreateOpen(true);
              }}
            >
              New Booking
            </Button>
          ) : null}
        </div>
      </div>

      <DrillDownScopeBanner
        params={{
          date: urlParams.date,
          status: statusFilter,
          paymentStatus: paymentFilter,
          category: categoryFilter,
          assigned: assignedFilter,
          ...orgScope,
        }}
        onClear={clearAllFilters}
      />

      {/* KPI Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <KpiCard label="Total Bookings" value={kpis.total} hint="All recorded bookings" icon="event_note" />
        <KpiCard label="Active Bookings" value={kpis.active} hint="Currently live service schedules" icon="check_circle" tone="success" />
        <KpiCard
          label="Unpaid / Partial"
          value={kpis.unpaidOrPartial}
          hint={`Outstanding ${formatCurrency(kpis.totalDue)}`}
          icon="payments"
          tone={kpis.unpaidOrPartial > 0 ? 'warning' : 'neutral'}
        />
        <KpiCard
          label="Unassigned Queue"
          value={kpis.unassignedQueue}
          hint={`${unassignedJobs.length} jobs · ${unassignedDccVehicles.length} DCC vehicles`}
          icon="assignment_late"
          tone={kpis.unassignedQueue > 0 ? 'danger' : 'success'}
        />
      </div>

      {bookingsPersistence === 'unavailable' ? (
        <DatabaseUnavailableCard title="Central Bookings Unavailable" onRetry={() => bookingsQuery.refetch()} />
      ) : null}

      <Tabs
        activeId={activeTab}
        onChange={(next) => {
          setActiveTab(next);
          syncFilterState({ tab: next });
        }}
        ariaLabel="Bookings & Calendar views"
        tabs={[
          { id: 'list', label: 'Bookings List', icon: 'list_alt', badge: filteredBookings.length },
          { id: 'calendar', label: 'IST Calendar & Schedule', icon: 'calendar_month', badge: jobsForCalendarDate.length },
          { id: 'unassigned', label: 'Unassigned Queue', icon: 'pending_actions', badge: kpis.unassignedQueue },
          { id: 'slots', label: 'Operational Calendar & Slots', icon: 'schedule' },
        ]}
      />

      {activeTab === 'list' ? (
        <Card
          title="Bookings Registry"
          subtitle="Click any booking row to inspect asset details, booking vs payment status, and permitted actions."
        >
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-5 gap-3 mb-4">
            <Input
              label="Search"
              placeholder="Customer, phone, reg no..."
              value={search}
              leadingIcon="search"
              onChange={(e) => {
                setSearch(e.target.value);
                syncFilterState({ search: e.target.value });
              }}
            />
            <Select
              label="Booking Status"
              value={statusFilter}
              options={BOOKING_STATUS_OPTIONS}
              onChange={(e) => {
                setStatusFilter(e.target.value);
                syncFilterState({ status: e.target.value });
              }}
            />
            <Select
              label="Payment Status"
              value={paymentFilter}
              options={PAYMENT_STATUS_OPTIONS}
              onChange={(e) => {
                setPaymentFilter(e.target.value);
                syncFilterState({ paymentStatus: e.target.value });
              }}
            />
            <Select
              label="Category"
              value={categoryFilter}
              options={CATEGORY_OPTIONS}
              onChange={(e) => {
                setCategoryFilter(e.target.value);
                syncFilterState({ category: e.target.value });
              }}
            />
            <Select
              label="Assignment Queue"
              value={assignedFilter}
              options={ASSIGNED_OPTIONS}
              onChange={(e) => {
                setAssignedFilter(e.target.value);
                syncFilterState({ assigned: e.target.value });
              }}
            />
          </div>

          <DataTable
            columns={bookingColumns}
            rows={filteredBookings}
            loading={bookingsQuery.isLoading}
            error={bookingsQuery.error?.message}
            onRetry={() => bookingsQuery.refetch()}
            onRowClick={(row) => setSelectedBooking(row)}
            emptyTitle="No matching bookings"
            emptyDescription="Try clearing or adjusting status, payment status, or search filters."
            ariaLabel="Bookings table"
          />
        </Card>
      ) : null}

      {activeTab === 'calendar' ? (
        <div className="space-y-4">
          <Card
            title={`Operational Calendar — ${calendarDate}`}
            subtitle="Dates shown in IST. Inspect scheduled service jobs & active recurring contracts."
            actions={
              <div className="flex items-center gap-2 flex-wrap">
                <Button
                  size="sm"
                  variant="secondary"
                  icon="chevron_left"
                  onClick={() => {
                    const prev = shiftIstDate(calendarDate, -1);
                    setCalendarDate(prev);
                    syncFilterState({ date: prev });
                  }}
                >
                  Prev
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    const today = formatIstDate();
                    setCalendarDate(today);
                    syncFilterState({ date: today });
                  }}
                >
                  Today (IST)
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  icon="chevron_right"
                  onClick={() => {
                    const next = shiftIstDate(calendarDate, 1);
                    setCalendarDate(next);
                    syncFilterState({ date: next });
                  }}
                >
                  Next
                </Button>
                <DatePicker
                  aria-label="Select IST date"
                  value={calendarDate}
                  clearable={false}
                  compact
                  className="min-w-[190px]"
                  onChange={(val) => {
                    if (!val) return;
                    setCalendarDate(val);
                    syncFilterState({ date: val });
                  }}
                />
              </div>
            }
          >
            <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 mb-5">
              {calendarDays.map((d) => {
                const isSelected = d.ymd === calendarDate;
                return (
                  <button
                    key={d.ymd}
                    type="button"
                    onClick={() => {
                      setCalendarDate(d.ymd);
                      syncFilterState({ date: d.ymd });
                    }}
                    className={`p-3 rounded-xl border text-left transition ${
                      isSelected
                        ? 'border-blue-600 bg-blue-50/90 ring-1 ring-blue-600'
                        : 'border-slate-200 bg-white hover:border-slate-300'
                    }`}
                  >
                    <p className="text-xs font-bold text-slate-900">{formatIstDateDisplay(d.ymd, { compact: true })}</p>
                    <p className="text-[11px] text-slate-600 mt-1">{d.jobsCount} scheduled job(s)</p>
                    <p className="text-[11px] text-slate-500">{d.activeBookingsCount} active contracts</p>
                    {d.unassignedCount > 0 ? (
                      <p className="text-[11px] font-semibold text-rose-600 mt-1">{d.unassignedCount} unassigned</p>
                    ) : null}
                  </button>
                );
              })}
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
                        {j.registration_no || (j.panel_count ? `${j.panel_count} panels` : j.service_category)}
                      </p>
                    </div>
                  ),
                },
                {
                  key: 'service',
                  label: 'Service & Time',
                  render: (j) => (
                    <div>
                      <p className="font-medium text-slate-900">{j.service_name || j.service_category}</p>
                      <p className="text-xs text-slate-500">
                        {j.scheduled_time ? formatIstTime(j.scheduled_time, { includeSeconds: false }) : 'Flexible slot'} · {formatIstDateDisplay(j.scheduled_date, { compact: true })}
                      </p>
                    </div>
                  ),
                },
                {
                  key: 'status',
                  label: 'Job Status',
                  render: (j) => <StatusBadge label={j.status || 'scheduled'} tone={statusToneFor(j.status)} dot />,
                },
                {
                  key: 'staff',
                  label: 'Assigned Staff',
                  render: (j) =>
                    j.assigned_staff_name ? (
                      <span className="text-xs font-medium text-slate-800">
                        {j.assigned_staff_name} ({j.assigned_staff_code || ''})
                      </span>
                    ) : (
                      <StatusBadge label="Unassigned" tone="warning" />
                    ),
                },
                {
                  key: 'actions',
                  label: 'Actions',
                  render: (j) =>
                    canManageBookings && !['cancelled', 'verified'].includes(j.status) ? (
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={(ev) => {
                          ev.stopPropagation();
                          setRescheduleTarget(j);
                          setRescheduleForm({
                            scheduledDate: extractIstDate(j.scheduled_date) || calendarDate,
                            scheduledTime: j.scheduled_time || '',
                            staffId: j.assigned_staff_id || '',
                            reason: '',
                          });
                        }}
                      >
                        Reschedule
                      </Button>
                    ) : (
                      <span className="text-xs text-slate-400">Read-only</span>
                    ),
                },
              ]}
              rows={jobsForCalendarDate}
              loading={jobsQuery.isLoading}
              error={jobsQuery.error?.message}
              onRetry={() => jobsQuery.refetch()}
              emptyTitle={`No non-DCC jobs scheduled for ${calendarDate}`}
              emptyDescription="Select another date above or switch to Daily Cleaning in Operations & DCC."
              ariaLabel="Calendar schedule table"
            />
          </Card>
        </div>
      ) : null}

      {activeTab === 'unassigned' ? (
        <div className="space-y-6">
          <Card
            title="Unassigned Non-DCC Service Jobs"
            subtitle="Scheduled car wash, solar, or detailing visits awaiting staff allocation."
          >
            <DataTable
              columns={[
                {
                  key: 'customer',
                  label: 'Customer',
                  render: (j) => (
                    <div>
                      <p className="font-semibold text-slate-900">{j.customer_name || '—'}</p>
                      <p className="text-xs text-slate-500">{j.customer_phone || '—'} · {j.location_label || 'Location'}</p>
                    </div>
                  ),
                },
                {
                  key: 'category',
                  label: 'Category & Date',
                  render: (j) => (
                    <div>
                      <p className="font-medium text-slate-900">{j.service_name || j.service_category}</p>
                      <p className="text-xs text-slate-500">Scheduled {extractIstDate(j.scheduled_date) || 'Unset'}</p>
                    </div>
                  ),
                },
                {
                  key: 'status',
                  label: 'Status',
                  render: (j) => <StatusBadge label={j.status || 'scheduled'} tone={statusToneFor(j.status)} dot />,
                },
                {
                  key: 'assign',
                  label: 'Assign',
                  render: (j) =>
                    canAssignWork ? (
                      <Button
                        size="sm"
                        variant="primary"
                        onClick={() => {
                          setAssignJobTarget(j);
                          setAssignStaffId('');
                        }}
                      >
                        Assign Staff
                      </Button>
                    ) : (
                      <StatusBadge label="Permission Required" tone="neutral" />
                    ),
                },
              ]}
              rows={unassignedJobs}
              loading={jobsQuery.isLoading}
              emptyTitle="Zero unassigned service jobs"
              emptyDescription="All non-DCC service jobs currently have staff assigned."
            />
          </Card>

          <Card
            title="Unassigned Active DCC Vehicles"
            subtitle="Active DCC vehicle bookings without a mapped DCC route stop or assigned cleaner."
            actions={
              <Link href={buildDrillDownHref('/operations', { tab: 'routes' })}>
                <Button size="sm" variant="secondary" icon="alt_route">
                  Manage Routes in Operations
                </Button>
              </Link>
            }
          >
            <DataTable
              columns={[
                {
                  key: 'vehicle',
                  label: 'Vehicle & Customer',
                  render: (v) => (
                    <div>
                      <p className="font-semibold text-slate-900">{v.registration_no || '—'}</p>
                      <p className="text-xs text-slate-500">{v.customer_name || '—'} · {v.customer_phone || '—'}</p>
                    </div>
                  ),
                },
                {
                  key: 'location',
                  label: 'Address / Area',
                  render: (v) => <span className="text-xs text-slate-700">{v.address_text || v.location_label || '—'}</span>,
                },
                {
                  key: 'package',
                  label: 'Active Plan',
                  render: (v) => <span className="text-xs font-medium text-slate-800">{v.package_name || v.service_name || 'DCC Active'}</span>,
                },
              ]}
              rows={unassignedDccVehicles}
              loading={unassignedDccQuery.isLoading}
              emptyTitle="All active DCC vehicles mapped"
              emptyDescription="No orphaned active DCC vehicles detected."
            />
          </Card>
        </div>
      ) : null}

      {activeTab === 'slots' ? (
        <div className="space-y-5">
          {/* Date & Duration Controls */}
          <Card
            title="Operational Calendar & 15-Minute Slot Availability"
            subtitle={`IST slot capacity and holiday closures for ${formatIstDateDisplay(slotDate)}`}
            actions={
              <PersistenceStatusPill
                persistenceMode={slotsQuery.data?.persistenceMode || (slotsQuery.isSuccess ? 'postgresql' : 'unknown')}
                sourceLabel="calendar"
              />
            }
          >
            <div className="flex flex-wrap items-end gap-3 mb-4">
              <div className="flex items-end gap-1.5">
                <Button
                  size="sm"
                  variant="secondary"
                  icon="chevron_left"
                  onClick={() => setSlotDate((d) => shiftIstDate(d, -1))}
                >
                  Prev
                </Button>
                <DatePicker
                  label="Operational Date (IST)"
                  value={slotDate}
                  clearable={false}
                  onChange={(val) => setSlotDate(val)}
                  className="min-w-[230px]"
                />
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setSlotDate(formatIstDate())}
                >
                  Today
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  icon="chevron_right"
                  onClick={() => setSlotDate((d) => shiftIstDate(d, 1))}
                >
                  Next
                </Button>
              </div>

              <Select
                label="Service Duration"
                value={String(slotDuration)}
                options={[
                  { value: '15', label: '15 minutes' },
                  { value: '30', label: '30 minutes' },
                  { value: '45', label: '45 minutes' },
                  { value: '60', label: '60 minutes' },
                ]}
                onChange={(e) => setSlotDuration(Number(e.target.value))}
                className="w-40"
              />

              <Button
                size="sm"
                variant="secondary"
                icon="refresh"
                loading={slotsQuery.isFetching}
                onClick={() => slotsQuery.refetch()}
              >
                Refresh Slots
              </Button>
            </div>

            {/* Active Closures Banner */}
            {(slotsQuery.data?.closures || []).length > 0 ? (
              <div className="mb-4 space-y-2">
                {slotsQuery.data.closures.map((c, idx) => (
                  <div
                    key={c.id || idx}
                    className={`rounded-xl border px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2 ${
                      c.is_special_working_day
                        ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                        : 'bg-rose-50 border-rose-200 text-rose-900'
                    }`}
                  >
                    <div>
                      <strong>
                        {c.is_special_working_day ? 'Special Working Day' : 'Operational Closure'}
                      </strong>{' '}
                      ({formatIstDateDisplay(c.start_date, { compact: true })} – {formatIstDateDisplay(c.end_date, { compact: true })})
                      {c.reason ? ` · ${c.reason}` : ''}
                    </div>
                    <StatusBadge
                      label={c.closure_policy || 'exclude'}
                      tone={c.is_special_working_day ? 'success' : 'danger'}
                    />
                  </div>
                ))}
              </div>
            ) : null}

            {/* Slot Grid */}
            {slotsQuery.isLoading ? (
              <div className="py-10 text-center text-sm text-slate-500">Loading 15-minute slots…</div>
            ) : slotsQuery.isError ? (
              <div className="py-8 text-center text-sm text-rose-600">
                {slotsQuery.error?.message || 'Unable to load slot availability.'}
              </div>
            ) : computedSlots.length === 0 ? (
              <div className="py-8 text-center text-sm text-slate-500">
                No slots generated for the configured operating hours on this date.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-6 lg:grid-cols-8 gap-2">
                {computedSlots.map((slot) => {
                  const timeLabel = slot.time || slot.slotTime || '—';
                  const booked = Number(slot.booked ?? 0);
                  const cap = Number(slot.capacity ?? 8);
                  const avail = Number(slot.available ?? Math.max(0, cap - booked));
                  const isClosed = Boolean(slot.closed);
                  const isFull = !isClosed && avail <= 0;

                  const toneClasses = isClosed
                    ? 'border-slate-200 bg-slate-100 text-slate-500'
                    : isFull
                    ? 'border-rose-200 bg-rose-50 text-rose-800'
                    : booked > 0
                    ? 'border-amber-200 bg-amber-50 text-amber-900'
                    : 'border-emerald-200 bg-emerald-50/70 text-emerald-900';

                  return (
                    <button
                      type="button"
                      key={timeLabel}
                      disabled={!canManageBookings || isClosed || isFull}
                      onClick={() => {
                        setReserveIdempotencyKey(`res-${slotDate}-${timeLabel}-${Date.now()}`);
                        setLastReservation(null);
                        setReserveTargetSlot({ timeLabel, booked, cap, avail });
                      }}
                      className={`rounded-xl border px-2.5 py-2 text-center transition-shadow ${toneClasses} ${
                        canManageBookings && !isClosed && !isFull ? 'hover:ring-2 hover:ring-blue-500/40 cursor-pointer' : 'cursor-default'
                      }`}
                      title={canManageBookings && !isClosed && !isFull ? 'Click to place 15-min slot hold' : undefined}
                    >
                      <p className="text-xs font-bold tabular-nums">{timeLabel}</p>
                      <p className="text-[11px] mt-0.5 tabular-nums">
                        {isClosed ? 'Closed' : `${booked}/${cap} booked`}
                      </p>
                    </button>
                  );
                })}
              </div>
            )}
          </Card>

          {/* Config & Closure Forms */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            <Card
              title="Weekly Operating Hours & Slot Capacity"
              subtitle="Global default: 06:00–20:00 IST, Monday through Sunday."
            >
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (calendarConfigForm.openTime >= calendarConfigForm.closeTime) {
                    return toast.error('Closing time must be later than opening time.');
                  }
                  const workingDays = Array.isArray(calendarConfigForm.workingDays)
                    ? calendarConfigForm.workingDays
                    : [0, 1, 2, 3, 4, 5, 6];
                  saveCalendarConfigMutation.mutate({
                    openTime: calendarConfigForm.openTime,
                    closeTime: calendarConfigForm.closeTime,
                    slotStepMinutes: Number(calendarConfigForm.slotStepMinutes || 15),
                    hourlyCapacity: Number(calendarConfigForm.hourlyCapacity || 8),
                    workingDays,
                    weeklyOffDays: [0, 1, 2, 3, 4, 5, 6].filter((d) => !workingDays.includes(d)),
                    businessUnitId: orgScope.businessUnitId || undefined,
                    cityId: orgScope.cityId || undefined,
                    zoneId: orgScope.zoneId || undefined,
                  });
                }}
              >
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <TimePicker
                    label="Open Time (IST)"
                    required
                    clearable={false}
                    value={calendarConfigForm.openTime}
                    onChange={(val) =>
                      setCalendarConfigForm((f) => ({ ...f, openTime: val }))
                    }
                  />
                  <TimePicker
                    label="Close Time (IST)"
                    required
                    clearable={false}
                    value={calendarConfigForm.closeTime}
                    onChange={(val) =>
                      setCalendarConfigForm((f) => ({ ...f, closeTime: val }))
                    }
                  />
                </div>
                <div>
                  <p className="text-xs font-medium text-slate-700 mb-1.5">
                    Weekly Schedule (Mon–Sun)
                  </p>
                  <div className="grid grid-cols-7 gap-1.5">
                    {[
                      { dow: 1, label: 'Mon' },
                      { dow: 2, label: 'Tue' },
                      { dow: 3, label: 'Wed' },
                      { dow: 4, label: 'Thu' },
                      { dow: 5, label: 'Fri' },
                      { dow: 6, label: 'Sat' },
                      { dow: 0, label: 'Sun' },
                    ].map(({ dow, label }) => {
                      const isOpenDay = (calendarConfigForm.workingDays || []).includes(dow);
                      return (
                        <button
                          key={dow}
                          type="button"
                          onClick={() =>
                            setCalendarConfigForm((f) => {
                              const prev = f.workingDays || [0, 1, 2, 3, 4, 5, 6];
                              const next = prev.includes(dow)
                                ? prev.filter((d) => d !== dow)
                                : [...prev, dow];
                              return { ...f, workingDays: next };
                            })
                          }
                          className={`rounded-lg border px-1.5 py-1.5 text-center text-[11px] font-semibold transition ${
                            isOpenDay
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-800'
                              : 'border-slate-200 bg-slate-100 text-slate-500'
                          }`}
                        >
                          <div>{label}</div>
                          <div className="text-[10px] font-normal">
                            {isOpenDay ? `${calendarConfigForm.openTime}–${calendarConfigForm.closeTime}` : 'Closed'}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Select
                    label="Slot Interval"
                    value={calendarConfigForm.slotStepMinutes}
                    options={[
                      { value: '15', label: '15 minutes' },
                      { value: '30', label: '30 minutes' },
                    ]}
                    onChange={(e) =>
                      setCalendarConfigForm((f) => ({ ...f, slotStepMinutes: e.target.value }))
                    }
                  />
                  <Input
                    label="Hourly Capacity"
                    type="number"
                    min="1"
                    max="100"
                    required
                    value={calendarConfigForm.hourlyCapacity}
                    onChange={(e) =>
                      setCalendarConfigForm((f) => ({ ...f, hourlyCapacity: e.target.value }))
                    }
                  />
                </div>
                {canManageCalendar ? (
                  <div className="flex justify-end pt-1">
                    <Button
                      type="submit"
                      variant="primary"
                      icon="save"
                      loading={saveCalendarConfigMutation.isPending}
                    >
                      Save Weekly Hours
                    </Button>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">
                    Requires zone management permission to update operating hours.
                  </p>
                )}
              </form>
            </Card>

            <Card
              title="Date-Wise Operating Hours Override"
              subtitle="Set custom hours, full-day closure, partial closure, or restore weekly defaults."
            >
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!dateOverrideForm.date) return toast.error('Date is required');
                  if (dateOverrideForm.mode === 'custom_hours' && dateOverrideForm.openTime >= dateOverrideForm.closeTime) {
                    return toast.error('Closing time must be later than opening time.');
                  }
                  if (dateOverrideForm.mode === 'partial_closure' && dateOverrideForm.partialStart >= dateOverrideForm.partialEnd) {
                    return toast.error('Partial closure end time must be later than start time.');
                  }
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
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <DatePicker
                    label="Select Date (IST)"
                    required
                    clearable={false}
                    value={dateOverrideForm.date}
                    onChange={(val) =>
                      setDateOverrideForm((f) => ({ ...f, date: val }))
                    }
                  />
                  <Select
                    label="Override Mode"
                    value={dateOverrideForm.mode}
                    options={[
                      { value: 'custom_hours', label: 'Custom Hours' },
                      { value: 'full_day_closure', label: 'Full-Day Closure' },
                      { value: 'partial_closure', label: 'Partial-Day Closure' },
                    ]}
                    onChange={(e) =>
                      setDateOverrideForm((f) => ({ ...f, mode: e.target.value }))
                    }
                  />
                </div>

                {dateOverrideQuery.data ? (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs flex items-center justify-between gap-2">
                    <div>
                      <span className="font-semibold text-slate-800">Effective: </span>
                      {dateOverrideQuery.data.isOpen
                        ? (dateOverrideQuery.data.effectiveWindows || []).map((w) => `${w.open}–${w.close}`).join(', ')
                        : `Closed (${dateOverrideQuery.data.reason || 'closure'})`}
                    </div>
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                        dateOverrideQuery.data.source === 'weekly_default'
                          ? 'bg-slate-200 text-slate-700'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {dateOverrideQuery.data.source === 'weekly_default' ? 'Weekly Default' : 'Date Override'}
                    </span>
                  </div>
                ) : null}

                {dateOverrideForm.mode === 'custom_hours' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <TimePicker
                      label="Custom Open (IST)"
                      required
                      clearable={false}
                      value={dateOverrideForm.openTime}
                      onChange={(val) =>
                        setDateOverrideForm((f) => ({ ...f, openTime: val }))
                      }
                    />
                    <TimePicker
                      label="Custom Close (IST)"
                      required
                      clearable={false}
                      value={dateOverrideForm.closeTime}
                      onChange={(val) =>
                        setDateOverrideForm((f) => ({ ...f, closeTime: val }))
                      }
                    />
                  </div>
                ) : dateOverrideForm.mode === 'partial_closure' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <TimePicker
                      label="Closed From (IST)"
                      required
                      clearable={false}
                      value={dateOverrideForm.partialStart}
                      onChange={(val) =>
                        setDateOverrideForm((f) => ({ ...f, partialStart: val }))
                      }
                    />
                    <TimePicker
                      label="Closed Until (IST)"
                      required
                      clearable={false}
                      value={dateOverrideForm.partialEnd}
                      onChange={(val) =>
                        setDateOverrideForm((f) => ({ ...f, partialEnd: val }))
                      }
                    />
                  </div>
                ) : null}

                <Input
                  label="Reason / Note"
                  placeholder="e.g., Festival hours or Maintenance"
                  value={dateOverrideForm.reason}
                  onChange={(e) =>
                    setDateOverrideForm((f) => ({ ...f, reason: e.target.value }))
                  }
                />

                {canManageCalendar ? (
                  <div className="flex flex-wrap justify-between gap-2 pt-1">
                    <Button
                      type="button"
                      variant="secondary"
                      icon="restart_alt"
                      loading={restoreDateDefaultMutation.isPending}
                      onClick={() => restoreDateDefaultMutation.mutate(dateOverrideForm.date)}
                    >
                      Restore Default
                    </Button>
                    <Button
                      type="submit"
                      variant="primary"
                      icon="edit_calendar"
                      loading={saveDateOverrideMutation.isPending}
                    >
                      Apply Date Override
                    </Button>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">
                    Requires zone management permission to manage date overrides.
                  </p>
                )}
              </form>
            </Card>
          </div>

          <div className="grid grid-cols-1 gap-5">
            <Card
              title="Add Holiday / Range Closure"
              subtitle="Block multi-day date ranges for holidays or mark special working days."
            >
              <form
                className="space-y-3"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!closureForm.startDate) return toast.error('Start date is required');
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
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <DatePicker
                    label="Start Date (IST)"
                    required
                    clearable={false}
                    value={closureForm.startDate}
                    onChange={(val) =>
                      setClosureForm((f) => ({ ...f, startDate: val }))
                    }
                  />
                  <DatePicker
                    label="End Date (IST)"
                    value={closureForm.endDate}
                    minDate={closureForm.startDate}
                    onChange={(val) =>
                      setClosureForm((f) => ({ ...f, endDate: val }))
                    }
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Select
                    label="Closure Policy"
                    value={closureForm.closurePolicy}
                    options={[
                      { value: 'exclude', label: 'Exclude (Skip Day)' },
                      { value: 'reschedule', label: 'Reschedule' },
                      { value: 'carry_forward', label: 'Carry Forward' },
                    ]}
                    onChange={(e) =>
                      setClosureForm((f) => ({ ...f, closurePolicy: e.target.value }))
                    }
                  />
                  <Input
                    label="Reason / Holiday Name"
                    placeholder="e.g., Diwali Holiday"
                    value={closureForm.reason}
                    onChange={(e) =>
                      setClosureForm((f) => ({ ...f, reason: e.target.value }))
                    }
                  />
                </div>
                <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={closureForm.isSpecialWorkingDay}
                    onChange={(e) =>
                      setClosureForm((f) => ({
                        ...f,
                        isSpecialWorkingDay: e.target.checked,
                      }))
                    }
                    className="rounded border-slate-300 text-blue-600 focus:ring-blue-500"
                  />
                  Mark as Special Working Day (override closure)
                </label>
                {canManageCalendar ? (
                  <div className="flex justify-end gap-2 pt-1">
                    <Button
                      type="button"
                      variant="secondary"
                      icon="preview"
                      loading={previewClosureMutation.isPending}
                      onClick={() =>
                        previewClosureMutation.mutate({
                          closureDate: closureForm.closureDate,
                          startDate: closureForm.closureDate,
                          endDate: closureForm.closureDate,
                          closurePolicy: closureForm.closurePolicy,
                          businessUnitId: orgScope.businessUnitId || undefined,
                          cityId: orgScope.cityId || undefined,
                          zoneId: orgScope.zoneId || undefined,
                        })
                      }
                    >
                      Preview Impact
                    </Button>
                    <Button
                      type="submit"
                      variant="primary"
                      icon="event_busy"
                      loading={addClosureMutation.isPending}
                    >
                      Add Closure
                    </Button>
                  </div>
                ) : (
                  <p className="text-xs text-slate-500">
                    Requires zone management permission to add closures.
                  </p>
                )}
                {closurePreview ? (
                  <div className="p-3 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-900 space-y-1">
                    <div className="font-semibold">Closure Impact Preview</div>
                    <div>
                      Affected bookings: <strong>{closurePreview.affectedBookingsCount ?? closurePreview.affectedCount ?? 0}</strong>
                      {closurePreview.affectedOccurrencesCount !== undefined
                        ? ` · Occurrences: ${closurePreview.affectedOccurrencesCount}`
                        : ''}
                    </div>
                  </div>
                ) : null}
              </form>
            </Card>
          </div>

          <Card
            title="Calendar Change History"
            subtitle="Recent operating hours, date override, and closure audit events"
          >
            <DataTable
              columns={[
                { key: 'when', label: 'Time (IST)', render: (r) => <span className="text-xs font-mono">{formatIstDateTime(r.created_at || r.changed_at || r.updated_at)}</span> },
                { key: 'type', label: 'Change', render: (r) => <StatusBadge label={String(r.change_type || r.action || r.entity_type || 'update').replace(/_/g, ' ')} tone="info" /> },
                { key: 'actor', label: 'Actor', render: (r) => <span className="text-xs font-medium">{r.changed_by || r.created_by || r.actor || '—'}</span> },
                { key: 'summary', label: 'Details', render: (r) => <span className="text-xs text-slate-600">{r.reason || r.notes || r.summary || r.effective_date || '—'}</span> },
              ]}
              rows={Array.isArray(calendarHistoryQuery.data?.history) ? calendarHistoryQuery.data.history : (Array.isArray(calendarHistoryQuery.data?.events) ? calendarHistoryQuery.data.events : [])}
              loading={calendarHistoryQuery.isLoading}
              error={calendarHistoryQuery.isError ? calendarHistoryQuery.error : null}
              onRetry={() => calendarHistoryQuery.refetch()}
              emptyTitle="No calendar change history recorded yet."
              keyField="id"
            />
          </Card>
        </div>
      ) : null}

      {/* Slot Hold Reservation Dialog (/api/v1/bookings/slots/reserve) */}
      <Dialog
        open={Boolean(reserveTargetSlot)}
        onClose={() => setReserveTargetSlot(null)}
        size="sm"
        title="Reserve 15-Minute Slot Hold"
        subtitle={reserveTargetSlot ? `${formatIstDateDisplay(slotDate)} · ${reserveTargetSlot.timeLabel} IST (${slotDuration} min)` : ''}
        footer={
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setReserveTargetSlot(null)} disabled={reserveSlotMutation.isPending}>
              Close
            </Button>
            <Button
              variant="primary"
              loading={reserveSlotMutation.isPending}
              disabled={Boolean(lastReservation)}
              onClick={() => {
                reserveSlotMutation.mutate({
                  slotDate,
                  slotTime: reserveTargetSlot.timeLabel,
                  durationMinutes: slotDuration,
                  businessUnitId: orgScope.businessUnitId || undefined,
                  cityId: orgScope.cityId || undefined,
                  zoneId: orgScope.zoneId || undefined,
                  idempotencyKey: reserveIdempotencyKey,
                });
              }}
            >
              Confirm Slot Hold
            </Button>
          </div>
        }
      >
        <div className="space-y-3 text-xs text-slate-700">
          <p>
            Available capacity: <strong>{reserveTargetSlot?.avail ?? 0}</strong> of <strong>{reserveTargetSlot?.cap ?? 0}</strong> slots.
            Holds expire automatically after 15 minutes if not converted to a booking.
          </p>
          {lastReservation ? (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-emerald-900 space-y-1">
              <div className="font-semibold">Slot Reserved</div>
              <div>
                Hold ID: <span className="font-mono">{lastReservation.id || 'Active'}</span>
              </div>
              {lastReservation.expires_at ? (
                <div>Expires: {formatIstDateTime(lastReservation.expires_at)}</div>
              ) : null}
            </div>
          ) : null}
        </div>
      </Dialog>

      {/* Booking Detail Drawer */}
      <Drawer
        open={Boolean(selectedBooking)}
        onClose={() => setSelectedBooking(null)}
        title={selectedBooking ? `Booking · ${selectedBooking.customer_name || ''}` : 'Booking Details'}
        subtitle={selectedBooking ? `${selectedBooking.package_name || selectedBooking.service_name || 'Service'} (${selectedBooking.id})` : ''}
        footer={
          selectedBooking && canManageBookings ? (
            <div className="flex flex-wrap justify-between gap-2">
              <div className="flex gap-2">
                {!['cancelled', 'expired', 'completed'].includes(selectedBooking.status) ? (
                  <>
                    <Button size="sm" variant="secondary" icon="edit" onClick={() => openEditModal(selectedBooking)}>
                      Edit / Status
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
                  Cancel & Settle
                </Button>
              ) : null}
            </div>
          ) : null
        }
      >
        {selectedBooking ? (
          <div className="space-y-5 text-sm">
            {/* Separated Booking Status vs Payment Status */}
            <div className="grid grid-cols-2 gap-3 p-3.5 rounded-xl bg-slate-50 border border-slate-200">
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Operational Booking Status</p>
                <div className="mt-1.5">
                  <StatusBadge label={selectedBooking.status} tone={statusToneFor(selectedBooking.status)} dot />
                </div>
                <p className="text-xs text-slate-600 mt-1.5">
                  Remaining: <strong>{selectedBooking.remaining_count ?? 0}</strong> / {selectedBooking.total_count ?? 0}
                </p>
              </div>
              <div>
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Financial Payment Status</p>
                <div className="mt-1.5">
                  <StatusBadge
                    label={formatPaymentStatusLabel(selectedBooking.payment_status)}
                    tone={selectedBooking.payment_status === 'paid' ? 'success' : selectedBooking.payment_status === 'partial' ? 'warning' : 'danger'}
                  />
                </div>
                <p className="text-xs text-slate-600 mt-1.5 tabular-nums">
                  Total {formatCurrency(selectedBooking.total_amount)} · Paid {formatCurrency(selectedBooking.paid_amount || 0)}
                </p>
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="p-3 rounded-xl border border-slate-200">
                <p className="text-xs font-semibold text-slate-500">Customer & Contact</p>
                <p className="font-semibold text-slate-900 mt-1">{selectedBooking.customer_name}</p>
                <p className="text-xs text-slate-600">{selectedBooking.customer_phone || '—'} · {selectedBooking.customer_code || ''}</p>
              </div>
              <div className="p-3 rounded-xl border border-slate-200">
                <p className="text-xs font-semibold text-slate-500">Asset & Location</p>
                <p className="font-semibold text-slate-900 mt-1">
                  {selectedBooking.asset_type === 'solar'
                    ? `Solar (${selectedBooking.panel_count || '?'} panels / ${selectedBooking.kw_load || '?'} kW)`
                    : `${selectedBooking.registration_no || 'Vehicle'} (${selectedBooking.seater_type || ''})`}
                </p>
                <p className="text-xs text-slate-600">{selectedBooking.location_label || selectedBooking.address_text || '—'}</p>
              </div>
            </div>

            <div className="p-3.5 rounded-xl border border-slate-200 space-y-1.5">
              <p className="text-xs font-semibold text-slate-500">Validity, Frequency & Dispatch</p>
              <p className="text-xs text-slate-700">
                Category: <strong>{CATEGORY_LABELS[getBookingCategory(selectedBooking)] || getBookingCategory(selectedBooking)}</strong> · Frequency:{' '}
                <strong>{selectedBooking.frequency || 'one_time'}</strong>
              </p>
              <p className="text-xs text-slate-700">
                Validity: <strong>{formatIstDateDisplay(selectedBooking.start_date)}</strong> to{' '}
                <strong>{selectedBooking.end_date ? formatIstDateDisplay(selectedBooking.end_date) : 'Open-ended'}</strong>
              </p>
              <p className="text-xs text-slate-700">
                Route / Staff: <strong>{selectedBooking.route_name || 'No route'}</strong>{' '}
                {selectedBooking.assigned_dcc_staff_name ? `(${selectedBooking.assigned_dcc_staff_name})` : ''}
              </p>
              {selectedBooking.notes ? <p className="text-xs text-slate-600 pt-1 italic">Notes: {selectedBooking.notes}</p> : null}
            </div>

            {/* Add-ons */}
            {Array.isArray(selectedBooking.addons) && selectedBooking.addons.length > 0 ? (
              <div className="space-y-2">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Booking Add-ons</p>
                <div className="space-y-1.5">
                  {selectedBooking.addons.map((a) => (
                    <div key={a.id} className="flex items-center justify-between p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                      <span className="font-medium text-slate-800">{a.addon_name}</span>
                      <span className="tabular-nums text-slate-600">
                        Qty {a.quantity ?? 1} · {formatCurrency(a.unit_price)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            {/* Consumables Entitlement Breakdown */}
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Package Consumables Ledger</p>
              {!canReadCustomers ? (
                <p className="text-xs text-slate-500">Customer profile detail requires CRM read permission.</p>
              ) : selectedCustomerProfileQuery.isLoading ? (
                <p className="text-xs text-slate-500">Loading consumables…</p>
              ) : selectedBookingConsumables.length === 0 ? (
                <p className="text-xs text-slate-500">No separate package consumable rows linked to this booking.</p>
              ) : (
                <div className="space-y-1.5">
                  {selectedBookingConsumables.map((c) => {
                    const isDccItem = c.service_category === 'dcc' || c.cadence_mode === 'dcc_recurring';
                    const avail = Math.max(0, Number(c.total_qty || 0) - Number(c.reserved_qty || 0) - Number(c.consumed_qty || 0));
                    return (
                      <div key={c.id} className="p-2.5 rounded-xl border border-slate-200 text-xs flex flex-wrap items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold text-slate-900">{c.service_name}</p>
                          <p className="text-slate-500">
                            {c.cadence_mode} ({c.frequency}) · Valid till {extractIstDate(c.valid_until) || '—'}
                          </p>
                        </div>
                        <div className="flex items-center gap-3">
                          <div className="text-right tabular-nums">
                            {isDccItem ? (
                              <>
                                <p className="font-semibold text-slate-900 capitalize">
                                  Recurring · {c.status || 'active'}
                                </p>
                                <p className="text-slate-500">Daily / Alternate schedule</p>
                              </>
                            ) : (
                              <>
                                <p className="font-semibold text-slate-900">
                                  {avail} avail / {c.total_qty}
                                </p>
                                <p className="text-slate-500">
                                  Used {c.consumed_qty} · Res {c.reserved_qty}
                                </p>
                              </>
                            )}
                          </div>
                          <Button
                            size="sm"
                            variant="secondary"
                            icon="history"
                            onClick={() => setHistoryModalTarget({ bookingId: selectedBooking.id, consumable: c })}
                          >
                            View History
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="p-3 rounded-xl bg-blue-50/70 border border-blue-200 text-xs text-slate-700 space-y-1">
              <p className="font-semibold text-blue-900">Booking → Visit → Staff Assignment Workflow</p>
              <p>
                <strong>1. Booking:</strong> Holds the customer&apos;s plan &amp; consumables.{' '}
                <strong>2. Schedule Visit:</strong> Creates a service visit under this existing booking.{' '}
                <strong>3. Staff Assignment:</strong> Assigns a scheduled visit to capable staff below or in the{' '}
                <button
                  type="button"
                  className="font-semibold text-blue-700 underline hover:text-blue-900"
                  onClick={() => {
                    setSelectedBooking(null);
                    setActiveTab('unassigned');
                  }}
                >
                  Unassigned Queue
                </button>
                .
              </p>
            </div>

            {/* Linked Service Jobs */}
            <div className="space-y-2">
              <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">Linked Service Visits ({selectedBookingJobs.length})</p>
              {selectedBookingJobs.length === 0 ? (
                <p className="text-xs text-slate-500">
                  {canScheduleSelectedBooking
                    ? 'No service visits scheduled yet. Click "Schedule Visit" below to create a visit under this booking.'
                    : 'No service jobs logged under this booking yet.'}
                </p>
              ) : (
                <div className="space-y-1.5">
                  {selectedBookingJobs.slice(0, 8).map((j) => {
                    const isVisitOpen = !['cancelled', 'verified', 'completed'].includes(String(j.status || '').toLowerCase());
                    return (
                      <div key={j.id} className="p-2.5 rounded-xl border border-slate-200 text-xs flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-medium text-slate-800">{j.service_name || j.service_category}</p>
                          <p className="text-slate-500">
                            {extractIstDate(j.scheduled_date) || formatIstDateTime(j.created_at)} ·{' '}
                            <span className={j.assigned_staff_name ? 'text-slate-700 font-medium' : 'text-amber-700 font-medium'}>
                              {j.assigned_staff_name || 'Unassigned'}
                            </span>
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <StatusBadge label={j.status} tone={statusToneFor(j.status)} />
                          {canAssignWork && isVisitOpen ? (
                            <Button
                              size="sm"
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
          </div>
        ) : null}
      </Drawer>

      {/* Edit / Pause Booking Modal */}
      <Dialog
        open={Boolean(editModalBooking)}
        onClose={() => setEditModalBooking(null)}
        title="Edit Booking"
        subtitle={editModalBooking ? `${editModalBooking.customer_name} · ${editModalBooking.package_name || editModalBooking.service_name}` : ''}
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditModalBooking(null)}>Close</Button>
            <Button
              variant="primary"
              loading={updateBookingMutation.isPending}
              onClick={() => {
                const origTotal = Number(editModalBooking?.total_amount ?? 0);
                const nextTotal = editForm.totalAmount === '' ? origTotal : Number(editForm.totalAmount);
                const priceChanged = Number.isFinite(nextTotal) && Math.abs(nextTotal - origTotal) > 0.001;
                if (priceChanged && !String(editForm.reason || '').trim()) {
                  const msg = 'Changing booking price requires an audit reason.';
                  setEditError(msg);
                  return toast.error(msg);
                }
                setEditError(null);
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
          <Select
            label="Booking Status"
            value={editForm.status}
            options={BOOKING_STATUS_OPTIONS.filter((o) => o.value !== 'all')}
            onChange={(e) => setEditForm((f) => ({ ...f, status: e.target.value }))}
          />
          <Select
            label="Frequency"
            value={editForm.frequency}
            options={[
              { value: 'daily', label: 'Daily' },
              { value: 'alternate', label: 'Alternate' },
              { value: 'weekly', label: 'Weekly' },
              { value: 'biweekly', label: 'Biweekly' },
              { value: 'monthly', label: 'Monthly' },
              { value: 'quarterly', label: 'Quarterly (Every 3 Months)' },
              { value: 'semi_annual', label: 'Semi-Annual (Every 6 Months)' },
              { value: 'annual', label: 'Annual (Yearly)' },
              { value: 'one_time', label: 'One-Time' },
            ]}
            onChange={(e) => setEditForm((f) => ({ ...f, frequency: e.target.value }))}
          />
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <DatePicker
              label="Start Date (IST)"
              value={editForm.startDate}
              clearable={false}
              onChange={(val) => setEditForm((f) => ({ ...f, startDate: val }))}
            />
            <DatePicker
              label="End Date (IST)"
              value={editForm.endDate}
              minDate={editForm.startDate}
              onChange={(val) => setEditForm((f) => ({ ...f, endDate: val }))}
            />
          </div>
          <Input
            label="Total Amount (₹ — changing requires Reason & permitted role)"
            type="number"
            min="0"
            value={editForm.totalAmount}
            onChange={(e) => setEditForm((f) => ({ ...f, totalAmount: e.target.value }))}
          />
          <Textarea
            label="Notes"
            value={editForm.notes}
            onChange={(e) => setEditForm((f) => ({ ...f, notes: e.target.value }))}
          />
          <Input
            label={
              editModalBooking && Math.abs(Number(editForm.totalAmount || 0) - Number(editModalBooking.total_amount || 0)) > 0.001
                ? 'Audit Reason (Required for price change)'
                : 'Audit Reason (if pausing/closing/price change)'
            }
            value={editForm.reason}
            onChange={(e) => setEditForm((f) => ({ ...f, reason: e.target.value }))}
          />
          {editError && (
            <div role="alert" className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs font-medium">
              {editError}
            </div>
          )}
        </div>
      </Dialog>

      {/* Cancel & Settle Booking Modal */}
      <Dialog
        open={Boolean(cancelBookingTarget)}
        onClose={() => setCancelBookingTarget(null)}
        title="Cancel & Settle Booking"
        subtitle={cancelBookingTarget ? `${cancelBookingTarget.customer_name} (${cancelBookingTarget.booking_code || ''})` : ''}
        footer={
          <>
            <Button variant="secondary" onClick={() => setCancelBookingTarget(null)}>Keep Active</Button>
            <Button
              variant="danger"
              loading={cancelBookingMutation.isPending}
              onClick={() => {
                if (!cancelForm.reason.trim()) return toast.error('Cancellation reason is required');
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
        <div className="space-y-3 text-sm">
          {cancelPreviewQuery.isLoading ? (
            <p className="text-xs text-slate-500">Calculating cancellation preview…</p>
          ) : cancelPreviewQuery.data ? (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs space-y-1">
              <p>
                Total: <strong>{formatCurrency(cancelPreviewQuery.data.totalAmount)}</strong> · Paid:{' '}
                <strong>{formatCurrency(cancelPreviewQuery.data.paidAmount)}</strong> · Due:{' '}
                <strong>{formatCurrency(cancelPreviewQuery.data.dueAmount)}</strong>
              </p>
              {cancelPreviewQuery.data.prorataEstimate !== undefined ? (
                <p>Prorata value estimate: <strong>{formatCurrency(cancelPreviewQuery.data.prorataEstimate)}</strong></p>
              ) : null}
            </div>
          ) : null}
          <Input
            label="Reason"
            required
            placeholder="e.g. Customer relocated / vehicle sold"
            value={cancelForm.reason}
            onChange={(e) => setCancelForm((f) => ({ ...f, reason: e.target.value }))}
          />
          <Select
            label="Settlement Mode"
            value={cancelForm.settlementMode}
            options={[
              { value: 'keep', label: 'Keep Existing Ledger Balance' },
              { value: 'waive', label: 'Waive Remaining Due' },
              { value: 'prorata_paid', label: 'Settle Prorata' },
            ]}
            onChange={(e) => setCancelForm((f) => ({ ...f, settlementMode: e.target.value }))}
          />
          {cancelForm.settlementMode === 'prorata_paid' ? (
            <Input
              label="Settled Amount (₹)"
              type="number"
              value={cancelForm.settledAmount}
              onChange={(e) => setCancelForm((f) => ({ ...f, settledAmount: e.target.value }))}
            />
          ) : null}
          <Textarea
            label="Remarks"
            value={cancelForm.remarks}
            onChange={(e) => setCancelForm((f) => ({ ...f, remarks: e.target.value }))}
          />
        </div>
      </Dialog>

      {/* Schedule Visit Modal (Entitlement-Aware) */}
      <Dialog
        open={Boolean(scheduleJobTarget)}
        onClose={() => setScheduleJobTarget(null)}
        title="Schedule Service Visit"
        size="lg"
        subtitle={
          scheduleJobTarget
            ? `${scheduleJobTarget.customer_name} · ${scheduleJobTarget.package_name || scheduleJobTarget.service_name} — Select an eligible entitlement and available slot.`
            : ''
        }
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
              Schedule Visit & Reserve Entitlement
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          {/* Section B: Select Entitled Service */}
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wider text-slate-600 mb-2">
              Purchased Entitlements
            </label>
            {scheduleEntitlementsQuery.isLoading ? (
              <div className="text-xs text-slate-500">Loading purchased entitlements...</div>
            ) : scheduleEntitlements.length === 0 ? (
              <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                No entitlements found for this booking.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                {scheduleEntitlements.map((ent) => {
                  const isSelected = String(scheduleJobForm.consumableId) === String(ent.id);
                  return (
                    <button
                      key={ent.id}
                      type="button"
                      disabled={!ent.eligible}
                      onClick={() =>
                        setScheduleJobForm((f) => ({
                          ...f,
                          consumableId: ent.id,
                          scheduledTime: '',
                          assignedStaffId: '',
                        }))
                      }
                      className={`text-left rounded-xl border p-3 transition-colors ${
                        !ent.eligible
                          ? 'border-slate-200 bg-slate-50 opacity-60 cursor-not-allowed'
                          : isSelected
                          ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600'
                          : 'border-slate-200 bg-white hover:border-slate-300'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-semibold text-xs text-slate-900">{ent.service_name}</span>
                        <StatusBadge
                          label={ent.eligible ? 'Eligible' : ent.eligibility_status}
                          tone={ent.eligible ? 'green' : 'amber'}
                        />
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-slate-600 tabular-nums">
                        <span>Total: {ent.total_qty}</span>
                        <span>Consumed: {ent.consumed_qty}</span>
                        <span>Reserved: {ent.reserved_qty}</span>
                        <span className="font-semibold text-slate-900">Available: {ent.available_qty}</span>
                      </div>
                      <div className="mt-1 text-[11px] text-slate-500">
                        Duration: {ent.duration_minutes ? `${ent.duration_minutes} min` : 'Not Configured'} · Cadence: {ent.frequency || ent.cadence_mode}
                      </div>
                      {!ent.eligible && (
                        <div className="mt-1 text-[11px] text-amber-700">{ent.eligibility_reason}</div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Section C: Date and Slot Selection */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <DatePicker
              label="Scheduled Date (IST)"
              value={scheduleJobForm.scheduledDate}
              clearable={false}
              onChange={(val) => setScheduleJobForm((f) => ({ ...f, scheduledDate: val, scheduledTime: '' }))}
            />
            <Select
              label="Assign Capable Staff (Optional)"
              value={scheduleJobForm.assignedStaffId}
              options={[
                { value: '', label: 'Leave in Unassigned Queue' },
                ...staffList
                  .filter((s) => staffMatchesCategory(s, selectedScheduleEntitlement?.service_category || scheduleTargetCategory))
                  .map((s) => ({ value: s.id, label: `${s.name} (${s.staff_code || ''})` })),
              ]}
              onChange={(e) => setScheduleJobForm((f) => ({ ...f, assignedStaffId: e.target.value }))}
            />
          </div>

          {selectedScheduleEntitlement?.eligible && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1.5">
                Available Slots (Duration: {selectedScheduleEntitlement.duration_minutes} min)
              </label>
              {scheduleSlotsQuery.isLoading ? (
                <div className="text-xs text-slate-500">Checking operating calendar & capacity...</div>
              ) : !scheduleSlotsQuery.data?.isOpen ? (
                <div className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
                  No slots available: {scheduleSlotsQuery.data?.reason || 'Closed / No operating hours configured'}
                </div>
              ) : (
                <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5 max-h-40 overflow-y-auto p-1">
                  {(scheduleSlotsQuery.data?.slots || []).map((slot) => {
                    const active = scheduleJobForm.scheduledTime === slot.time;
                    return (
                      <button
                        key={slot.time}
                        type="button"
                        disabled={!slot.available}
                        onClick={() => setScheduleJobForm((f) => ({ ...f, scheduledTime: slot.time }))}
                        className={`rounded-lg border px-2 py-1.5 text-xs tabular-nums transition-colors ${
                          !slot.available
                            ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                            : active
                            ? 'border-blue-600 bg-blue-600 text-white font-semibold'
                            : 'border-slate-200 bg-white text-slate-800 hover:border-blue-400'
                        }`}
                      >
                        <div>{slot.time}</div>
                        <div className="text-[10px] opacity-80">{slot.remainingCapacity}/{slot.capacity}</div>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          )}

          {/* Section E: Instructions */}
          <Textarea
            label="Instructions"
            value={scheduleJobForm.notes}
            onChange={(e) => setScheduleJobForm((f) => ({ ...f, notes: e.target.value }))}
          />
        </div>
      </Dialog>

      {/* Assign Staff to Unassigned Job Modal */}
      <Dialog
        open={Boolean(assignJobTarget)}
        onClose={() => setAssignJobTarget(null)}
        title="Assign Staff to Service Job"
        subtitle={assignJobTarget ? `${assignJobTarget.customer_name} · ${assignJobTarget.service_name || assignJobTarget.service_category}` : ''}
        footer={
          <>
            <Button variant="secondary" onClick={() => setAssignJobTarget(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={assignJobMutation.isPending}
              onClick={() => {
                if (!assignStaffId) return toast.error('Select a capable staff member');
                assignJobMutation.mutate({ jobId: assignJobTarget.id, staffId: assignStaffId });
              }}
            >
              Confirm Assignment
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
              .filter((s) => staffMatchesCategory(s, normalizeCategory(assignJobTarget?.service_category)))
              .map((s) => ({ value: s.id, label: `${s.name} (${s.staff_code || ''})` })),
          ]}
          onChange={(e) => setAssignStaffId(e.target.value)}
        />
      </Dialog>

      {/* Reschedule Job Modal */}
      <Dialog
        open={Boolean(rescheduleTarget)}
        onClose={() => setRescheduleTarget(null)}
        title="Reschedule Service Job"
        subtitle={rescheduleTarget ? `${rescheduleTarget.customer_name} · ${rescheduleTarget.service_name || rescheduleTarget.service_category}` : ''}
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
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <DatePicker
              label="New IST Date"
              value={rescheduleForm.scheduledDate}
              clearable={false}
              onChange={(val) => setRescheduleForm((f) => ({ ...f, scheduledDate: val }))}
            />
            <TimePicker
              label="Preferred Time (IST)"
              value={rescheduleForm.scheduledTime}
              onChange={(val) => setRescheduleForm((f) => ({ ...f, scheduledTime: val }))}
            />
          </div>
          <Select
            label="Staff"
            value={rescheduleForm.staffId}
            options={[
              { value: '', label: 'Keep current / Unassigned' },
              ...staffList
                .filter((s) => staffMatchesCategory(s, normalizeCategory(rescheduleTarget?.service_category)))
                .map((s) => ({ value: s.id, label: `${s.name} (${s.staff_code || ''})` })),
            ]}
            onChange={(e) => setRescheduleForm((f) => ({ ...f, staffId: e.target.value }))}
          />
          <Input
            label="Reason"
            value={rescheduleForm.reason}
            onChange={(e) => setRescheduleForm((f) => ({ ...f, reason: e.target.value }))}
          />
        </div>
      </Dialog>

      {/* Create Booking Modal */}
      <Dialog
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="New Booking"
        subtitle="Creates a booking and issues package entitlements. Catalogue pricing and initial unpaid status are applied automatically."
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button
              variant="primary"
              loading={createForm.assetType === 'solar' ? solarBookingMutation.isPending : createBookingMutation.isPending}
              onClick={handleSubmitCreateBooking}
            >
              {createForm.assetType === 'solar'
                ? (createForm.solarBookingMode === 'existing_amc' ? 'Schedule AMC Visit' : 'Confirm Solar Purchase')
                : 'Create Booking'}
            </Button>
          </>
        }
      >
        <form onSubmit={handleSubmitCreateBooking} className="space-y-3">
          {createError && (
            <div role="alert" className="p-2.5 rounded-lg bg-red-50 border border-red-200 text-red-800 text-xs font-medium">
              {createError}
            </div>
          )}
          <Input
            label="Search Customer"
            placeholder="Search by customer name, phone number, or vehicle reg…"
            value={customerSearch}
            onChange={(e) => setCustomerSearch(e.target.value)}
          />
          <Select
            label="Customer"
            required
            value={createForm.customerId}
            options={[
              {
                value: '',
                label: customersQuery.isLoading
                  ? 'Loading customers…'
                  : `Select customer… (${filteredCustomerOptions.length} shown)`,
              },
              ...filteredCustomerOptions.map((c) => ({ value: c.id, label: formatCustomerOptionLabel(c) })),
            ]}
            onChange={(e) =>
              setCreateForm((f) => ({
                ...f,
                customerId: e.target.value,
                vehicleId: '',
                solarId: '',
                locationId: '',
              }))
            }
          />

          <div className="grid grid-cols-2 gap-3">
            <Select
              label="Asset Type"
              value={createForm.assetType}
              options={[
                { value: 'vehicle', label: 'Vehicle' },
                { value: 'solar', label: 'Solar Installation' },
              ]}
              onChange={(e) => {
                const nextAsset = e.target.value;
                setSolarQuotePreview(null);
                setSolarQuoteError(null);
                setCreateForm((f) => ({
                  ...f,
                  assetType: nextAsset,
                  vehicleId: '',
                  solarId: '',
                  packageId: '',
                  serviceId: '',
                  solarPlanTarget: '',
                  solarContractId: '',
                  frequency: nextAsset === 'solar' ? 'quarterly' : 'monthly',
                  endDate: '',
                }));
              }}
            />
            {createForm.assetType === 'solar' ? (
              <Select
                label="Solar Booking Mode"
                value={createForm.solarBookingMode}
                options={[
                  { value: 'new_purchase', label: 'New Solar Purchase / AMC' },
                  { value: 'existing_amc', label: 'Visit Against Existing AMC' },
                ]}
                onChange={(e) => {
                  setSolarQuotePreview(null);
                  setSolarQuoteError(null);
                  setCreateForm((f) => ({ ...f, solarBookingMode: e.target.value, solarContractId: '' }));
                }}
              />
            ) : (
              <Select
                label="Catalog Mode"
                value={createForm.mode}
                options={[
                  { value: 'package', label: 'Package (From Catalog)' },
                  { value: 'service', label: 'Single Service' },
                ]}
                onChange={(e) => setCreateForm((f) => ({ ...f, mode: e.target.value, packageId: '', serviceId: '' }))}
              />
            )}
          </div>

          {createForm.customerId && customerAssets ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {createForm.assetType === 'vehicle' ? (
                <Select
                  label="Customer Vehicle"
                  required
                  value={createForm.vehicleId}
                  options={[
                    { value: '', label: 'Select vehicle…' },
                    ...(customerAssets.vehicles || []).map((v) => ({
                      value: v.id,
                      label: `${v.registration_no} (${v.seater_type})`,
                    })),
                  ]}
                  onChange={(e) => {
                    const veh = (customerAssets.vehicles || []).find((v) => String(v.id) === String(e.target.value));
                    setCreateForm((f) => ({
                      ...f,
                      vehicleId: e.target.value,
                      locationId: f.locationId || veh?.location_id || '',
                    }));
                  }}
                />
              ) : (
                <div className="space-y-2">
                  <Select
                    label="Customer Solar System"
                    required
                    value={createForm.solarId}
                    options={[
                      {
                        value: '',
                        label: (customerAssets.solarInstallations || []).length
                          ? 'Select solar installation…'
                          : 'No solar installations — add one below',
                      },
                      ...(customerAssets.solarInstallations || []).map((s) => ({
                        value: s.id,
                        label: `${s.site_label || 'Solar Site'} · ${s.panel_count} panels${s.kw_load ? ` (${s.kw_load} kW)` : ''}`,
                      })),
                    ]}
                    onChange={(e) => {
                      const sol = (customerAssets.solarInstallations || []).find((s) => String(s.id) === String(e.target.value));
                      setSolarQuotePreview(null);
                      setCreateForm((f) => ({
                        ...f,
                        solarId: e.target.value,
                        locationId: f.locationId || sol?.location_id || '',
                      }));
                    }}
                  />
                  {!addingSolarSite ? (
                    <button
                      type="button"
                      className="text-xs font-medium text-sky-700 hover:text-sky-800"
                      onClick={() => setAddingSolarSite(true)}
                    >
                      + Add Solar Installation for Customer
                    </button>
                  ) : (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                      <div className="grid grid-cols-3 gap-2">
                        <Input
                          label="Site Label"
                          placeholder="Rooftop"
                          value={newSolarSiteForm.siteLabel}
                          onChange={(e) => setNewSolarSiteForm((s) => ({ ...s, siteLabel: e.target.value }))}
                        />
                        <Input
                          label="Panel Count *"
                          type="number"
                          min="1"
                          value={newSolarSiteForm.panelCount}
                          onChange={(e) => setNewSolarSiteForm((s) => ({ ...s, panelCount: e.target.value }))}
                        />
                        <Input
                          label="kW Load"
                          type="number"
                          step="0.1"
                          value={newSolarSiteForm.kwLoad}
                          onChange={(e) => setNewSolarSiteForm((s) => ({ ...s, kwLoad: e.target.value }))}
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <Button
                          type="button"
                          size="xs"
                          variant="primary"
                          loading={addSolarSiteMutation.isPending}
                          onClick={() => {
                            const pc = Number(newSolarSiteForm.panelCount);
                            if (!Number.isInteger(pc) || pc <= 0) return toast.error('Panel count must be a positive integer.');
                            addSolarSiteMutation.mutate({
                              customerId: createForm.customerId,
                              locationId: createForm.locationId || customerAssets.addresses?.[0]?.id || undefined,
                              siteLabel: newSolarSiteForm.siteLabel.trim() || 'Solar Rooftop',
                              panelCount: pc,
                              kwLoad: newSolarSiteForm.kwLoad ? Number(newSolarSiteForm.kwLoad) : undefined,
                            });
                          }}
                        >
                          Save Solar Site
                        </Button>
                        <Button type="button" size="xs" variant="ghost" onClick={() => setAddingSolarSite(false)}>
                          Cancel
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <Select
                label="Service Location"
                required
                value={createForm.locationId}
                options={[
                  { value: '', label: 'Select address…' },
                  ...(customerAssets.addresses || []).map((a) => ({
                    value: a.id,
                    label: `${a.label || 'Primary'}${a.addressTypeLabel ? ` (${a.addressTypeLabel})` : ''} — ${a.house_unit_details ? `${a.house_unit_details}${a.locality ? `, ${a.locality}` : ''}` : String(a.address_text || '').slice(0, 44)}`,
                  })),
                ]}
                onChange={(e) => setCreateForm((f) => ({ ...f, locationId: e.target.value }))}
              />
            </div>
          ) : null}

          {(() => {
            const isSolarAsset = createForm.assetType === 'solar';
            if (isSolarAsset) {
              const selectedSolar = (customerAssets?.solarInstallations || []).find(
                (s) => String(s.id) === String(createForm.solarId)
              );
              const activeSolarContracts = (customerSolarContractsQuery.data?.contracts || []).filter(
                (c) => ['active', 'visits_due'].includes(c.status) && Number(c.remaining_visits ?? c.planned_visits ?? 1) > 0
              );
              if (createForm.solarBookingMode === 'existing_amc') {
                return (
                  <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3.5">
                    <Select
                      label="Active Solar AMC Contract"
                      required
                      value={createForm.solarContractId}
                      options={[
                        {
                          value: '',
                          label: activeSolarContracts.length
                            ? 'Select active Solar AMC…'
                            : 'No active Solar AMC contracts with remaining visits',
                        },
                        ...activeSolarContracts.map((c) => ({
                          value: c.id,
                          label: `${c.contract_number} · ${c.panel_count_snapshot || '?'} panels · ${c.planned_visits || 1} visits (ends ${extractIstDate(c.end_date)})`,
                        })),
                      ]}
                      onChange={(e) => setCreateForm((f) => ({ ...f, solarContractId: e.target.value }))}
                    />
                    <p className="text-xs text-emerald-800">
                      Scheduling a visit against an existing AMC creates a visit without creating a duplicate contract or charging the customer again.
                    </p>
                  </div>
                );
              }

              const publishedSolarOptions = [];
              for (const p of packages) {
                if (p.is_active === false || p.status === 'retired') continue;
                const isSolarPkg = Boolean(
                  p.includes_solar ||
                    p.asset_type === 'solar' ||
                    p.category === 'solar' ||
                    /\bsolar\b/i.test(p.name || '') ||
                    (Array.isArray(p.versions) && p.versions.some((v) => v?.pricing_json?.assetType === 'solar'))
                );
                if (!isSolarPkg) continue;
                const pubVer = (p.versions || []).find((v) => v.status === 'published');
                if (pubVer) {
                  const cfg = pubVer.pricing_json?.planConfig || {};
                  publishedSolarOptions.push({
                    value: `package:${pubVer.id}`,
                    label: `${p.name} (v${pubVer.version_number || 1} · ${cfg.validity_days || pubVer.validity_days || 365}d)`,
                    cfg,
                    validityDays: Number(cfg.validity_days || pubVer.validity_days || 365),
                  });
                }
              }
              for (const s of services) {
                if (s.is_active === false || s.category !== 'solar') continue;
                const pubVer = (s.versions || []).find((v) => v.status === 'published');
                if (pubVer) {
                  const cfg = pubVer.config_json || {};
                  publishedSolarOptions.push({
                    value: `service:${pubVer.id}`,
                    label: `${s.name} — One-Time (v${pubVer.version_number || 1})`,
                    cfg,
                    validityDays: Number(cfg.validity_days || 30),
                  });
                }
              }
              const chosenOpt = publishedSolarOptions.find((o) => o.value === createForm.solarPlanTarget) || null;
              const calcEnd = chosenOpt && createForm.startDate
                ? new Date(Date.parse(`${createForm.startDate}T00:00:00Z`) + chosenOpt.validityDays * 86400000)
                    .toISOString()
                    .slice(0, 10)
                : null;

              return (
                <div className="space-y-3 rounded-xl border border-sky-200 bg-sky-50/50 p-3.5">
                  <Select
                    label="Published Solar Plan / Service"
                    required
                    value={createForm.solarPlanTarget}
                    options={[
                      {
                        value: '',
                        label: publishedSolarOptions.length
                          ? 'Select published Solar plan…'
                          : 'No published Solar plans found — publish one in Solar Cleaning → Solar Rate Card',
                      },
                      ...publishedSolarOptions.map((o) => ({ value: o.value, label: o.label })),
                    ]}
                    onChange={(e) => {
                      const val = e.target.value;
                      const opt = publishedSolarOptions.find((o) => o.value === val);
                      setSolarQuotePreview(null);
                      setSolarQuoteError(null);
                      setCreateForm((f) => ({
                        ...f,
                        solarPlanTarget: val,
                        solarVisitsCount: opt?.cfg?.visits_count ? String(opt.cfg.visits_count) : f.solarVisitsCount,
                        solarFrequency: opt?.cfg?.schedule_config?.interval || f.solarFrequency,
                      }));
                    }}
                  />
                  <div className="grid grid-cols-2 gap-3">
                    <Input
                      label="Included Visits"
                      type="number"
                      min="1"
                      value={createForm.solarVisitsCount}
                      onChange={(e) => {
                        setSolarQuotePreview(null);
                        setCreateForm((f) => ({ ...f, solarVisitsCount: e.target.value }));
                      }}
                    />
                    <Select
                      label="Visit Frequency"
                      value={createForm.solarFrequency}
                      options={[
                        { value: 'one_time', label: 'One-Time' },
                        { value: 'monthly', label: 'Monthly' },
                        { value: 'quarterly', label: 'Quarterly' },
                        { value: 'semi_annual', label: 'Half-Yearly' },
                        { value: 'custom', label: 'Custom Dates' },
                      ]}
                      onChange={(e) => setCreateForm((f) => ({ ...f, solarFrequency: e.target.value }))}
                    />
                  </div>
                  {createForm.solarFrequency === 'custom' && (
                    <Input
                      label="Custom Visit Dates (comma-separated YYYY-MM-DD)"
                      placeholder="2027-01-15, 2027-04-15, 2027-07-15"
                      value={createForm.solarCustomDates}
                      onChange={(e) => setCreateForm((f) => ({ ...f, solarCustomDates: e.target.value }))}
                    />
                  )}
                  <div className="flex items-center justify-between gap-2">
                    <div className="text-xs text-slate-600">
                      {selectedSolar ? `Installed Panels: ${selectedSolar.panel_count}` : 'Select a solar installation'}
                      {calcEnd ? ` · Contract Ends: ${formatIstDateDisplay(calcEnd)}` : ''}
                    </div>
                    <Button
                      type="button"
                      size="xs"
                      variant="tonal"
                      disabled={!createForm.solarId || !createForm.solarPlanTarget}
                      onClick={async () => {
                        try {
                          setSolarQuoteError(null);
                          const [targetKind, versionId] = String(createForm.solarPlanTarget).split(':');
                          const res = await restRequest('/api/v1/catalogue/pricing/quote', {
                            method: 'POST',
                            body: {
                              ...(targetKind === 'package' ? { packageVersionId: versionId } : { serviceVersionId: versionId }),
                              customerId: createForm.customerId,
                              solarInstallationId: createForm.solarId,
                              visitCount: Number(createForm.solarVisitsCount || 1),
                            },
                          });
                          setSolarQuotePreview(res.quote || res);
                        } catch (err) {
                          setSolarQuotePreview(null);
                          setSolarQuoteError(err?.message || 'Unable to calculate Solar quote');
                        }
                      }}
                    >
                      Calculate Quote
                    </Button>
                  </div>
                  {solarQuoteError && (
                    <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-800">
                      {solarQuoteError}
                    </div>
                  )}
                  {solarQuotePreview && (
                    <div className="rounded-lg bg-white border border-sky-200 px-3 py-2.5 text-xs space-y-1">
                      <div className="font-semibold text-slate-900 flex justify-between">
                        <span>Quote Total ({solarQuotePreview.visitCount || 1} visits)</span>
                        <span>{formatCurrency(solarQuotePreview.totalAmount)}</span>
                      </div>
                      <div className="text-slate-600">
                        Panels: {solarQuotePreview.panelCount} · Slab: {solarQuotePreview.solarMeta?.tierName || 'Slab'}
                        {solarQuotePreview.solarMeta?.pricingModel === 'discount_from_onetime'
                          ? ` · One-Time ${formatCurrency(solarQuotePreview.solarMeta.oneTimeAmount)} × ${solarQuotePreview.visitCount} = ${formatCurrency(solarQuotePreview.solarMeta.amcBaseAmount)}${solarQuotePreview.solarMeta.amcDiscountPct > 0 ? ` − ${solarQuotePreview.solarMeta.amcDiscountPct}% (${formatCurrency(solarQuotePreview.solarMeta.amcDiscountAmount)})` : ''}`
                          : ''}
                        {solarQuotePreview.minFloorApplied ? ` · Min ${formatCurrency(solarQuotePreview.minBillingAmount)} applied (${solarQuotePreview.solarMeta?.minBillingScope || 'per_visit'})` : ''}
                      </div>
                    </div>
                  )}
                </div>
              );
            }
            const filteredPackages = packages.filter((p) => {
              if (p.is_active === false || p.status === 'retired') return false;
              const items = Array.isArray(p.items) ? p.items : [];
              const versions = Array.isArray(p.versions) ? p.versions : [];
              const hasSolar = Boolean(
                p.includes_solar ||
                  p.asset_type === 'solar' ||
                  p.category === 'solar' ||
                  items.some((it) => it.service_category === 'solar' || it.category === 'solar') ||
                  versions.some((v) => v?.pricing_json?.assetType === 'solar') ||
                  /\bsolar\b/i.test(p.name || '')
              );
              return isSolarAsset ? hasSolar : !hasSolar;
            });
            const filteredServices = services.filter((s) => {
              if (s.is_active === false) return false;
              return isSolarAsset ? s.category === 'solar' : s.category !== 'solar';
            });
            const selectedPkg = createForm.mode === 'package'
              ? filteredPackages.find((p) => String(p.id) === String(createForm.packageId)) || null
              : null;
            const selectedSvc = createForm.mode === 'service'
              ? filteredServices.find((s) => String(s.id) === String(createForm.serviceId)) || null
              : null;
            const isDccSvc = selectedSvc?.category === 'dcc';
            const serviceFreqOptions = isDccSvc
              ? [
                  { value: 'daily', label: 'Daily (DCC)' },
                  { value: 'alternate', label: 'Alternate (DCC)' },
                ]
              : [
                  { value: 'one_time', label: 'One-Time' },
                  { value: 'weekly', label: 'Weekly' },
                  { value: 'biweekly', label: 'Biweekly' },
                  { value: 'monthly', label: 'Monthly' },
                  { value: 'quarterly', label: 'Quarterly (Every 3 Months)' },
                  { value: 'semi_annual', label: 'Semi-Annual (Every 6 Months)' },
                  { value: 'annual', label: 'Annual (Yearly)' },
                ];
            const pkgEndDate = selectedPkg && createForm.startDate
              ? new Date(Date.parse(`${createForm.startDate}T00:00:00Z`) + Number(selectedPkg.validity_days || 30) * 86400000)
                  .toISOString()
                  .slice(0, 10)
              : null;

            return (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {createForm.mode === 'package' ? (
                    <div className="sm:col-span-2">
                      <Select
                        label="Package (Filtered by Asset Type)"
                        required
                        value={createForm.packageId}
                        options={[
                          { value: '', label: filteredPackages.length ? 'Select package…' : `No active ${isSolarAsset ? 'Solar' : 'Vehicle'} packages found` },
                          ...filteredPackages.map((p) => ({
                            value: p.id,
                            label: `${p.name} (${p.validity_days || 30}d)`,
                          })),
                        ]}
                        onChange={(e) => {
                          const nextPkgId = e.target.value;
                          const chosenPkg = filteredPackages.find((p) => String(p.id) === String(nextPkgId));
                          const pkgFreq = chosenPkg?.items?.[0]?.frequency || null;
                          setCreateForm((f) => ({
                            ...f,
                            packageId: nextPkgId,
                            frequency: pkgFreq || f.frequency,
                          }));
                        }}
                      />
                    </div>
                  ) : (
                    <>
                      <Select
                        label="Service (Filtered by Asset Type)"
                        required
                        value={createForm.serviceId}
                        options={[
                          { value: '', label: filteredServices.length ? 'Select service…' : `No active ${isSolarAsset ? 'Solar' : 'Vehicle'} services found` },
                          ...filteredServices.map((s) => ({ value: s.id, label: `${s.name} (${s.category})` })),
                        ]}
                        onChange={(e) => {
                          const nextSvcId = e.target.value;
                          const chosenSvc = filteredServices.find((s) => String(s.id) === String(nextSvcId));
                          const nextFreq = chosenSvc?.category === 'dcc' ? 'daily' : (isSolarAsset ? 'quarterly' : 'one_time');
                          setCreateForm((f) => ({ ...f, serviceId: nextSvcId, frequency: nextFreq }));
                        }}
                      />
                      <Select
                        label="Frequency"
                        value={createForm.frequency}
                        options={serviceFreqOptions}
                        onChange={(e) => setCreateForm((f) => ({ ...f, frequency: e.target.value }))}
                      />
                    </>
                  )}
                </div>

                {selectedPkg && (
                  <div className="rounded-xl border border-sky-200 bg-sky-50/70 px-3.5 py-2.5 text-xs text-sky-900 space-y-1">
                    <div className="font-semibold flex items-center justify-between">
                      <span>Catalog Plan Details: {selectedPkg.name}</span>
                      <span className="text-[11px] font-medium text-sky-700">Validity: {selectedPkg.validity_days || 30} days</span>
                    </div>
                    <div className="text-sky-800">
                      {(selectedPkg.items || []).map((it) => `${it.service_name || 'Service'} (${it.frequency || 'one_time'} × ${it.quantity || 1})`).join(', ') || 'Included services from catalog'}
                    </div>
                    {pkgEndDate && (
                      <div className="text-[11px] text-sky-700">
                        Auto-calculated End Date: <strong>{formatIstDateDisplay(pkgEndDate)}</strong> · Pricing &amp; frequency enforced from Catalog.
                      </div>
                    )}
                  </div>
                )}

                {createRequiresDccStaff ? (
                  <Select
                    label="Assigned DCC Staff (Optional)"
                    value={createForm.assignedDccStaffId}
                    options={dccStaffOptions}
                    hint="Optional. Unassigned DCC vehicles will appear in Route Planning (/admin/routes) for later assignment."
                    onChange={(e) => setCreateForm((f) => ({ ...f, assignedDccStaffId: e.target.value }))}
                  />
                ) : null}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <DatePicker
                    label="Start Date (IST)"
                    value={createForm.startDate}
                    clearable={false}
                    onChange={(val) => setCreateForm((f) => ({ ...f, startDate: val }))}
                  />
                  {createForm.mode === 'service' ? (
                    <DatePicker
                      label="End Date (Optional, IST)"
                      value={createForm.endDate}
                      minDate={createForm.startDate}
                      onChange={(val) => setCreateForm((f) => ({ ...f, endDate: val }))}
                    />
                  ) : (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 flex flex-col justify-center">
                      <span className="text-[11px] font-medium text-slate-500">End Date (From Package Validity)</span>
                      <span className="text-xs font-semibold text-slate-800">
                        {pkgEndDate ? formatIstDateDisplay(pkgEndDate) : 'Select a package'}
                      </span>
                    </div>
                  )}
                </div>
              </>
            );
          })()}

          <Textarea
            label="Notes"
            value={createForm.notes}
            onChange={(e) => setCreateForm((f) => ({ ...f, notes: e.target.value }))}
          />
        </form>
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
        title="Replace Existing Date Override?"
        subtitle={`An active operating-hours override already exists for ${replaceOverrideConfirm?.date || ''}.`}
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
              Replace Override
            </Button>
          </>
        }
      >
        <p className="text-sm text-slate-700">
          Replacing this override will overwrite the custom hours or closure previously saved for this date.
        </p>
      </Dialog>
    </div>
  );
}

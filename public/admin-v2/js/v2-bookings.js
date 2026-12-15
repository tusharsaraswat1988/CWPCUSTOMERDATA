/**
 * =========================================================================
 * CWP ADMIN V2 — ASSIGN BOOKING WORKSTATION MODULE
 * =========================================================================
 * Strictly scoped to window.CWP_ADMIN_V2.bookings.
 * English-only Admin UI, Material Symbols only, zero mocks, zero emojis,
 * zero SSE indicators. Preserves all backend contracts & validation rules.
 */

(function (window) {
  'use strict';

  window.CWP_ADMIN_V2 = window.CWP_ADMIN_V2 || {};

  const state = {
    viewMode: 'queue', // 'queue' | 'customerWise'
    allBookings: [],
    rawCentralBookings: [],
    filteredBookings: [],
    customers: [],
    customerMap: {},
    staffList: [],
    routes: [],
    serviceCatalog: null,
    seeServices: [],
    selectedSeeService: null,
    selectedSolarId: null,
    customerBookings: [],
    customerSolarInstallations: [],
    selectedBookingId: null,
    pendingNavigationBookingId: null,
    pendingNavigationStaffId: null,
    checkedIds: new Set(),
    kpiFilter: null, // null | 'unassigned' | 'assigned' | 'in_progress' | 'completed' | 'exceptions'
    searchQuery: '',
    hideTestData: true,
    filters: {
      status: 'all',
      services: [], // empty = All Services except Daily Car Cleaning (default)
      datePreset: 'action_needed', // 'action_needed' | 'today' | 'tomorrow' | 'upcoming' | 'yesterday' | 'day_before_yesterday' | 'last_6_days' | 'all' | 'custom'
      date: '',
      staffs: [], // empty = All Staff
      route: 'all'
    },
    sort: {
      column: 'scheduledDate',
      direction: 'desc'
    },
    pagination: {
      currentPage: 1,
      pageSize: 25,
      totalRecords: 0
    },
    assignModal: {
      jobIds: [],
      selectedStaffId: ''
    },
    cancelModal: {
      jobId: null,
      booking: null,
      onSaved: null
    },
    editBookingModal: {
      booking: null,
      mode: 'package',
      usedCount: 0,
      locations: [],
      onSaved: null
    },
    solarTiers: [],
    failModal: {
      jobId: null
    },
    isLoading: false,
    isSubmitting: false,
    initialized: false,
    hasLoadedOnce: false
  };

  function escapeHtml(val) {
    if (window.CWP_ADMIN_V2.ui && typeof window.CWP_ADMIN_V2.ui.escapeHtml === 'function') {
      return window.CWP_ADMIN_V2.ui.escapeHtml(val);
    }
    return String(val === null || val === undefined ? '' : val)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function hasAuthToken() {
    const gate = document.getElementById('v2LoginGate');
    if (gate && !gate.hidden && gate.style.display !== 'none') return false;
    const token = (window.CWP_ADMIN_V2.auth && typeof window.CWP_ADMIN_V2.auth.getToken === 'function')
      ? window.CWP_ADMIN_V2.auth.getToken()
      : (sessionStorage.getItem('cwp_admin_token') || localStorage.getItem('cwp_admin_token') || '');
    return Boolean(token && token.trim());
  }

  function showToast(msg, type = 'info') {
    if (window.CWP_ADMIN_V2.toast && typeof window.CWP_ADMIN_V2.toast.show === 'function') {
      window.CWP_ADMIN_V2.toast.show(msg, type, 3200);
    }
  }

  function getTodayIso() {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function shiftDateIso(baseIso, offsetDays) {
    const [y, m, d] = String(baseIso || getTodayIso()).split('-').map(Number);
    const dt = new Date(y, (m || 1) - 1, (d || 1) + offsetDays);
    const yy = dt.getFullYear();
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    const dd = String(dt.getDate()).padStart(2, '0');
    return `${yy}-${mm}-${dd}`;
  }

  function extractBookingDateIso(val) {
    if (!val) return '';
    const raw = String(val).trim();
    if (/^\d{4}-\d{2}-\d{2}T/.test(raw)) {
      const parsed = new Date(raw);
      if (!Number.isNaN(parsed.getTime())) {
        return parsed.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      }
    }
    const str = raw.slice(0, 10);
    return /^\d{4}-\d{2}-\d{2}$/.test(str) ? str : '';
  }

  function isDccBookingRecord(b) {
    if (!b) return false;
    if (b.isDccBooking) return true;
    const catId = String(b.serviceCategoryId || '').toLowerCase().trim();
    const catName = String(b.serviceCategory || '').toLowerCase().trim();
    return catId === 'dcc' || catId === 'daily_car_cleaning' || catName === 'daily car cleaning';
  }

  function matchesServiceFilter(b, selectedServices) {
    if (!Array.isArray(selectedServices) || selectedServices.length === 0) {
      return !isDccBookingRecord(b);
    }
    const isDcc = isDccBookingRecord(b);
    const catId = String(b.serviceCategoryId || '').toLowerCase().trim();
    const catName = String(b.serviceCategory || '').toLowerCase().trim();
    return selectedServices.some(svc => {
      if (svc === 'daily_car_cleaning') return isDcc;
      if (isDcc) return false;
      return catId === svc || catName.includes(svc.replace(/_/g, ' '));
    });
  }

  function matchesDateFilter(scheduledDate, booking = null) {
    const preset = state.filters.datePreset || 'action_needed';
    if (preset === 'all') return true;
    const bDate = extractBookingDateIso(scheduledDate);
    const today = getTodayIso();
    if (preset === 'action_needed') {
      if (booking && isTerminalBooking(booking)) {
        return isExceptionBooking(booking) && (!bDate || bDate >= shiftDateIso(today, -2));
      }
      if (!bDate) return true;
      if (bDate < today) return true; // Overdue non-terminal!
      const in48h = shiftDateIso(today, 2);
      if (bDate <= in48h && booking && isUnassignedBooking(booking)) return true; // Unassigned within 48h!
      return bDate === today;
    }
    if (!bDate) return false;
    if (preset === 'today') return bDate === today;
    if (preset === 'tomorrow') return bDate === shiftDateIso(today, 1);
    if (preset === 'upcoming') {
      const endIso = shiftDateIso(today, 7);
      return bDate >= today && bDate <= endIso;
    }
    if (preset === 'yesterday') return bDate === shiftDateIso(today, -1);
    if (preset === 'day_before_yesterday') return bDate === shiftDateIso(today, -2);
    if (preset === 'last_6_days') {
      const startIso = shiftDateIso(today, -5);
      return bDate >= startIso && bDate <= today;
    }
    if (preset === 'custom') {
      return !state.filters.date || bDate === state.filters.date;
    }
    return true;
  }

  function matchesStaffFilter(b, selectedStaffs) {
    if (!Array.isArray(selectedStaffs) || selectedStaffs.length === 0) return true;
    const bStaff = String(b.staffId || '').toLowerCase();
    const bStaffName = String(b.staffName || '').toLowerCase();
    return selectedStaffs.some(stVal => {
      if (stVal === 'unassigned') return isUnassignedBooking(b);
      const target = String(stVal || '').toLowerCase();
      return bStaff === target || bStaffName === target;
    });
  }

  function hasAssignedStaff(staffId, staffName) {
    return Boolean(staffId && String(staffName || '').trim().toLowerCase() !== 'unassigned');
  }

  function normalizeStatus(rawStatus, staffId, staffName) {
    const s = String(rawStatus || '').toLowerCase().trim();
    if (s === 'verified') return 'verified';
    if (s === 'in_progress') return 'in_progress';
    if (s === 'enrolled') return 'enrolled';
    if (s === 'completed') return 'completed';
    if (s === 'cancelled') return 'cancelled';
    if (s === 'unable_to_complete') return 'unable_to_complete';
    if (s === 'plan_active') return 'plan_active';
    if (s === 'assigned') return 'assigned';
    if (hasAssignedStaff(staffId, staffName)) return 'assigned';
    if (s === 'requested' || s === 'booked' || s === 'pending') return s;
    return 'booked';
  }

  function isUnassignedBooking(b) {
    const st = normalizeStatus(b.status, b.staffId, b.staffName);
    if (st === 'completed' || st === 'verified' || st === 'cancelled' || st === 'unable_to_complete' || st === 'in_progress' || st === 'enrolled' || st === 'plan_active') return false;
    if (b.isCentralBooking && !b.isDccBooking) return false;
    return !hasAssignedStaff(b.staffId, b.staffName);
  }

  function isExceptionBooking(b) {
    const st = normalizeStatus(b.status, b.staffId, b.staffName);
    return st === 'unable_to_complete' || st === 'cancelled';
  }

  function isTerminalBooking(b) {
    const st = normalizeStatus(b.status, b.staffId, b.staffName);
    return st === 'completed' || st === 'verified' || st === 'cancelled' || st === 'unable_to_complete';
  }

  function getStatusMeta(b) {
    const st = normalizeStatus(b.status, b.staffId, b.staffName);
    switch (st) {
      case 'assigned':
        return { label: 'Assigned', cls: 'is-assigned', icon: 'person_check' };
      case 'enrolled':
        return { label: 'Accepted by Staff', cls: 'is-in-progress', icon: 'how_to_reg' };
      case 'in_progress':
        return { label: 'In Progress', cls: 'is-in-progress', icon: 'autorenew' };
      case 'completed':
        return { label: 'Completed (Pending QA)', cls: 'is-completed', icon: 'check_circle' };
      case 'verified':
        return { label: 'Verified', cls: 'is-completed', icon: 'verified' };
      case 'cancelled':
        return { label: 'Cancelled', cls: 'is-exception', icon: 'cancel' };
      case 'unable_to_complete':
        return { label: 'Unable to Complete', cls: 'is-exception', icon: 'error' };
      case 'plan_active':
        return { label: 'Active Plan', cls: 'is-in-progress', icon: 'event_available' };
      case 'requested':
        return { label: 'Requested', cls: 'is-unassigned', icon: 'schedule' };
      case 'booked':
        return { label: 'Booked (Unassigned)', cls: 'is-unassigned', icon: 'pending_actions' };
      default:
        return { label: 'Unassigned', cls: 'is-unassigned', icon: 'pending_actions' };
    }
  }

  function formatDateDisplay(val) {
    if (!val) return '—';
    const raw = String(val);
    if (/^\d{4}-\d{2}-\d{2}T/.test(raw)) {
      const parsed = new Date(raw);
      if (!Number.isNaN(parsed.getTime())) {
        return parsed.toLocaleDateString('en-GB', {
          timeZone: 'Asia/Kolkata',
          day: '2-digit',
          month: '2-digit',
          year: 'numeric'
        });
      }
    }
    const str = raw.slice(0, 10);
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) {
      const [y, m, d] = str.split('-');
      return `${d}/${m}/${y}`;
    }
    return str;
  }

  function formatDateTimeDisplay(val) {
    if (!val) return '—';
    const d = new Date(val);
    if (isNaN(d.getTime())) return String(val);
    return d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
  }

  function isStaffActive(s) {
    return s && s.active !== false && s.isActive !== false && s.is_active !== false && s.active !== 'No' && s.active !== 'Inactive';
  }

  function getStaffCapabilities(s) {
    if (!s || typeof s !== 'object') return [];
    const hasBooleanFields = (
      typeof s.can_dcc === 'boolean' ||
      typeof s.can_car_wash === 'boolean' ||
      typeof s.can_solar === 'boolean' ||
      typeof s.can_detailing === 'boolean'
    );
    if (hasBooleanFields) {
      const caps = [];
      if (s.can_dcc === true) caps.push('daily_car_cleaning', 'dcc');
      if (s.can_car_wash === true) caps.push('car_washing', 'car_wash');
      if (s.can_solar === true) caps.push('solar_cleaning', 'solar');
      if (s.can_detailing === true) caps.push('detailing');
      return caps;
    }
    if (Array.isArray(s.serviceCapabilities)) return s.serviceCapabilities.map(c => String(c).toLowerCase());
    if (Array.isArray(s.service_capabilities)) return s.service_capabilities.map(c => String(c).toLowerCase());
    return [];
  }

  function staffHasCapability(s, categoryIdOrName) {
    if (!isStaffActive(s) || !categoryIdOrName) return false;
    const norm = String(categoryIdOrName || '').toLowerCase().trim().replace(/[\s-]+/g, '_');
    const canonical = norm === 'solar_panel_cleaning' || norm === 'solar' ? 'solar_cleaning'
      : (norm === 'car_wash' ? 'car_washing'
      : (norm === 'dcc' ? 'daily_car_cleaning'
      : (norm === 'car_detailing' || norm === 'interior_detailing' || norm === 'exterior_detailing' ? 'detailing' : norm)));
    const caps = getStaffCapabilities(s);
    if (caps.length === 0) return false;
    return caps.includes(canonical);
  }

  function getStaffActiveWorkloadMap() {
    const counts = {};
    state.allBookings.forEach(b => {
      const st = normalizeStatus(b.status, b.staffId, b.staffName);
      if ((st === 'assigned' || st === 'in_progress') && b.staffId) {
        const key = String(b.staffId).toUpperCase();
        counts[key] = (counts[key] || 0) + 1;
      }
    });
    return counts;
  }

  // -------------------------------------------------------------------------
  // INITIALIZATION & DATA LOADING
  // -------------------------------------------------------------------------
  function init() {
    if (state.initialized) return;
    state.initialized = true;
    state.filters.datePreset = 'action_needed';
    state.filters.date = getTodayIso();

    bindToolbarEvents();
    syncDateFilterUi();
    bindTableEvents();
    bindDetailEvents();
    bindAssignModalEvents();
    bindCreateModalEvents();
    bindEditBookingModalEvents();
    bindCancelFailModalEvents();

    window.addEventListener('cwp-v2:tab-changed', (e) => {
      if (e && e.detail && e.detail.tab === 'serviceAssign') {
        loadData();
      }
    });
    window.addEventListener('cwp-v2:search-select', (e) => {
      const item = e && e.detail;
      if (item && item.group === 'Bookings' && item.id) navigateToBooking(item.id);
    });

    const viewEl = document.getElementById('v2View_serviceAssign');
    if (viewEl && viewEl.classList.contains('is-active')) {
      loadData();
    }
  }

  let activeLoadPromise = null;
  let queuedForceReload = false;

  async function loadData(opts = {}) {
    if (!hasAuthToken()) return;
    if (activeLoadPromise) {
      if (opts && opts.force) queuedForceReload = true;
      while (activeLoadPromise) {
        await activeLoadPromise;
      }
      return;
    }
    const api = window.CWP_ADMIN_V2.api;
    if (!api) return;

    state.isLoading = true;
    const tbody = document.getElementById('v2BkTableBody');
    if (tbody && !state.hasLoadedOnce) {
      tbody.innerHTML = '<tr><td colspan="9" style="text-align:center; padding:28px; color:#64748b;">Loading bookings...</td></tr>';
    }

    activeLoadPromise = (async () => {
    try {
      do {
        queuedForceReload = false;
      const [jobsRes, dccRes, custRes, staffRes, routesRes, catalogRes] = await Promise.allSettled([
        api.request('getSpecialJobs', {}),
        api.request('getAllBookings', {}),
        api.request('getAllCustomers', {}),
        api.request('getStaffList', {}),
        api.request('getAllRoutes', {}),
        api.request('getServices', {})
      ]);

      if (custRes.status === 'fulfilled' && Array.isArray(custRes.value)) {
        state.customers = custRes.value;
        state.customerMap = {};
        state.customers.forEach(c => {
          if (c.id) state.customerMap[c.id] = c;
          if (c.customerId) state.customerMap[c.customerId] = c;
          if (c.customerCode) state.customerMap[c.customerCode] = c;
        });
      }

      if (staffRes.status === 'fulfilled' && staffRes.value) {
        const sv = staffRes.value;
        state.staffList = Array.isArray(sv)
          ? sv
          : (Array.isArray(sv.staff) ? sv.staff : (Array.isArray(sv.staffList) ? sv.staffList : []));
      }

      if (routesRes.status === 'fulfilled') {
        const rVal = routesRes.value;
        state.routes = Array.isArray(rVal) ? rVal : (Array.isArray(rVal && rVal.routes) ? rVal.routes : []);
      }

      if (catalogRes.status === 'fulfilled' && catalogRes.value) {
        state.serviceCatalog = catalogRes.value;
      }

      // Merge service_jobs (car wash, solar, detailing) + DCC bookings
      const rawJobs = (jobsRes.status === 'fulfilled' && jobsRes.value)
        ? (Array.isArray(jobsRes.value.jobs) ? jobsRes.value.jobs : (Array.isArray(jobsRes.value) ? jobsRes.value : []))
        : [];

      const rawDccBookings = (dccRes.status === 'fulfilled' && dccRes.value)
        ? (Array.isArray(dccRes.value.bookings) ? dccRes.value.bookings : [])
        : [];
      state.rawCentralBookings = rawDccBookings;

      const childJobsByBookingId = new Map();
      rawJobs.forEach(j => {
        const bid = j.booking_id || j.bookingId || null;
        if (!bid) return;
        const key = String(bid);
        if (!childJobsByBookingId.has(key)) childJobsByBookingId.set(key, []);
        childJobsByBookingId.get(key).push(j);
      });
      state.childJobsByBookingId = childJobsByBookingId;

      // Adapt central bookings (DCC plans, Solar AMCs, Car Wash/Detailing packages) to the workstation shape
      const adaptedCentral = rawDccBookings.map(b => adaptCentralBooking(b, childJobsByBookingId.get(String(b.id)) || []));

      state.allBookings = [...rawJobs.map(j => enrichBooking(adaptSeeJob(j))), ...adaptedCentral.map(j => enrichBooking(j))];
      state.hasLoadedOnce = true;

      if (jobsRes.status === 'rejected' && dccRes.status === 'rejected') {
        showToast(`Could not load bookings: ${jobsRes.reason?.message || 'request failed'}`, 'error');
      }

      if (state.pendingNavigationBookingId || state.pendingNavigationStaffId) {
        consumePendingNavigation();
      } else {
        populateFilterDropdowns();
        updateKpis();
        applyFiltersAndRender();
      }
      if (state.selectedBookingId) {
        renderDetailPanel();
      }
      } while (queuedForceReload);
    } catch (err) {
      showToast(err.message || 'Failed to load bookings.', 'error');
    } finally {
      state.isLoading = false;
      activeLoadPromise = null;
      queuedForceReload = false;
    }
    })();

    await activeLoadPromise;
  }

  // Adapt a central booking record (from public.bookings) to the workstation shape
  function adaptCentralBooking(b, childJobs = []) {
    const resolvedCat = String(b.resolved_category || b.service_category || '').toLowerCase().trim();
    const isSolar = b.asset_type === 'solar' || resolvedCat === 'solar';
    const isDcc = !isSolar && (
      resolvedCat === 'dcc' ||
      Boolean(b.route_id || b.routeId) ||
      /dcc|daily car cleaning/i.test(b.package_name || b.service_name || '') ||
      (!resolvedCat && (b.frequency === 'daily' || b.frequency === 'alternate'))
    );

    let staffId = isDcc ? (b.assigned_dcc_staff_id || b.assignedDccStaffId || null) : null;
    let staffName = isDcc ? (b.assigned_dcc_staff_name || b.assignedDccStaffName || '') : '';
    const routeId = isDcc ? (b.route_id || b.routeId || null) : null;
    const routeName = isDcc ? (b.route_name || b.routeName || '') : '';
    const rawBookingStatus = String(b.status || '').toLowerCase().trim();
    const totalCount = b.total_count !== null && b.total_count !== undefined ? Number(b.total_count) : 0;
    const remainingCount = b.remaining_count !== null && b.remaining_count !== undefined ? Number(b.remaining_count) : 0;
    const consumedCount = Math.max(0, totalCount - remainingCount);

    let status = isDcc ? (staffId ? 'assigned' : 'unassigned') : 'plan_active';
    if (!isDcc) {
      const openChildren = childJobs.filter(j => !['completed', 'verified', 'cancelled', 'unable_to_complete'].includes(String(j.status || '').toLowerCase()));
      const completedChildren = childJobs.filter(j => ['completed', 'verified'].includes(String(j.status || '').toLowerCase()));
      const latestChild = childJobs[0] || null;
      const latestStaffChild = childJobs.find(j => j.assigned_staff_name || j.assignedStaffName || j.assigned_staff_code || j.staffCode || j.assigned_staff_id) || null;
      const childStaffId = latestStaffChild ? (latestStaffChild.assigned_staff_code || latestStaffChild.staffCode || latestStaffChild.assigned_staff_id || latestStaffChild.staffId || '') : '';
      const childStaffName = latestStaffChild ? (latestStaffChild.assigned_staff_name || latestStaffChild.assignedStaffName || latestStaffChild.staffName || '') : '';

      if (rawBookingStatus === 'cancelled') {
        status = 'cancelled';
      } else if (rawBookingStatus === 'expired') {
        status = 'verified';
        staffId = childStaffId || null;
        staffName = childStaffName || 'Plan Expired';
      } else if (remainingCount <= 0 && openChildren.length > 0) {
        const oc = openChildren[0];
        status = oc.status || 'booked';
        staffId = oc.assigned_staff_code || oc.staffCode || oc.assigned_staff_id || oc.staffId || null;
        staffName = oc.assigned_staff_name || oc.assignedStaffName || oc.staffName || '';
      } else if (remainingCount <= 0 && (completedChildren.length > 0 || consumedCount > 0)) {
        status = (latestChild && String(latestChild.status).toLowerCase() === 'verified') ? 'verified' : 'completed';
        staffId = childStaffId || 'completed';
        staffName = childStaffName || 'All Visits Completed';
      } else {
        status = 'plan_active';
        staffId = childStaffId || null;
        staffName = childStaffName ? `${childStaffName} (Last Visit)` : 'Per-Visit Assignment';
      }
    } else {
      if (rawBookingStatus === 'cancelled') status = 'cancelled';
      else if (rawBookingStatus === 'expired') status = 'completed';
    }

    const vehicle = isSolar ? '' : [b.registration_no, b.car_model].filter(Boolean).join(' · ');

    let serviceCategory = 'Daily Car Cleaning';
    let serviceCategoryId = 'dcc';
    if (isSolar) {
      serviceCategory = 'Solar Panel Cleaning';
      serviceCategoryId = 'solar_cleaning';
    } else if (!isDcc) {
      if (resolvedCat === 'detailing') {
        serviceCategory = 'Detailing';
        serviceCategoryId = 'detailing';
      } else {
        serviceCategory = 'Car Wash';
        serviceCategoryId = 'car_washing';
      }
    }

    return {
      id: b.id,
      jobId: b.id,
      bookingId: b.id,
      isCentralBooking: true,
      isDccBooking: isDcc,
      assetType: b.asset_type || (isSolar ? 'solar' : 'vehicle'),
      _rawCentralBooking: b,
      childJobs,
      routeId,
      routeName,
      routeSequenceOrder: b.route_sequence_order || null,
      customerId: b.customer_id,
      customerName: b.customer_name,
      customerPhone: b.customer_phone,
      vehicle,
      vehicleId: b.vehicle_id || null,
      solarId: b.solar_id || null,
      locationId: b.location_id || null,
      packageId: b.package_id || null,
      serviceId: b.service_id || null,
      serviceType: b.package_name || b.service_name || serviceCategory,
      serviceCategory,
      serviceCategoryId,
      frequency: b.frequency || null,
      scheduledDate: b.start_date,
      address: b.address_text,
      googleMapsUrl: b.google_maps_url,
      staffId: rawBookingStatus === 'cancelled' ? null : staffId,
      staffName: rawBookingStatus === 'cancelled' ? 'Unassigned' : (staffName || (staffId ? staffId : (isDcc ? 'Unassigned' : 'Per-Visit Assignment'))),
      status,
      rawBookingStatus,
      seaterType: b.seater_type || null,
      panelCount: isSolar ? (b.panel_count ?? null) : null,
      startDate: b.start_date,
      endDate: b.end_date,
      totalCount,
      remainingCount,
      consumedCount,
      totalAmount: b.total_amount,
      paymentStatus: b.payment_status,
      notes: b.notes
    };
  }

  async function openRoutePlanForBooking(routeId) {
    if (window.CWP_ADMIN_V2.shell && typeof window.CWP_ADMIN_V2.shell.navigateTo === 'function') {
      window.CWP_ADMIN_V2.shell.navigateTo('sequence');
    }
    if (routeId && window.CWP_ADMIN_V2.sequence) {
      try {
        if (typeof window.CWP_ADMIN_V2.sequence.loadData === 'function') {
          await window.CWP_ADMIN_V2.sequence.loadData(false);
        }
        if (typeof window.CWP_ADMIN_V2.sequence.openRouteDetail === 'function') {
          await window.CWP_ADMIN_V2.sequence.openRouteDetail(routeId);
        }
      } catch (_e) { /* non-blocking navigation fallback */ }
    }
  }

  function enrichBooking(j) {
    const cust = state.customerMap[j.customerId] || state.customerMap[j.customerCode] || null;
    const routeName = j.routeName || (cust && (cust.routeName || cust.route || cust.zone)) || '';
    const areaText = j.area || (cust && (cust.area || cust.sector)) || '';
    return Object.assign({}, j, {
      routeName,
      areaText
    });
  }

  function adaptSeeJob(j) {
    const rawCat = String(j.serviceCategoryId || j.service_category_id || j.service_category || j.serviceCategory || '').toLowerCase().trim().replace(/[\s-]+/g, '_');
    const canonicalCatId = (rawCat === 'car_wash' || rawCat === 'car_washing')
      ? 'car_washing'
      : ((rawCat === 'solar' || rawCat === 'solar_cleaning' || rawCat === 'solar_panel_cleaning')
        ? 'solar_cleaning'
        : ((rawCat === 'detailing' || rawCat.includes('detail')) ? 'detailing' : (rawCat || 'car_washing')));
    const categoryLabels = {
      car_washing: 'Car Wash',
      solar_cleaning: 'Solar Panel Cleaning',
      detailing: 'Detailing'
    };
    const categoryLabel = categoryLabels[canonicalCatId] || j.serviceCategory || 'Service';
    const regNo = j.registrationNo || j.registration_no || null;
    const model = j.brandOrModel || j.car_model || null;
    const staffId = j.staffId || j.assignedStaffId || j.assigned_staff_code || j.assigned_staff_id || j.staff_id || '';
    const rawStaffName = j.staffName || j.assignedStaffName || j.assigned_staff_name || '';
    const staffName = (rawStaffName && String(rawStaffName).toLowerCase() !== 'unassigned') ? rawStaffName : (staffId ? staffId : 'Unassigned');
    return Object.assign({}, j, {
      id: j.id || j.jobId,
      jobId: j.jobId || j.id,
      seeManaged: Boolean(j.seeManaged),
      customerId: j.customerId || j.customer_id || null,
      customerCode: j.customerCode || j.customer_code || null,
      customerName: j.customerName || j.customer_name || null,
      customerPhone: j.customerPhone || j.customer_phone || null,
      vehicle: j.vehicle || [regNo, model].filter(Boolean).join(' · '),
      vehicleId: j.vehicleId || j.vehicle_id || null,
      serviceType: j.serviceType || j.service_type || j.service_name || j.service_name_snapshot || categoryLabel,
      serviceCategory: j.serviceCategory || categoryLabel,
      serviceCategoryId: canonicalCatId,
      packageCode: j.packageCode || j.package_code || null,
      scheduledDate: j.scheduledDate || j.scheduled_date || null,
      scheduledTime: j.scheduledTime || j.scheduled_time || '',
      address: j.address || j.address_text || j.location_label || '',
      googleMapsUrl: j.googleMapsUrl || j.google_maps_url || '',
      parkingDetails: j.parkingDetails || j.parking_details || '',
      staffId,
      staffName,
      assignedAt: j.assignedAt || j.assigned_at || null,
      enrolledAt: j.enrolledAt || j.enrolled_at || null,
      startedAt: j.startedAt || j.started_at || null,
      completedAt: j.completedAt || j.completed_at || null,
      verifiedAt: j.verifiedAt || j.verified_at || null,
      beforePhotos: Array.isArray(j.beforePhotos) ? j.beforePhotos : (Array.isArray(j.before_photos) ? j.before_photos : []),
      afterPhotos: Array.isArray(j.afterPhotos) ? j.afterPhotos : (Array.isArray(j.after_photos) ? j.after_photos : []),
      specialInstructions: j.specialInstructions || j.special_instructions || j.notes || '',
      completionNotes: j.completionNotes || j.completion_notes || '',
      panelCount: j.panelCount ?? j.panel_count ?? null,
      seaterType: j.seaterType || j.seater_type || null
    });
  }

  function syncDateFilterUi() {
    const presetEl = document.getElementById('v2BkFilterDatePreset');
    const dateEl = document.getElementById('v2BkFilterDate');
    const preset = state.filters.datePreset || 'action_needed';
    if (presetEl) presetEl.value = preset;
    if (dateEl) {
      dateEl.hidden = preset !== 'custom';
      if (preset === 'custom') {
        if (!state.filters.date) state.filters.date = getTodayIso();
        dateEl.value = state.filters.date;
      }
    }
  }

  function syncMultiSelectUi(type) {
    const isService = type === 'services';
    const listId = isService ? 'v2BkFilterServiceList' : 'v2BkFilterStaffList';
    const btnId = isService ? 'v2BkFilterService' : 'v2BkFilterStaff';
    const selected = isService ? (state.filters.services || []) : (state.filters.staffs || []);
    const selectedSet = new Set(selected.map(v => String(v)));

    const listEl = document.getElementById(listId);
    const selectedLabels = [];
    if (listEl) {
      listEl.querySelectorAll('input[type="checkbox"]').forEach(cb => {
        const checked = selectedSet.has(String(cb.value));
        cb.checked = checked;
        if (checked) {
          const labelSpan = cb.parentElement ? cb.parentElement.querySelector('span') : null;
          selectedLabels.push(labelSpan ? labelSpan.textContent.trim() : cb.value);
        }
      });
    }

    const btnEl = document.getElementById(btnId);
    if (btnEl) {
      const labelEl = btnEl.querySelector('.cwp-v2-bk-ms-label');
      let text = '';
      if (isService) {
        if (selected.length === 0) text = 'Service: All (Excl. DCC)';
        else if (selected.length === 1) text = `Service: ${selectedLabels[0] || selected[0]}`;
        else text = `Service: ${selected.length} selected`;
      } else {
        if (selected.length === 0) text = 'Staff: All';
        else if (selected.length === 1) text = `Staff: ${selectedLabels[0] || selected[0]}`;
        else text = `Staff: ${selected.length} selected`;
      }
      if (labelEl) labelEl.textContent = text;
      btnEl.title = selectedLabels.length > 0 ? selectedLabels.join(', ') : text;
    }
  }

  function populateFilterDropdowns() {
    const staffListEl = document.getElementById('v2BkFilterStaffList');
    if (staffListEl) {
      const selectedSet = new Set((state.filters.staffs || []).map(v => String(v)));
      let html = `
        <label class="cwp-v2-bk-ms-option">
          <input type="checkbox" value="unassigned" ${selectedSet.has('unassigned') ? 'checked' : ''}>
          <span>Unassigned Only</span>
        </label>
      `;
      state.staffList.forEach(s => {
        const id = String(s.staffCode || s.id || s.name);
        const suffix = isStaffActive(s) ? '' : ' (Inactive)';
        const label = `${s.name || id}${suffix}`;
        html += `
          <label class="cwp-v2-bk-ms-option">
            <input type="checkbox" value="${escapeHtml(id)}" ${selectedSet.has(id) ? 'checked' : ''}>
            <span>${escapeHtml(label)}</span>
          </label>
        `;
      });
      staffListEl.innerHTML = html;
    }
    syncMultiSelectUi('services');
    syncMultiSelectUi('staffs');
    syncDateFilterUi();

    const routeSel = document.getElementById('v2BkFilterRoute');
    if (routeSel) {
      const prev = routeSel.value || 'all';
      const seen = new Set();
      let opts = '<option value="all">Route: All</option>';
      state.routes.forEach(r => {
        const rName = r.routeName || r.name || r.routeCode || '';
        if (rName && !seen.has(rName)) {
          seen.add(rName);
          opts += `<option value="${escapeHtml(rName)}">${escapeHtml(rName)}</option>`;
        }
      });
      state.allBookings.forEach(b => {
        if (b.routeName && !seen.has(b.routeName)) {
          seen.add(b.routeName);
          opts += `<option value="${escapeHtml(b.routeName)}">${escapeHtml(b.routeName)}</option>`;
        }
      });
      routeSel.innerHTML = opts;
      routeSel.value = prev;
    }
  }

  // -------------------------------------------------------------------------
  // KPI SUMMARY & FILTERING
  // -------------------------------------------------------------------------
  function isTestRecord(item) {
    if (!item) return false;
    const hay = [
      item.customerName,
      item.customer_name,
      item.customerId,
      item.customer_id,
      item.serviceType,
      item.service_name,
      item.packageCode
    ].filter(Boolean).join(' ');
    return /^qa\b|\bqa\s+phase|\b(?:ksm|cust|lead|pkg|p|svc)-mx0/i.test(hay);
  }

  function updateKpis() {
    const list = state.allBookings.filter(b =>
      (!state.hideTestData || !isTestRecord(b)) &&
      matchesServiceFilter(b, state.filters.services) &&
      matchesDateFilter(b.scheduledDate, b)
    );
    const total = list.length;
    const unassigned = list.filter(isUnassignedBooking).length;
    const assigned = list.filter(b => {
      const st = normalizeStatus(b.status, b.staffId, b.staffName);
      return st === 'assigned' || st === 'enrolled';
    }).length;
    const inProgress = list.filter(b => normalizeStatus(b.status, b.staffId, b.staffName) === 'in_progress').length;
    const completed = list.filter(b => {
      const st = normalizeStatus(b.status, b.staffId, b.staffName);
      return st === 'completed' || st === 'verified';
    }).length;
    const exceptions = list.filter(isExceptionBooking).length;

    const setVal = (id, val) => {
      const el = document.getElementById(id);
      if (el) el.textContent = String(val);
    };
    setVal('v2BkKpiTotal', total);
    setVal('v2BkKpiUnassigned', unassigned);
    setVal('v2BkKpiAssigned', assigned);
    setVal('v2BkKpiInProgress', inProgress);
    setVal('v2BkKpiCompleted', completed);
    setVal('v2BkKpiExceptions', exceptions);

    document.querySelectorAll('#v2BkKpiStrip .cwp-v2-bk-kpi-card').forEach(card => {
      const kpi = card.getAttribute('data-kpi');
      const active = (state.kpiFilter === null && kpi === 'total') || state.kpiFilter === kpi;
      card.classList.toggle('is-active', active);
    });
  }

  function applyFiltersAndRender() {
    updateKpis();
    const q = state.searchQuery.trim().toLowerCase();
    const { status, services, staffs, route } = state.filters;

    let filtered = state.allBookings.filter(b => {
      if (state.hideTestData && isTestRecord(b)) return false;
      const normSt = normalizeStatus(b.status, b.staffId, b.staffName);

      if (state.kpiFilter === 'unassigned' && !isUnassignedBooking(b)) return false;
      if (state.kpiFilter === 'assigned' && normSt !== 'assigned' && normSt !== 'enrolled') return false;
      if (state.kpiFilter === 'in_progress' && normSt !== 'in_progress') return false;
      if (state.kpiFilter === 'completed' && normSt !== 'completed' && normSt !== 'verified') return false;
      if (state.kpiFilter === 'exceptions' && !isExceptionBooking(b)) return false;

      if (status !== 'all') {
        if (status === 'unassigned') {
          if (!isUnassignedBooking(b)) return false;
        } else if (status === 'assigned') {
          if (normSt !== 'assigned' && normSt !== 'enrolled') return false;
        } else if (status === 'completed') {
          if (normSt !== 'completed' && normSt !== 'verified') return false;
        } else if (normSt !== status) {
          return false;
        }
      }

      if (!matchesServiceFilter(b, services)) return false;
      if (!matchesDateFilter(b.scheduledDate, b)) return false;
      if (!matchesStaffFilter(b, staffs)) return false;

      if (route !== 'all') {
        if (String(b.routeName || '').toLowerCase() !== route.toLowerCase()) return false;
      }

      if (q) {
        const hay = [
          b.customerName,
          b.customerPhone,
          b.customerCode,
          b.vehicle,
          b.serviceCategory,
          b.serviceType,
          b.address,
          b.routeName,
          b.staffName,
          b.packageCode
        ].filter(Boolean).join(' ').toLowerCase();
        if (!hay.includes(q)) return false;
      }

      return true;
    });

    // Sort
    const col = state.sort.column;
    const dir = state.sort.direction === 'asc' ? 1 : -1;
    filtered.sort((a, b) => {
      let va = '';
      let vb = '';
      if (col === 'customer') {
        va = (a.customerName || '').toLowerCase();
        vb = (b.customerName || '').toLowerCase();
      } else if (col === 'service') {
        va = (a.serviceCategory || a.serviceType || '').toLowerCase();
        vb = (b.serviceCategory || b.serviceType || '').toLowerCase();
      } else if (col === 'staff') {
        va = (a.staffName || 'zzz').toLowerCase();
        vb = (b.staffName || 'zzz').toLowerCase();
      } else if (col === 'status') {
        va = normalizeStatus(a.status, a.staffId, a.staffName);
        vb = normalizeStatus(b.status, b.staffId, b.staffName);
      } else {
        va = String(a.scheduledDate || a.createdAt || '');
        vb = String(b.scheduledDate || b.createdAt || '');
      }
      if (va < vb) return -1 * dir;
      if (va > vb) return 1 * dir;
      return 0;
    });

    state.filteredBookings = filtered;
    state.pagination.totalRecords = filtered.length;
    const totalPages = Math.max(1, Math.ceil(filtered.length / state.pagination.pageSize));
    if (state.pagination.currentPage > totalPages) {
      state.pagination.currentPage = totalPages;
    }

    renderTable();
    renderPagination();
    updateBulkBar();
    updateViewModeBadges();
    if (state.viewMode === 'customerWise') {
      renderCustomerWiseBookings();
    }
  }

  function updateViewModeBadges() {
    const qBadge = document.getElementById('v2BkModeQueueBadge');
    const cBadge = document.getElementById('v2BkModeCustomerBadge');
    if (qBadge) qBadge.textContent = String(state.filteredBookings.length);
    if (cBadge) {
      const custIds = new Set();
      (state.rawCentralBookings || []).forEach(b => { if (b.customer_id) custIds.add(String(b.customer_id)); });
      (state.allBookings || []).filter(b => !b.isCentralBooking && !b.bookingId && !b.booking_id && b.customerId).forEach(b => custIds.add(String(b.customerId)));
      cBadge.textContent = String(custIds.size);
    }
  }

  function setViewMode(mode) {
    state.viewMode = mode === 'customerWise' ? 'customerWise' : 'queue';
    const isCustomerWise = state.viewMode === 'customerWise';
    document.querySelectorAll('#v2BkViewModeTabs [data-bk-view-mode]').forEach(btn => {
      const active = btn.getAttribute('data-bk-view-mode') === state.viewMode;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', active ? 'true' : 'false');
    });
    const splitEl = document.getElementById('v2BkSplitView');
    const cwWrap = document.getElementById('v2BkCustomerWiseWrap');
    const kpiEl = document.getElementById('v2BkKpiStrip');
    const bulkEl = document.getElementById('v2BkBulkBar');
    const dateGroup = document.querySelector('.cwp-v2-bk-date-filter-group');
    const staffWrap = document.getElementById('v2BkFilterStaffWrap');
    const routeEl = document.getElementById('v2BkFilterRoute');

    if (splitEl) splitEl.style.display = isCustomerWise ? 'none' : '';
    if (cwWrap) cwWrap.hidden = !isCustomerWise;
    if (kpiEl) kpiEl.style.display = isCustomerWise ? 'none' : '';
    if (bulkEl && isCustomerWise) bulkEl.hidden = true;
    if (dateGroup) dateGroup.style.display = isCustomerWise ? 'none' : '';
    if (staffWrap) staffWrap.style.display = isCustomerWise ? 'none' : '';
    if (routeEl) routeEl.style.display = isCustomerWise ? 'none' : '';

    if (isCustomerWise) {
      renderCustomerWiseBookings();
    } else {
      applyFiltersAndRender();
    }
  }

  function renderCustomerWiseBookings() {
    const wrap = document.getElementById('v2BkCustomerWiseWrap');
    if (!wrap) return;

    const q = state.searchQuery.trim().toLowerCase();
    const selectedServices = state.filters.services || [];
    const statusFilter = state.filters.status || 'all';

    const formatFreq = (freq) => {
      const f = String(freq || '').toLowerCase();
      if (f === 'daily') return 'Daily';
      if (f === 'alternate') return 'Alternate Days';
      if (f === 'weekly') return 'Weekly';
      if (f === 'biweekly') return 'Every 2 Weeks';
      if (f === 'monthly') return 'Monthly';
      if (f === 'one_time' || !f) return 'One-Time';
      return freq;
    };

    const getCatBadge = (catId) => {
      if (catId === 'solar_cleaning') return { label: 'Solar Cleaning', bg: '#fffbeb', color: '#b45309' };
      if (catId === 'dcc') return { label: 'Daily Car Cleaning', bg: '#eff6ff', color: '#1d4ed8' };
      if (catId === 'detailing') return { label: 'Detailing', bg: '#f5f3ff', color: '#6d28d9' };
      return { label: 'Car Wash', bg: '#f0f9ff', color: '#0369a1' };
    };

    const centralAdapted = (state.rawCentralBookings || []).map(b =>
      adaptCentralBooking(b, (state.childJobsByBookingId && state.childJobsByBookingId.get(String(b.id))) || [])
    );
    const standaloneJobs = (state.allBookings || []).filter(b => !b.isCentralBooking && !b.bookingId && !b.booking_id);
    const allEntries = [...centralAdapted, ...standaloneJobs];

    const matchesService = (entry) => {
      const isDcc = entry.serviceCategoryId === 'dcc' || entry.isDccBooking;
      if (!selectedServices.length) return !isDcc;
      return selectedServices.some(svc => {
        if (svc === 'daily_car_cleaning') return isDcc;
        return entry.serviceCategoryId === svc;
      });
    };

    const matchesStatus = (entry) => {
      if (!statusFilter || statusFilter === 'all') return true;
      const rawSt = String(entry.rawBookingStatus || entry.status || '').toLowerCase();
      if (statusFilter === 'assigned' || statusFilter === 'unassigned') {
        return rawSt === 'active' || rawSt === statusFilter;
      }
      if (statusFilter === 'completed') {
        return rawSt === 'completed' || rawSt === 'verified' || rawSt === 'expired';
      }
      return rawSt === statusFilter;
    };

    const filteredEntries = allEntries.filter(entry => {
      if (state.hideTestData && isTestRecord(entry)) return false;
      if (!matchesService(entry)) return false;
      if (!matchesStatus(entry)) return false;
      if (!q) return true;
      const cust = state.customerMap[entry.customerId] || {};
      const hay = [
        entry.customerName,
        entry.customerPhone,
        entry.customerCode,
        cust.customerCode,
        cust.phone,
        entry.vehicle,
        entry.serviceType,
        entry.serviceCategory,
        entry.address,
        entry.notes
      ].filter(Boolean).join(' ').toLowerCase();
      return hay.includes(q);
    });

    // Group by customerId
    const groupsMap = new Map();
    filteredEntries.forEach(entry => {
      const cid = String(entry.customerId || entry.customerName || 'unknown');
      if (!groupsMap.has(cid)) {
        const cust = state.customerMap[cid] || {};
        groupsMap.set(cid, {
          customerId: entry.customerId,
          customerName: entry.customerName || cust.customerName || cust.name || 'Customer',
          customerPhone: entry.customerPhone || cust.phone || cust.customerNumber || '',
          customerCode: entry.customerCode || cust.customerCode || '',
          address: entry.address || cust.address || '',
          entries: []
        });
      }
      groupsMap.get(cid).entries.push(entry);
    });

    // Also surface matching customers with zero bookings yet when searching
    if (q) {
      (state.customers || []).forEach(c => {
        const cid = String(c.id || '');
        if (!cid || groupsMap.has(cid)) return;
        const hay = [c.customerName, c.name, c.phone, c.customerNumber, c.customerCode, c.address, c.vehicle]
          .filter(Boolean).join(' ').toLowerCase();
        if (hay.includes(q)) {
          groupsMap.set(cid, {
            customerId: cid,
            customerName: c.customerName || c.name || 'Customer',
            customerPhone: c.phone || c.customerNumber || '',
            customerCode: c.customerCode || '',
            address: c.address || '',
            entries: []
          });
        }
      });
    }

    const groups = Array.from(groupsMap.values()).sort((a, b) =>
      String(a.customerName || '').localeCompare(String(b.customerName || ''))
    );

    if (groups.length === 0) {
      wrap.innerHTML = `
        <div style="background:#fff; border:1px solid #e2e8f0; border-radius:10px; padding:36px; text-align:center; color:#64748b;">
          <span class="material-symbols-outlined" style="font-size:32px; opacity:0.6; display:block; margin:0 auto 8px;">group_off</span>
          <div style="font-weight:600; color:#334155;">No customer bookings match the current filters</div>
          <div style="font-size:12px; margin-top:4px;">Try clearing the search/service filter or click Create Booking above.</div>
        </div>
      `;
      return;
    }

    wrap.innerHTML = groups.map(g => {
      const activeCount = g.entries.filter(e => String(e.rawBookingStatus || e.status).toLowerCase() === 'active' || (!e.isCentralBooking && !isTerminalBooking(e))).length;
      const rowsHtml = g.entries.length === 0
        ? `<div class="cwp-v2-bk-cw-row"><span style="font-size:12px; color:#64748b;">No bookings recorded for this customer yet. Click <strong>Create Booking</strong> to add one.</span></div>`
        : g.entries.map(entry => {
          const catBadge = getCatBadge(entry.serviceCategoryId);
          const isCentral = Boolean(entry.isCentralBooking);
          const rawSt = isCentral ? String(entry.rawBookingStatus || 'active').toLowerCase() : normalizeStatus(entry.status, entry.staffId, entry.staffName);
          const stMeta = isCentral
            ? (rawSt === 'active'
                ? { label: 'Active Plan', cls: 'is-completed' }
                : rawSt === 'cancelled'
                  ? { label: 'Cancelled', cls: 'is-exception' }
                  : { label: rawSt === 'expired' ? 'Expired' : 'Completed', cls: 'is-completed' })
            : getStatusMeta(entry);
          const statusCls = stMeta.cls;
          const statusLabel = stMeta.label;
          const assetLabel = entry.panelCount ? `${entry.panelCount} Solar Panels` : (entry.vehicle || 'Standard Asset');
          const dateLabel = isCentral
            ? `${formatDateDisplay(entry.startDate)}${entry.endDate ? ` → ${formatDateDisplay(entry.endDate)}` : ''}`
            : (entry.scheduledDate ? `${formatDateDisplay(entry.scheduledDate)}${entry.scheduledTime ? ` · ${entry.scheduledTime}` : ''}` : 'Date Not Set');
          const amtLabel = entry.totalAmount !== undefined && entry.totalAmount !== null
            ? `₹${Number(entry.totalAmount).toLocaleString('en-IN')}`
            : '';
          const payStatus = String(entry.paymentStatus || '').toLowerCase().trim();
          const usageLabel = isCentral && entry.totalCount > 0
            ? `Visits: ${entry.consumedCount}/${entry.totalCount} Used · ${entry.remainingCount} Left`
            : '';
          const freqLabel = isCentral && entry.frequency ? formatFreq(entry.frequency) : '';

          // Operational alert badges (Overdue, No Date Set, Unscheduled Plan, Unpaid)
          const alertBadges = [];
          const todayIso = getTodayIso();
          if (!isCentral && !isTerminalBooking(entry)) {
            const bDateIso = extractBookingDateIso(entry.scheduledDate);
            if (!bDateIso) {
              alertBadges.push('<span class="cwp-v2-bk-cw-alert is-danger">No Date Set</span>');
            } else if (bDateIso < todayIso) {
              const diffDays = Math.max(1, Math.round((new Date(todayIso) - new Date(bDateIso)) / 86400000));
              alertBadges.push(`<span class="cwp-v2-bk-cw-alert is-danger">Overdue ${diffDays}d</span>`);
            }
          }
          if (isCentral && rawSt === 'active') {
            if (!entry.isDccBooking && entry.remainingCount > 0 && (!entry.childJobs || entry.childJobs.length === 0)) {
              alertBadges.push('<span class="cwp-v2-bk-cw-alert is-warn">Needs Scheduling</span>');
            }
            if (payStatus === 'unpaid') {
              alertBadges.push('<span class="cwp-v2-bk-cw-alert is-warn">Unpaid</span>');
            }
          }

          const metaChips = [
            `<span class="cwp-v2-bk-cw-chip is-kind">${isCentral ? 'Plan' : 'Visit'}</span>`,
            `<span class="cwp-v2-bk-cw-chip">${escapeHtml(assetLabel)}</span>`,
            freqLabel ? `<span class="cwp-v2-bk-cw-chip">${escapeHtml(freqLabel)}</span>` : '',
            `<span class="cwp-v2-bk-cw-chip">${escapeHtml(dateLabel)}</span>`,
            amtLabel ? `<span class="cwp-v2-bk-cw-chip">${escapeHtml(amtLabel)}${payStatus && payStatus !== 'unpaid' ? ` · ${escapeHtml(entry.paymentStatus)}` : ''}</span>` : '',
            usageLabel ? `<span class="cwp-v2-bk-cw-chip">${escapeHtml(usageLabel)}</span>` : '',
            (!isCentral && entry.staffName && String(entry.staffName).toLowerCase() !== 'unassigned')
              ? `<span class="cwp-v2-bk-cw-chip">Staff: ${escapeHtml(entry.staffName)}</span>`
              : ''
          ].filter(Boolean).join('');

          let actionHtml = '';
          if (isCentral) {
            actionHtml += `<button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-xs" data-bk-cw-edit="${escapeHtml(entry.id)}"><span class="material-symbols-outlined" style="font-size:14px;">edit</span><span>Edit Booking</span></button>`;
            if (rawSt === 'active' && !entry.isDccBooking && entry.remainingCount > 0) {
              actionHtml += `<button type="button" class="cwp-v2-btn cwp-v2-btn-primary cwp-v2-btn-xs" data-bk-cw-redeem="${escapeHtml(entry.id)}">+ Schedule Visit (${entry.remainingCount})</button>`;
            }
            if (rawSt === 'active') {
              actionHtml += `<button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-xs" style="color:#dc2626;" data-bk-cw-cancel="${escapeHtml(entry.id)}">Cancel</button>`;
            }
          } else {
            actionHtml += `<button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-xs" data-bk-cw-open-job="${escapeHtml(entry.id)}">Manage Visit</button>`;
          }

          const childHtml = (isCentral && Array.isArray(entry.childJobs) && entry.childJobs.length > 0)
            ? `<div style="margin-top:6px; padding-top:6px; border-top:1px dashed #e2e8f0; display:flex; flex-direction:column; gap:4px; width:100%;">
                ${entry.childJobs.slice(0, 3).map(cj => {
                  const cjSt = normalizeStatus(cj.status, cj.assigned_staff_code || cj.assigned_staff_id, cj.assigned_staff_name);
                  const cjMeta = getStatusMeta({ status: cjSt, staffId: cj.assigned_staff_code || cj.assigned_staff_id, staffName: cj.assigned_staff_name });
                  const cjStaff = cj.assigned_staff_name || 'Unassigned';
                  const cjDate = formatDateDisplay(cj.scheduled_date || cj.completed_at || cj.created_at);
                  return `<div style="display:flex; justify-content:space-between; align-items:center; gap:8px; flex-wrap:wrap; font-size:11.5px; background:#f8fafc; border-radius:6px; padding:4px 8px;">
                    <span style="color:#334155;">Visit: <strong>${escapeHtml(cjDate)}</strong> &bull; Staff: <strong>${escapeHtml(cjStaff)}</strong></span>
                    <div style="display:flex; align-items:center; gap:6px;">
                      <span class="cwp-v2-bk-status ${cjMeta.cls}" style="font-size:10px; padding:1px 6px;">${escapeHtml(cjMeta.label)}</span>
                      <button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-xs" data-bk-cw-open-job="${escapeHtml(cj.id)}">View Visit</button>
                    </div>
                  </div>`;
                }).join('')}
              </div>`
            : '';

          const displayServiceTitle = String(entry.serviceType || catBadge.label).replace(/\s+(?:p|pkg|svc)-mx0[a-z0-9-]+$/i, '').trim() || catBadge.label;
          return `
            <div class="cwp-v2-bk-cw-row">
              <div class="cwp-v2-bk-cw-row-main">
                <div class="cwp-v2-bk-cw-row-title" title="${escapeHtml(entry.serviceType || '')}">
                  <span>${escapeHtml(displayServiceTitle)}</span>
                  <span style="font-size:10px; font-weight:600; padding:1px 7px; border-radius:999px; background:${catBadge.bg}; color:${catBadge.color};">${escapeHtml(catBadge.label)}</span>
                  <span class="cwp-v2-bk-status ${statusCls}">${escapeHtml(statusLabel)}</span>
                  ${alertBadges.join('')}
                </div>
                <div class="cwp-v2-bk-cw-meta-pills">${metaChips}</div>
              </div>
              <div class="cwp-v2-bk-cw-row-actions">${actionHtml}</div>
              ${childHtml}
            </div>
          `;
        }).join('');

      return `
        <div class="cwp-v2-bk-cw-card">
          <div class="cwp-v2-bk-cw-head">
            <div class="cwp-v2-bk-cw-cust-info">
              <div class="cwp-v2-bk-cw-cust-name" title="${escapeHtml([g.customerName, g.customerCode || g.customerId].filter(Boolean).join(' · '))}">
                <span>${escapeHtml(String(g.customerName || '').replace(/\s+(?:cust|ksm|lead)-mx0[a-z0-9-]+$/i, '').trim() || g.customerName)}</span>
                <span class="cwp-v2-badge is-info" style="font-size:10.5px;">${g.entries.length} Booking${g.entries.length === 1 ? '' : 's'}${activeCount ? ` (${activeCount} active)` : ''}</span>
              </div>
              <div class="cwp-v2-bk-cw-cust-meta" title="${escapeHtml(g.address || '')}">${escapeHtml([g.customerPhone, String(g.address || '').replace(/\s*#?(?:loc|addr)-mx0[a-z0-9-]+/gi, '').trim()].filter(Boolean).join(' · ') || '—')}</div>
            </div>
            <div class="cwp-v2-bk-cw-head-actions">
              ${g.customerId ? `
                <button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-xs" data-bk-cw-profile="${escapeHtml(g.customerId)}">Open Customer</button>
                <button type="button" class="cwp-v2-btn cwp-v2-btn-primary cwp-v2-btn-xs" data-bk-cw-create="${escapeHtml(g.customerId)}">+ Create Booking</button>
              ` : ''}
            </div>
          </div>
          <div class="cwp-v2-bk-cw-rows">${rowsHtml}</div>
        </div>
      `;
    }).join('');
  }

  function renderTable() {
    const tbody = document.getElementById('v2BkTableBody');
    if (!tbody) return;

    const wrap = tbody.closest('.cwp-v2-bk-table-wrap');
    const prevScroll = wrap ? wrap.scrollTop : 0;

    const { currentPage, pageSize } = state.pagination;
    const startIdx = (currentPage - 1) * pageSize;
    const pageItems = state.filteredBookings.slice(startIdx, startIdx + pageSize);

    if (pageItems.length === 0) {
      const q = state.searchQuery.trim().toLowerCase();
      const hiddenMatches = q
        ? (state.allBookings || []).filter(b => {
            const hay = [b.customerName, b.customerPhone, b.customerCode, b.vehicle, b.serviceCategory, b.serviceType, b.address, b.routeName, b.staffName, b.packageCode]
              .filter(Boolean).join(' ').toLowerCase();
            return hay.includes(q);
          }).length
        : 0;
      const hintActions = hiddenMatches > 0
        ? `<div style="margin-top:10px; display:flex; justify-content:center; gap:8px; flex-wrap:wrap;">
             <button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-xs" id="v2BkEmptyShowAllBtn">Show All Dates (${hiddenMatches} match${hiddenMatches === 1 ? '' : 'es'})</button>
             <button type="button" class="cwp-v2-btn cwp-v2-btn-primary cwp-v2-btn-xs" id="v2BkEmptyCustomerWiseBtn">View Customer-Wise Bookings</button>
           </div>`
        : `<div style="margin-top:8px;"><button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-xs" id="v2BkEmptyCustomerWiseBtn">View Customer-Wise Bookings</button></div>`;
      tbody.innerHTML = `
        <tr>
          <td colspan="9" style="text-align:center; padding:32px; color:#64748b;">
            <span class="material-symbols-outlined" style="font-size:28px; display:block; margin:0 auto 6px; opacity:0.6;">event_busy</span>
            <div style="font-weight:600; color:#334155;">No bookings match the current filters</div>
            <div style="font-size:11.5px; margin-top:2px;">${hiddenMatches > 0 ? `${hiddenMatches} booking(s) for "${escapeHtml(state.searchQuery.trim())}" exist under All Dates or Customer-Wise view.` : 'Try clearing filters or create a booking'}</div>
            ${hintActions}
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = pageItems.map(b => {
      const id = b.id || b.jobId;
      const isSelected = state.selectedBookingId === id;
      const isChecked = state.checkedIds.has(id);
      const stMeta = getStatusMeta(b);
      const unassigned = isUnassignedBooking(b);
      const terminal = isTerminalBooking(b);

      const staffHtml = unassigned
        ? '<span class="cwp-v2-bk-status is-unassigned">Unassigned</span>'
        : `<span class="cwp-v2-bk-cell-primary">${escapeHtml(b.staffName || b.staffId || (b.isCentralBooking && !b.isDccBooking ? 'Per-Visit Assignment' : 'Unassigned'))}</span>`;

      const assetHtml = b.panelCount
        ? `${escapeHtml(b.panelCount)} Solar Panels`
        : (b.assetType === 'solar' || b.serviceCategoryId === 'solar_cleaning'
          ? 'Solar Installation'
          : (b.vehicle ? escapeHtml(b.vehicle) : '—'));

      const addrText = b.address || '—';
      const routeSub = b.routeName ? `Route: ${escapeHtml(b.routeName)}` : '';

      const actionLabel = unassigned ? 'Assign' : (terminal ? 'View' : 'Reassign');
      const isRouteManaged = Boolean(b.isDccBooking && b.routeId);
      const endIso = b.endDate ? extractBookingDateIso(b.endDate) : '';
      const isExpired = Boolean(endIso && endIso < getTodayIso());
      const hasWashCredits = Boolean(!isExpired && b.remainingCount > 0 && ((b.isDccBooking || b.isCentralBooking) ? (b.serviceCategoryId === 'solar_cleaning' || /wash|solar|detail/i.test(b.serviceType || '')) : Boolean(b.bookingId || b.booking_id)));
      const redeemBtn = hasWashCredits
        ? `<button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-sm" style="color:#0284c7; border:1px solid #bae6fd; background:#f0f9ff; margin-right:4px;" data-bk-action="redeem-wash" data-job-id="${escapeHtml(id)}" title="Schedule 1 included visit from this package">+ Visit (${b.remainingCount})</button>`
        : '';
      const editPlanBtn = b.isCentralBooking
        ? `<button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-sm" style="margin-right:4px;" data-bk-action="edit-booking" data-job-id="${escapeHtml(id)}" title="Edit booking plan, visits, pricing or convert AMC to One-Time">Edit</button>`
        : '';
      const normSt = normalizeStatus(b.status, b.staffId, b.staffName);
      const verifyBtn = normSt === 'completed'
        ? `<button type="button" class="cwp-v2-btn cwp-v2-btn-primary cwp-v2-btn-sm" style="margin-right:4px;" data-bk-action="verify" data-job-id="${escapeHtml(id)}">Verify</button>`
        : '';
      const actionBtn = terminal
        ? `${verifyBtn}<button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-sm" data-bk-action="view" data-job-id="${escapeHtml(id)}">View</button>`
        : (isRouteManaged
          ? `${redeemBtn}${editPlanBtn}<button type="button" class="cwp-v2-btn ${unassigned ? 'cwp-v2-btn-primary' : 'cwp-v2-btn-secondary'} cwp-v2-btn-sm" data-bk-action="manage-route" data-route-id="${escapeHtml(b.routeId)}" title="Managed via DCC Route Plan (${escapeHtml(b.routeName || 'Route')})">${unassigned ? 'Assign Route' : 'Route Plan'}</button>`
          : (b.isCentralBooking && !b.isDccBooking
            ? `${redeemBtn}${editPlanBtn}<button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-sm" data-bk-action="view" data-job-id="${escapeHtml(id)}">View</button>`
            : `${redeemBtn}${editPlanBtn}<button type="button" class="cwp-v2-btn ${unassigned ? 'cwp-v2-btn-primary' : 'cwp-v2-btn-secondary'} cwp-v2-btn-sm" data-bk-action="assign" data-job-id="${escapeHtml(id)}">${actionLabel}</button>`));

      const typeBadge = b.isDccBooking
        ? '<span style="display:inline-block; font-size:10px; font-weight:600; padding:1px 6px; border-radius:4px; background:#eff6ff; color:#1d4ed8; margin-right:4px;">DCC Plan</span>'
        : (b.isCentralBooking
          ? '<span style="display:inline-block; font-size:10px; font-weight:600; padding:1px 6px; border-radius:4px; background:#fffbeb; color:#b45309; margin-right:4px;">Plan / AMC</span>'
          : (b.booking_id || b.bookingId
            ? '<span style="display:inline-block; font-size:10px; font-weight:600; padding:1px 6px; border-radius:4px; background:#f0fdf4; color:#15803d; margin-right:4px;">Package Visit</span>'
            : '<span style="display:inline-block; font-size:10px; font-weight:600; padding:1px 6px; border-radius:4px; background:#f8fafc; color:#475569; margin-right:4px;">On-Demand</span>'));
      const washBalanceText = (b.isCentralBooking && (b.totalCount > 0 || /wash|solar|detail/i.test(b.serviceType || '')))
        ? ` • Visits: ${b.consumedCount || 0}/${b.totalCount || 0} Used, ${b.remainingCount || 0} Left`
        : '';

      return `
        <tr data-job-id="${escapeHtml(id)}" class="${isSelected ? 'is-selected-row' : ''} ${isChecked ? 'is-checked-row' : ''}">
          <td style="width:34px; text-align:center;" onclick="event.stopPropagation()">
            <input type="checkbox" class="v2-bk-row-check" data-job-id="${escapeHtml(id)}" ${isChecked ? 'checked' : ''} ${terminal ? 'disabled title="Terminal booking cannot be bulk-assigned"' : ''} aria-label="Select booking for ${escapeHtml(b.customerName || 'customer')}">
          </td>
          <td>
            <div class="cwp-v2-bk-cell-primary">${escapeHtml(b.customerName || 'Customer')}</div>
            <div class="cwp-v2-bk-cell-sub">${escapeHtml(b.customerPhone || '—')}</div>
          </td>
          <td>
            <div class="cwp-v2-bk-cell-primary cwp-v2-bk-cell-truncate" title="${escapeHtml(assetHtml)}">${assetHtml}</div>
          </td>
          <td>
            <div class="cwp-v2-bk-cell-primary">${escapeHtml(b.serviceType || b.serviceCategory || 'Service')}</div>
            <div class="cwp-v2-bk-cell-sub">${typeBadge}${escapeHtml(b.serviceCategory || '')}${escapeHtml(washBalanceText)}</div>
          </td>
          <td style="white-space:nowrap;">
            <div class="cwp-v2-bk-cell-primary">${escapeHtml(formatDateDisplay(b.scheduledDate))}${(() => {
              const iso = extractBookingDateIso(b.scheduledDate);
              return (iso && iso < getTodayIso() && !terminal)
                ? ' <span style="display:inline-block; font-size:9.5px; font-weight:700; padding:1px 5px; border-radius:4px; background:#fef2f2; color:#dc2626; margin-left:3px;">Overdue</span>'
                : '';
            })()}</div>
            <div class="cwp-v2-bk-cell-sub">${escapeHtml(b.scheduledTime || 'Any slot')}</div>
          </td>
          <td>
            <div class="cwp-v2-bk-cell-truncate" title="${escapeHtml(addrText)}">${escapeHtml(addrText)}</div>
            ${routeSub ? `<div class="cwp-v2-bk-cell-sub">${routeSub}</div>` : ''}
          </td>
          <td>${staffHtml}</td>
          <td>
            <span class="cwp-v2-bk-status ${stMeta.cls}">
              <span class="material-symbols-outlined" style="font-size:13px;" aria-hidden="true">${stMeta.icon}</span>
              <span>${escapeHtml(stMeta.label)}</span>
            </span>
          </td>
          <td style="text-align:right; white-space:nowrap;">
            ${actionBtn}
          </td>
        </tr>
      `;
    }).join('');

    const selectAllCb = document.getElementById('v2BkSelectAll');
    if (selectAllCb) {
      const pageIds = pageItems.map(b => b.id || b.jobId);
      selectAllCb.checked = pageIds.length > 0 && pageIds.every(id => state.checkedIds.has(id));
    }

    if (wrap) wrap.scrollTop = prevScroll;
  }

  function renderPagination() {
    const infoEl = document.getElementById('v2BkPageInfo');
    const numsEl = document.getElementById('v2BkPageNumbers');
    const prevBtn = document.getElementById('v2BkPagePrev');
    const nextBtn = document.getElementById('v2BkPageNext');

    const total = state.pagination.totalRecords;
    const { currentPage, pageSize } = state.pagination;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const start = total === 0 ? 0 : (currentPage - 1) * pageSize + 1;
    const end = Math.min(total, currentPage * pageSize);

    if (infoEl) infoEl.textContent = `Showing ${start}–${end} of ${total} bookings`;
    if (prevBtn) prevBtn.disabled = currentPage <= 1;
    if (nextBtn) nextBtn.disabled = currentPage >= totalPages;

    if (numsEl) {
      let btns = '';
      const maxButtons = 5;
      let startPage = Math.max(1, currentPage - 2);
      let endPage = Math.min(totalPages, startPage + maxButtons - 1);
      if (endPage - startPage + 1 < maxButtons) {
        startPage = Math.max(1, endPage - maxButtons + 1);
      }
      for (let p = startPage; p <= endPage; p++) {
        btns += `<button type="button" class="cwp-v2-bk-page-btn ${p === currentPage ? 'is-active' : ''}" data-bk-page="${p}">${p}</button>`;
      }
      numsEl.innerHTML = btns;
    }
  }

  function updateBulkBar() {
    const bar = document.getElementById('v2BkBulkBar');
    const countEl = document.getElementById('v2BkBulkCount');
    const count = state.checkedIds.size;
    if (bar) bar.hidden = count === 0;
    if (countEl) countEl.textContent = `${count} booking${count === 1 ? '' : 's'} selected`;
  }

  // -------------------------------------------------------------------------
  // SEQUENTIAL VISIT / JOB DETAIL MODAL
  // -------------------------------------------------------------------------
  function openDetail(jobId) {
    const b = state.allBookings.find(item => String(item.id || item.jobId) === String(jobId));
    if (!b) {
      showToast('Visit details could not be loaded for this booking.', 'warning');
      return;
    }
    state.selectedBookingId = b.id || b.jobId;
    renderDetailPanel();
    renderTable();
    if (window.CWP_ADMIN_V2.overlay) {
      window.CWP_ADMIN_V2.overlay.open('v2ModalBkDetail');
    }
  }

  function consumePendingNavigation() {
    const requestedId = state.pendingNavigationBookingId;
    const requestedStaffId = state.pendingNavigationStaffId;
    if (!requestedId && !requestedStaffId) return;
    if (state.viewMode !== 'queue') setViewMode('queue');
    const booking = requestedId
      ? state.allBookings.find(item => String(item.id || item.jobId) === requestedId)
      : null;
    state.pendingNavigationBookingId = null;
    state.pendingNavigationStaffId = null;
    const staffExists = !requestedStaffId || state.staffList.some(item => String(item.staffCode || item.id || item.name) === requestedStaffId);
    if (requestedId && !booking) {
      state.selectedBookingId = null;
      showToast('That job is not available in the Assign Booking queue.', 'warning');
    }
    state.kpiFilter = null;
    state.searchQuery = '';
    state.filters = {
      status: 'all',
      services: (booking && isDccBookingRecord(booking)) ? ['daily_car_cleaning'] : [],
      datePreset: 'all',
      date: '',
      staffs: (staffExists && requestedStaffId) ? [requestedStaffId] : [],
      route: 'all'
    };
    if (!staffExists && requestedStaffId) {
      showToast('That staff member is not available in the Assign Booking filter.', 'warning');
    }
    const searchInput = document.getElementById('v2BkSearchInput');
    if (searchInput) searchInput.value = '';
    document.getElementById('v2BkSearchClear')?.classList.remove('is-visible');
    ['v2BkFilterStatus', 'v2BkFilterRoute'].forEach(id => {
      const select = document.getElementById(id);
      if (select) select.value = 'all';
    });
    state.checkedIds.clear();
    state.pagination.currentPage = 1;
    populateFilterDropdowns();
    updateKpis();
    applyFiltersAndRender();
    if (booking) openDetail(String(booking.id || booking.jobId));
  }

  function navigateToBooking(jobId) {
    const requestedId = String(jobId || '').trim();
    if (!requestedId) return;
    state.pendingNavigationBookingId = requestedId;
    state.pendingNavigationStaffId = null;
    state.selectedBookingId = null;
    const shell = window.CWP_ADMIN_V2.shell;
    if (shell && typeof shell.navigateTo === 'function') shell.navigateTo('serviceAssign');
    if (!state.isLoading && document.getElementById('v2View_serviceAssign')?.classList.contains('is-active')) {
      loadData();
    }
  }

  function navigateToStaffBookings(staffId) {
    const requestedId = String(staffId || '').trim();
    if (!requestedId) return;
    state.pendingNavigationStaffId = requestedId;
    state.pendingNavigationBookingId = null;
    state.selectedBookingId = null;
    const shell = window.CWP_ADMIN_V2.shell;
    if (shell && typeof shell.navigateTo === 'function') shell.navigateTo('serviceAssign');
    if (!state.isLoading && document.getElementById('v2View_serviceAssign')?.classList.contains('is-active')) {
      loadData();
    }
  }

  function closeDetail() {
    state.selectedBookingId = null;
    if (window.CWP_ADMIN_V2.overlay) {
      window.CWP_ADMIN_V2.overlay.close('v2ModalBkDetail');
    }
    renderTable();
  }

  function renderDetailPanel() {
    const headerEl = document.getElementById('v2BkDetailHeader');
    const scrollEl = document.getElementById('v2BkDetailScroll');
    const actionsEl = document.getElementById('v2BkDetailActions');
    if (!headerEl || !scrollEl || !actionsEl) return;

    const b = state.allBookings.find(item => String(item.id || item.jobId) === String(state.selectedBookingId));
    if (!b) {
      closeDetail();
      return;
    }

    const stMeta = getStatusMeta(b);
    const normSt = normalizeStatus(b.status, b.staffId, b.staffName);
    const terminal = isTerminalBooking(b);
    const unassigned = isUnassignedBooking(b);
    const linkedCust = state.customerMap[b.customerId] || state.customerMap[b.customerCode] || null;
    const hasPaymentDeniedHistory = /\[PAYMENT DENIED/i.test(String((linkedCust && linkedCust.notes) || '') + '\n' + String(b.notes || b.completionNotes || ''));

    headerEl.innerHTML = `
      <div style="min-width:0;">
        <h2 id="v2BkDetailModalTitle" class="cwp-v2-modal-title" style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
          <span>${escapeHtml(b.customerName || 'Customer')}</span>
          <span class="cwp-v2-bk-status ${stMeta.cls}">${escapeHtml(stMeta.label)}</span>
          ${hasPaymentDeniedHistory ? '<span class="cwp-v2-bk-payment-denied-badge" title="Customer has a prior payment denial record"><span class="material-symbols-outlined" style="font-size:13px;" aria-hidden="true">warning</span>Payment Denied History</span>' : ''}
        </h2>
        <div style="font-size:12px; color:#64748b; margin-top:2px;">
          ${escapeHtml(b.serviceType || b.serviceCategory || 'Service Visit')}${b.customerPhone || b.phone ? ` &bull; ${escapeHtml(b.customerPhone || b.phone)}` : ''}
        </div>
      </div>
      <button type="button" id="v2BkDetailCloseBtn" class="cwp-v2-modal-close-btn" data-overlay-close aria-label="Close visit detail modal">
        <span class="material-symbols-outlined" aria-hidden="true">close</span>
      </button>
    `;

    const closeBtn = document.getElementById('v2BkDetailCloseBtn');
    if (closeBtn) closeBtn.addEventListener('click', closeDetail);

    const mapsHtml = b.googleMapsUrl
      ? `<a href="${escapeHtml(b.googleMapsUrl)}" target="_blank" rel="noopener" style="color:#1e40af; font-weight:600; text-decoration:none;">Open Map</a>`
      : '—';

    scrollEl.innerHTML = `
      <div class="cwp-v2-bk-seq-step">
        <div class="cwp-v2-bk-seq-head">
          <span class="cwp-v2-bk-seq-num">1</span>
          <span>Customer &amp; Asset</span>
        </div>
        <div class="cwp-v2-bk-seq-grid">
          <div class="cwp-v2-bk-seq-kv"><span class="cwp-v2-bk-seq-k">Customer</span><span class="cwp-v2-bk-seq-v">${escapeHtml(b.customerName || '—')}</span></div>
          <div class="cwp-v2-bk-seq-kv"><span class="cwp-v2-bk-seq-k">Phone</span><span class="cwp-v2-bk-seq-v">${escapeHtml(b.customerPhone || '—')}</span></div>
          <div class="cwp-v2-bk-seq-kv"><span class="cwp-v2-bk-seq-k">Asset</span><span class="cwp-v2-bk-seq-v">${escapeHtml(b.panelCount ? `${b.panelCount} Solar Panels` : (b.assetType === 'solar' || b.serviceCategoryId === 'solar_cleaning' ? 'Solar Installation' : (b.vehicle || '—')))}</span></div>
          ${b.seaterType ? `<div class="cwp-v2-bk-seq-kv"><span class="cwp-v2-bk-seq-k">Seater</span><span class="cwp-v2-bk-seq-v">${escapeHtml(b.seaterType === '5_plus_seater' ? '5+ Seater' : '5 Seater')}</span></div>` : ''}
        </div>
      </div>

      <div class="cwp-v2-bk-seq-step">
        <div class="cwp-v2-bk-seq-head">
          <span class="cwp-v2-bk-seq-num">2</span>
          <span>Service, Schedule &amp; Location</span>
        </div>
        <div class="cwp-v2-bk-seq-grid">
          <div class="cwp-v2-bk-seq-kv"><span class="cwp-v2-bk-seq-k">Service</span><span class="cwp-v2-bk-seq-v">${escapeHtml(b.serviceType || '—')}${b.serviceCategory ? ` (${escapeHtml(b.serviceCategory)})` : ''}</span></div>
          <div class="cwp-v2-bk-seq-kv"><span class="cwp-v2-bk-seq-k">Date &amp; Slot</span><span class="cwp-v2-bk-seq-v">${escapeHtml(formatDateDisplay(b.scheduledDate))} &bull; ${escapeHtml(b.scheduledTime || 'Not specified')}</span></div>
          ${b.packageCode ? `<div class="cwp-v2-bk-seq-kv"><span class="cwp-v2-bk-seq-k">Package</span><span class="cwp-v2-bk-seq-v">${escapeHtml(b.packageCode)}</span></div>` : ''}
          <div class="cwp-v2-bk-seq-kv"><span class="cwp-v2-bk-seq-k">Area / Route</span><span class="cwp-v2-bk-seq-v">${escapeHtml(b.routeName || '—')}</span></div>
          <div class="cwp-v2-bk-seq-kv" style="grid-column: 1 / -1;"><span class="cwp-v2-bk-seq-k">Address &amp; Map</span><span class="cwp-v2-bk-seq-v">${escapeHtml(b.address || '—')}${b.parkingDetails ? ` · Parking: ${escapeHtml(b.parkingDetails)}` : ''}${b.googleMapsUrl ? ` · ${mapsHtml}` : ''}</span></div>
        </div>
      </div>

      <div class="cwp-v2-bk-seq-step">
        <div class="cwp-v2-bk-seq-head">
          <span class="cwp-v2-bk-seq-num">3</span>
          <span>Staff Assignment &amp; Timeline</span>
        </div>
        <div class="cwp-v2-bk-seq-grid">
          <div class="cwp-v2-bk-seq-kv"><span class="cwp-v2-bk-seq-k">Assigned Staff</span><span class="cwp-v2-bk-seq-v">${escapeHtml(unassigned ? 'Unassigned' : (b.staffName || b.staffId))}</span></div>
          <div class="cwp-v2-bk-seq-kv"><span class="cwp-v2-bk-seq-k">Assigned At</span><span class="cwp-v2-bk-seq-v">${escapeHtml(formatDateTimeDisplay(b.assignedAt))}</span></div>
          ${b.enrolledAt ? `<div class="cwp-v2-bk-seq-kv"><span class="cwp-v2-bk-seq-k">Accepted At</span><span class="cwp-v2-bk-seq-v">${escapeHtml(formatDateTimeDisplay(b.enrolledAt))}</span></div>` : ''}
          ${b.startedAt ? `<div class="cwp-v2-bk-seq-kv"><span class="cwp-v2-bk-seq-k">Started At</span><span class="cwp-v2-bk-seq-v">${escapeHtml(formatDateTimeDisplay(b.startedAt))}</span></div>` : ''}
          ${b.completedAt ? `<div class="cwp-v2-bk-seq-kv"><span class="cwp-v2-bk-seq-k">Completed At</span><span class="cwp-v2-bk-seq-v">${escapeHtml(formatDateTimeDisplay(b.completedAt))}</span></div>` : ''}
          ${b.verifiedAt ? `<div class="cwp-v2-bk-seq-kv"><span class="cwp-v2-bk-seq-k">Verified At</span><span class="cwp-v2-bk-seq-v">${escapeHtml(formatDateTimeDisplay(b.verifiedAt))}</span></div>` : ''}
          ${b.specialInstructions ? `<div class="cwp-v2-bk-seq-kv" style="grid-column: 1 / -1;"><span class="cwp-v2-bk-seq-k">Instructions</span><span class="cwp-v2-bk-seq-v">${escapeHtml(b.specialInstructions)}</span></div>` : ''}
          ${b.completionNotes ? `<div class="cwp-v2-bk-seq-kv" style="grid-column: 1 / -1;"><span class="cwp-v2-bk-seq-k">Completion Notes</span><span class="cwp-v2-bk-seq-v">${escapeHtml(b.completionNotes)}</span></div>` : ''}
        </div>
      </div>
      ${(() => {
        const bPhotos = Array.isArray(b.beforePhotos) ? b.beforePhotos : [];
        const aPhotos = Array.isArray(b.afterPhotos) ? b.afterPhotos : [];
        if (bPhotos.length + aPhotos.length === 0) return '';
        const renderThumb = (url, label) => {
          const clean = (window.CWP_ADMIN_V2.ui && typeof window.CWP_ADMIN_V2.ui.normalizePhotoUrl === 'function')
            ? window.CWP_ADMIN_V2.ui.normalizePhotoUrl(url)
            : String(url || '').trim();
          return `<a href="${escapeHtml(clean)}" target="_blank" rel="noopener" style="display:inline-flex; flex-direction:column; align-items:center; gap:3px; text-decoration:none; border:1px solid #cbd5e1; border-radius:6px; padding:4px; background:#f8fafc;">
            <img src="${escapeHtml(clean)}" alt="${escapeHtml(label)}" style="width:64px; height:64px; object-fit:cover; border-radius:4px;" />
            <span style="font-size:10px; font-weight:600; color:#334155;">${escapeHtml(label)}</span>
          </a>`;
        };
        return `
          <div class="cwp-v2-bk-seq-step">
            <div class="cwp-v2-bk-seq-head">
              <span class="cwp-v2-bk-seq-num">4</span>
              <span>Photo Proof (${bPhotos.length} Before &bull; ${aPhotos.length} After)</span>
            </div>
            <div style="display:flex; flex-wrap:wrap; gap:8px;">
              ${bPhotos.map((u, i) => renderThumb(u, `Before ${i + 1}`)).join('')}
              ${aPhotos.map((u, i) => renderThumb(u, `After ${i + 1}`)).join('')}
            </div>
          </div>
        `;
      })()}
    `;

    const id = b.id || b.jobId;
    const isRouteManaged = Boolean(b.isDccBooking && b.routeId);
    const parentBookingId = !b.isCentralBooking ? (b.bookingId || b.booking_id || null) : null;
    let btns = '';
    if (b.isCentralBooking) {
      btns += `
        <button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-sm" data-detail-act="edit-booking" data-job-id="${escapeHtml(id)}">
          <span class="material-symbols-outlined" style="font-size:15px;">edit</span>
          <span>Edit Booking</span>
        </button>
      `;
    } else if (parentBookingId) {
      btns += `
        <button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-sm" data-detail-act="edit-parent-booking" data-booking-id="${escapeHtml(parentBookingId)}" data-customer-id="${escapeHtml(b.customerId || '')}">
          <span class="material-symbols-outlined" style="font-size:15px;">edit_note</span>
          <span>Edit Plan / Booking</span>
        </button>
      `;
    }
    if (normSt === 'completed' && !b.isCentralBooking) {
      btns += `
        <button type="button" class="cwp-v2-btn cwp-v2-btn-primary cwp-v2-btn-sm" data-detail-act="verify" data-job-id="${escapeHtml(id)}">
          <span class="material-symbols-outlined" style="font-size:15px;">verified</span>
          <span>Verify &amp; Approve</span>
        </button>
      `;
    } else if (!terminal) {
      if (b.isCentralBooking && !b.isDccBooking) {
        if (b.remainingCount > 0) {
          btns += `
            <button type="button" class="cwp-v2-btn cwp-v2-btn-primary cwp-v2-btn-sm" data-detail-act="redeem-visit" data-job-id="${escapeHtml(id)}">
              <span class="material-symbols-outlined" style="font-size:15px;">add_task</span>
              <span>Schedule Visit (${escapeHtml(String(b.remainingCount))} left)</span>
            </button>
          `;
        }
        btns += `
          <button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-sm" style="color:#dc2626;" data-detail-act="cancel" data-job-id="${escapeHtml(id)}">
            <span>Cancel Booking</span>
          </button>
        `;
      } else {
        if (isRouteManaged) {
          btns += `
            <button type="button" class="cwp-v2-btn cwp-v2-btn-primary cwp-v2-btn-sm" data-detail-act="manage-route" data-route-id="${escapeHtml(b.routeId)}">
              <span class="material-symbols-outlined" style="font-size:15px;">route</span>
              <span>Manage in Route Plan</span>
            </button>
          `;
        } else {
          btns += `
            <button type="button" class="cwp-v2-btn cwp-v2-btn-primary cwp-v2-btn-sm" data-detail-act="assign" data-job-id="${escapeHtml(id)}">
              <span class="material-symbols-outlined" style="font-size:15px;">assignment_ind</span>
              <span>${unassigned ? 'Assign Staff' : 'Reassign'}</span>
            </button>
          `;
          if (!b.seeManaged && !unassigned && normSt === 'assigned') {
            btns += `
              <button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-sm" data-detail-act="unassign" data-job-id="${escapeHtml(id)}">
                <span>Unassign</span>
              </button>
            `;
          }
        }
        if (!b.isCentralBooking) {
          btns += `
            <button type="button" class="cwp-v2-btn cwp-v2-btn-primary cwp-v2-btn-sm" data-detail-act="manual-complete" data-job-id="${escapeHtml(id)}" title="Mark completed manually by Admin">
              <span class="material-symbols-outlined" style="font-size:15px;">task_alt</span>
              <span>Mark Completed</span>
            </button>
          `;
        }
        if (!b.isCentralBooking && (normSt === 'assigned' || normSt === 'in_progress')) {
          btns += `
            <button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-sm" data-detail-act="fail" data-job-id="${escapeHtml(id)}">
              <span>Unable to Complete</span>
            </button>
          `;
        }
        if (normSt !== 'in_progress') {
          if (!b.isCentralBooking) {
            btns += `
              <button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-sm" data-detail-act="reschedule" data-job-id="${escapeHtml(id)}">
                <span class="material-symbols-outlined" style="font-size:15px;">event_repeat</span>
                <span>Reschedule</span>
              </button>
            `;
          }
          btns += `
            <button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-sm" style="color:#dc2626;" data-detail-act="cancel" data-job-id="${escapeHtml(id)}">
              <span>Cancel Booking</span>
            </button>
          `;
        }
      }
    } else if (!b.isCentralBooking && (normSt === 'cancelled' || normSt === 'unable_to_complete')) {
      btns += `
        <button type="button" class="cwp-v2-btn cwp-v2-btn-primary cwp-v2-btn-sm" data-detail-act="reschedule" data-job-id="${escapeHtml(id)}">
          <span class="material-symbols-outlined" style="font-size:15px;">event_repeat</span>
          <span>Re-open &amp; Reschedule</span>
        </button>
      `;
    }
    actionsEl.innerHTML = `
      <button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-sm" data-detail-act="close" data-overlay-close>Close</button>
      <div class="cwp-v2-bk-detail-modal-footer-actions">
        ${btns || '<span style="font-size:12px; color:#64748b;">Terminal state — no further actions</span>'}
      </div>
    `;
  }

  // -------------------------------------------------------------------------
  // ASSIGN / REASSIGN MODAL (INDIVIDUAL & BULK)
  // -------------------------------------------------------------------------
  function openAssignModal(jobIds) {
    const rawIds = Array.isArray(jobIds) ? jobIds : [jobIds];
    let skippedRouteManaged = 0;
    const validIds = rawIds.filter(id => {
      const b = state.allBookings.find(item => (item.id || item.jobId) === id);
      if (!b || isTerminalBooking(b)) return false;
      if (b.isDccBooking && b.routeId) {
        skippedRouteManaged += 1;
        return false;
      }
      return true;
    });

    if (validIds.length === 0) {
      showToast(
        skippedRouteManaged > 0
          ? 'Route-managed DCC plans must be assigned or reassigned in DCC Route Plan.'
          : 'No assignable (non-completed/non-cancelled) bookings selected.',
        'warning'
      );
      return;
    }
    if (skippedRouteManaged > 0) {
      showToast(`Skipped ${skippedRouteManaged} route-managed DCC plan(s); manage them in DCC Route Plan.`, 'info');
    }

    state.assignModal.jobIds = validIds;
    const firstJob = state.allBookings.find(item => (item.id || item.jobId) === validIds[0]);
    state.assignModal.selectedStaffId = validIds.length === 1 && firstJob && firstJob.staffId ? firstJob.staffId : '';

    const titleEl = document.getElementById('v2BkAssignModalTitle');
    const summaryEl = document.getElementById('v2BkAssignSummary');
    const timeInput = document.getElementById('v2BkAssignTime');
    const reasonInput = document.getElementById('v2BkAssignReason');

    if (titleEl) {
      titleEl.textContent = validIds.length > 1
        ? `Bulk Assign ${validIds.length} Bookings`
        : 'Assign Staff to Booking';
    }
    if (summaryEl) {
      if (validIds.length === 1 && firstJob) {
        summaryEl.innerHTML = `<strong>${escapeHtml(firstJob.customerName)}</strong> &bull; ${escapeHtml(firstJob.serviceType || firstJob.serviceCategory)} &bull; ${escapeHtml(formatDateDisplay(firstJob.scheduledDate))}`;
      } else {
        summaryEl.innerHTML = `<strong>${validIds.length} bookings</strong> selected for staff allocation`;
      }
    }
    if (timeInput) timeInput.value = validIds.length === 1 && firstJob ? (firstJob.scheduledTime || '') : '';
    if (reasonInput) reasonInput.value = '';
    const errEl = document.getElementById('v2BkAssignError');
    if (errEl) {
      errEl.textContent = '';
      errEl.hidden = true;
    }

    renderAssignStaffRoster();
    updateAssignWarningBanner();

    if (window.CWP_ADMIN_V2.overlay) {
      window.CWP_ADMIN_V2.overlay.open('v2ModalAssignBooking');
    }
  }

  function renderAssignStaffRoster() {
    const tbody = document.getElementById('v2BkAssignStaffBody');
    if (!tbody) return;

    const workloadMap = getStaffActiveWorkloadMap();
    const targetJobs = state.assignModal.jobIds
      .map(id => state.allBookings.find(b => (b.id || b.jobId) === id))
      .filter(Boolean);

    const searchQ = (document.getElementById('v2BkAssignStaffSearch')?.value || '').trim().toLowerCase();
    const canonicalJobs = targetJobs.some(j => j.seeManaged);
    const currentAssigneeIds = new Set(targetJobs.map(j => String(j.staffId || '').toUpperCase()).filter(Boolean));

    const filteredStaff = state.staffList.filter(s => {
      if (!isStaffActive(s) && !currentAssigneeIds.has(String(s.staffCode || s.id || '').toUpperCase())) return false;
      if (!searchQ) return true;
      return `${s.name || ''} ${s.staffCode || ''} ${s.designationName || ''} ${s.route || ''}`.toLowerCase().includes(searchQ);
    }).sort((a, b) => {
      const aCap = canonicalJobs || targetJobs.every(j => staffHasCapability(a, j.serviceCategoryId || j.serviceCategory));
      const bCap = canonicalJobs || targetJobs.every(j => staffHasCapability(b, j.serviceCategoryId || j.serviceCategory));
      if (aCap !== bCap) return aCap ? -1 : 1;
      return String(a.name || '').localeCompare(String(b.name || ''));
    });

    if (filteredStaff.length === 0) {
      tbody.innerHTML = '<tr><td colspan="5" style="text-align:center; padding:16px; color:#64748b;">No active staff members match search.</td></tr>';
      return;
    }

    tbody.innerHTML = filteredStaff.map(s => {
      const sid = s.id || s.staffCode || s.name;
      const code = String(s.staffCode || s.id || '').toUpperCase();
      const active = isStaffActive(s);
      const workload = workloadMap[code] || workloadMap[String(s.id || '').toUpperCase()] || 0;
      const isSelected = state.assignModal.selectedStaffId === sid || state.assignModal.selectedStaffId === s.staffCode;
      const isCurrentAssignee = targetJobs.length === 1 && currentAssigneeIds.has(code);
      const capableAll = canonicalJobs || targetJobs.every(j => staffHasCapability(s, j.serviceCategoryId || j.serviceCategory));

      const statusBadge = !active
        ? '<span class="cwp-v2-bk-status is-exception">Inactive</span>'
        : (!capableAll
          ? '<span class="cwp-v2-bk-status is-unassigned">No Capability</span>'
          : (isCurrentAssignee
            ? '<span class="cwp-v2-bk-status is-assigned">Current</span>'
            : '<span class="cwp-v2-bk-status is-completed">Available</span>'));

      return `
        <tr data-staff-id="${escapeHtml(sid)}" class="${isSelected ? 'is-selected' : ''} ${(!active || !capableAll) ? 'is-unavailable' : ''}">
          <td style="width:28px; text-align:center;">
            <input type="radio" name="v2BkAssignStaffRadio" value="${escapeHtml(sid)}" ${isSelected ? 'checked' : ''} ${(!active || !capableAll) ? 'disabled' : ''}>
          </td>
          <td>
            <div style="font-weight:600; color:#0f172a;">${escapeHtml(s.name || sid)}</div>
            <div style="font-size:11px; color:#64748b;">${escapeHtml(s.designationName || 'Staff')}</div>
          </td>
          <td>${escapeHtml(s.route || s.assignedRoute || '—')}</td>
          <td style="font-weight:600;">${workload} active</td>
          <td>${statusBadge}</td>
        </tr>
      `;
    }).join('');
  }

  function updateAssignWarningBanner() {
    const banner = document.getElementById('v2BkAssignWarning');
    const textEl = document.getElementById('v2BkAssignWarningText');
    if (!banner || !textEl) return;

    const sid = state.assignModal.selectedStaffId;
    if (!sid) {
      banner.hidden = true;
      return;
    }

    const staff = state.staffList.find(s => s.id === sid || s.staffCode === sid || s.name === sid);
    if (!staff) {
      banner.hidden = true;
      return;
    }

    const warnings = [];
    if (!isStaffActive(staff)) {
      warnings.push(`${staff.name} is currently inactive. Backend validation will reject assignment to inactive staff.`);
    }

    const targetJobs = state.assignModal.jobIds
      .map(id => state.allBookings.find(b => (b.id || b.jobId) === id))
      .filter(Boolean);

    if (targetJobs.some(j => j.seeManaged)) {
      warnings.push('Canonical SEE capability, equipment and schedule eligibility are validated by the server when you assign.');
    }

    const incompatible = targetJobs.filter(j => !j.seeManaged && !staffHasCapability(staff, j.serviceCategoryId || j.serviceCategory));
    if (incompatible.length > 0) {
      warnings.push(`${staff.name} lacks service capability for ${incompatible.length} selected booking(s).`);
    }

    const workloadMap = getStaffActiveWorkloadMap();
    const code = String(staff.staffCode || staff.id || '').toUpperCase();
    const load = workloadMap[code] || workloadMap[String(staff.id || '').toUpperCase()] || 0;
    if (load >= 4) {
      warnings.push(`${staff.name} already has ${load} active bookings assigned.`);
    }

    if (warnings.length > 0) {
      textEl.textContent = warnings.join(' ');
      banner.hidden = false;
    } else {
      banner.hidden = true;
    }
  }

  async function submitAssignModal(e) {
    e.preventDefault();
    if (state.isSubmitting) return;

    const sid = state.assignModal.selectedStaffId;
    const errEl = document.getElementById('v2BkAssignError');
    if (errEl) {
      errEl.textContent = '';
      errEl.hidden = true;
    }
    if (!sid) {
      if (errEl) {
        errEl.textContent = 'Please select a staff member to assign.';
        errEl.hidden = false;
      }
      showToast('Please select a staff member to assign.', 'warning');
      return;
    }

    const api = window.CWP_ADMIN_V2.api;
    const submitBtn = document.getElementById('v2BkAssignSubmitBtn');
    const scheduledTime = (document.getElementById('v2BkAssignTime')?.value || '').trim();
    const reason = (document.getElementById('v2BkAssignReason')?.value || '').trim();

    state.isSubmitting = true;
    try {
      await api.withLoadingButton(submitBtn, async () => {
        let succeeded = 0;
        const errors = [];

        for (const jobId of state.assignModal.jobIds) {
          try {
            const targetJob = state.allBookings.find(b => (b.id || b.jobId) === jobId);
            if (targetJob && targetJob.isDccBooking) {
              await api.request('updateBooking', { id: jobId, assignedDccStaffId: sid });
            } else {
              const payload = { jobId, newStaffId: sid };
              if (scheduledTime) payload.scheduledTime = scheduledTime;
              if (reason) payload.reason = reason;
              await api.request('reassignSpecialJob', payload);
            }
            succeeded += 1;
          } catch (err) {
            console.error('[V2-Bookings] assignment failed:', err);
            errors.push(err.message || `Failed for ${jobId}`);
          }
        }

        if (succeeded > 0) {
          showToast(
            errors.length === 0
              ? `${succeeded} booking${succeeded === 1 ? '' : 's'} assigned successfully.`
              : `${succeeded} assigned, ${errors.length} failed: ${errors[0]}`,
            errors.length === 0 ? 'success' : 'warning'
          );
          if (window.CWP_ADMIN_V2.overlay) {
            window.CWP_ADMIN_V2.overlay.close('v2ModalAssignBooking');
          }
          state.checkedIds.clear();
          await loadData();
          if (state.selectedBookingId) {
            renderDetailPanel();
          }
        } else {
          const msg = errors[0] || 'Assignment failed.';
          if (errEl) {
            errEl.textContent = msg;
            errEl.hidden = false;
          }
          showToast(msg, 'error');
        }
      });
    } finally {
      state.isSubmitting = false;
    }
  }

  async function handleUnassignJob(jobId) {
    if (state.isSubmitting) return;
    const api = window.CWP_ADMIN_V2.api;
    state.isSubmitting = true;
    try {
      const targetJob = state.allBookings.find(b => (b.id || b.jobId) === jobId);
      if (targetJob && targetJob.isDccBooking) {
        await api.request('updateBooking', { id: jobId, assignedDccStaffId: null });
      } else {
        await api.request('reassignSpecialJob', { jobId, unassign: true, reason: 'Unassigned by admin' });
      }
      showToast('Booking unassigned.', 'success');
      await loadData();
    } catch (err) {
      showToast(err.message || 'Failed to unassign booking.', 'error');
    } finally {
      state.isSubmitting = false;
    }
  }

  // -------------------------------------------------------------------------
  // CREATE BOOKING MODAL
  // -------------------------------------------------------------------------
  async function ensureStaffLoaded() {
    if (state.staffList && state.staffList.length) return state.staffList;
    try {
      const res = await window.CWP_ADMIN_V2.api.request('getStaffList', {});
      const list = Array.isArray(res) ? res : (Array.isArray(res?.staff) ? res.staff : (Array.isArray(res?.staffList) ? res.staffList : []));
      if (list.length) state.staffList = list;
    } catch (e) {
      console.warn('Failed to load staff for booking:', e.message);
    }
    return state.staffList || [];
  }

  function populateCreateCustomerSelect(filterText = '', selectedId = '') {
    const custSel = document.getElementById('v2BkCreateCustomer');
    if (!custSel) return;
    const q = String(filterText || '').trim().toLowerCase();
    const list = (state.customers || []).filter(c => {
      if (!q) return true;
      const haystack = `${c.customerName || c.name || ''} ${c.customerNumber || c.phone || ''} ${c.customerCode || ''}`.toLowerCase();
      return haystack.includes(q);
    });
    const prevVal = selectedId || custSel.value || '';
    let displayList = list.slice(0, 250);
    if (prevVal) {
      const hasPrev = displayList.some(c => String(c.id || c.customerId) === String(prevVal));
      if (!hasPrev) {
        const match = (state.customers || []).find(c => String(c.id || c.customerId) === String(prevVal));
        if (match) displayList = [match, ...displayList];
      }
    }
    let opts = list.length
      ? `<option value="">-- Select Customer (${list.length}) --</option>`
      : '<option value="">No matching customers</option>';
    displayList.forEach(c => {
      const cid = c.id || c.customerId;
      const label = `${c.customerName || c.name || 'Customer'} (${c.customerNumber || c.phone || 'No Phone'})`;
      opts += `<option value="${escapeHtml(cid)}">${escapeHtml(label)}</option>`;
    });
    custSel.innerHTML = opts;
    if (prevVal && Array.from(custSel.options).some(o => o.value === String(prevVal))) {
      custSel.value = String(prevVal);
    } else if (q && list.length === 1) {
      custSel.value = String(list[0].id || list[0].customerId);
    }
  }

  function populateCreateStaffSelect(category) {
    const staffSel = document.getElementById('v2BkCreateStaff');
    if (!staffSel) return;
    const prevVal = staffSel.value || '';
    const workloadMap = getStaffActiveWorkloadMap();
    const eligible = (state.staffList || []).filter(s => isStaffActive(s) && staffHasCapability(s, category));
    let opts = '<option value="">Assign Later (Leave Unassigned)</option>';
    eligible.forEach(s => {
      const sid = s.staffCode || s.id;
      const code = String(s.staffCode || s.id || '').toUpperCase();
      const load = workloadMap[code] || workloadMap[String(s.id || '').toUpperCase()] || 0;
      opts += `<option value="${escapeHtml(sid)}">${escapeHtml(s.name || sid)} (${escapeHtml(code)}) — ${load} active</option>`;
    });
    staffSel.innerHTML = opts;
    if (prevVal && Array.from(staffSel.options).some(o => o.value === prevVal)) {
      staffSel.value = prevVal;
    }
  }

  function inferCentralBookingCategory(b) {
    if (!b || typeof b !== 'object') return 'car_wash';
    const resolved = String(b.resolved_category || b.service_category || b.serviceCategory || '').toLowerCase().trim().replace(/[\s-]+/g, '_');
    const nameHay = `${b.package_name || ''} ${b.service_name || ''} ${b.serviceType || ''}`.toLowerCase();
    if (
      b.asset_type === 'solar' ||
      b.assetType === 'solar' ||
      resolved === 'solar' ||
      resolved === 'solar_cleaning' ||
      resolved === 'solar_panel_cleaning' ||
      Boolean(b.solar_id || b.solarId) ||
      /solar|panel/.test(nameHay)
    ) {
      return 'solar';
    }
    if (
      resolved === 'dcc' ||
      resolved === 'daily_car_cleaning' ||
      /dcc|daily car/.test(nameHay) ||
      (!resolved && (b.frequency === 'daily' || b.frequency === 'alternate'))
    ) {
      return 'dcc';
    }
    if (resolved === 'detailing' || /detail|ceramic/.test(nameHay)) {
      return 'detailing';
    }
    return 'car_wash';
  }

  function findCustomerCentralBookingById(bookingId) {
    if (!bookingId) return null;
    const idStr = String(bookingId);
    return (state.customerBookings || []).find(item => String(item.id) === idStr)
      || (state.rawCentralBookings || []).find(item => String(item.id) === idStr)
      || null;
  }

  function renderCreateStep3Summary() {
    const card = document.getElementById('v2BkStep3SummaryCard');
    if (!card) return;
    const custSel = document.getElementById('v2BkCreateCustomer');
    const locSel = document.getElementById('v2BkCreateLocation');
    const catSel = document.getElementById('v2BkCreateCategory');
    const vehSel = document.getElementById('v2BkCreateVehicle');
    const svcSel = document.getElementById('v2BkCreateService');
    const pkgSel = document.getElementById('v2BkCreatePackage');
    const priceInput = document.getElementById('v2BkCreatePrice');

    const custLabel = custSel?.selectedOptions?.[0]?.textContent || '—';
    const locLabel = locSel?.selectedOptions?.[0]?.textContent || '—';
    const entitlementId = pkgSel?.value || '';
    const isRedeemed = Boolean(entitlementId);
    const selectedEnt = isRedeemed ? findCustomerCentralBookingById(entitlementId) : null;
    const effCategory = selectedEnt ? inferCentralBookingCategory(selectedEnt) : (catSel?.value || 'car_wash');
    const isSolar = effCategory === 'solar';
    const panelVal = document.getElementById('v2BkCreatePanelCount')?.value || selectedEnt?.panel_count || state.customerSolarInstallations?.[0]?.panel_count || 10;
    const assetLabel = isSolar
      ? `${panelVal} Solar Panels`
      : (vehSel?.selectedOptions?.[0]?.textContent || (selectedEnt?.registration_no ? `Vehicle ${selectedEnt.registration_no}` : '—'));
    const svcLabel = isRedeemed
      ? (pkgSel?.selectedOptions?.[0]?.textContent || selectedEnt?.package_name || selectedEnt?.service_name || 'Active Package Visit')
      : (svcSel?.selectedOptions?.[0]?.textContent || '—');
    const amountLabel = isRedeemed ? '₹0 (Package Covered)' : `₹${Number(priceInput?.value || 0).toLocaleString('en-IN')}`;

    card.innerHTML = `
      <div><div style="font-size:10.5px; color:#64748b; text-transform:uppercase; font-weight:600;">Customer</div><div style="font-weight:600; color:#0f172a;">${escapeHtml(custLabel)}</div></div>
      <div><div style="font-size:10.5px; color:#64748b; text-transform:uppercase; font-weight:600;">Location</div><div style="font-weight:600; color:#0f172a;">${escapeHtml(locLabel)}</div></div>
      <div><div style="font-size:10.5px; color:#64748b; text-transform:uppercase; font-weight:600;">Asset</div><div style="font-weight:600; color:#0f172a;">${escapeHtml(assetLabel)}</div></div>
      <div><div style="font-size:10.5px; color:#64748b; text-transform:uppercase; font-weight:600;">Service / Plan</div><div style="font-weight:600; color:#0f172a;">${escapeHtml(svcLabel)}</div></div>
      <div><div style="font-size:10.5px; color:#64748b; text-transform:uppercase; font-weight:600;">Payable</div><div style="font-weight:700; color:#1e40af;">${escapeHtml(amountLabel)}</div></div>
    `;
  }

  function validateCreateStep(step) {
    const customerId = document.getElementById('v2BkCreateCustomer')?.value || '';
    const locationId = document.getElementById('v2BkCreateLocation')?.value || '';
    if (step === 1) {
      if (!customerId) {
        showToast('Step 1: Please select a customer first.', 'warning');
        return false;
      }
      if (!locationId) {
        showToast('Step 1: Please select a service location / address.', 'warning');
        return false;
      }
      return true;
    }
    if (step === 2) {
      const pkgSel = document.getElementById('v2BkCreatePackage');
      const entitlementId = pkgSel?.value || '';
      const isRedemption = Boolean(entitlementId);
      const selectedEnt = isRedemption ? findCustomerCentralBookingById(entitlementId) : null;
      const category = selectedEnt ? inferCentralBookingCategory(selectedEnt) : (document.getElementById('v2BkCreateCategory')?.value || 'car_wash');
      if (category === 'solar') {
        const panels = parseInt(document.getElementById('v2BkCreatePanelCount')?.value, 10) || Number(selectedEnt?.panel_count || 0) || Number(state.customerSolarInstallations?.[0]?.panel_count || 0);
        if (panels < 1) {
          showToast('Step 2: Please enter the number of solar panels.', 'warning');
          return false;
        }
        if (isRedemption) return true;
      } else {
        const vehicleId = document.getElementById('v2BkCreateVehicle')?.value || selectedEnt?.vehicle_id || '';
        if (!vehicleId) {
          showToast('Step 2: Please select a customer vehicle.', 'warning');
          return false;
        }
        if (isRedemption) return true;
      }
      const svcId = document.getElementById('v2BkCreateService')?.value || '';
      if (!svcId) {
        showToast('Step 2: Please select a specific service or plan.', 'warning');
        return false;
      }
      return true;
    }
    return true;
  }

  function syncManualCompleteUi() {
    const pkgSel = document.getElementById('v2BkCreatePackage');
    const entitlementId = pkgSel?.value || '';
    const isRedemptionMode = Boolean(entitlementId);
    const selectedEnt = isRedemptionMode ? findCustomerCentralBookingById(entitlementId) : null;
    const cat = selectedEnt ? inferCentralBookingCategory(selectedEnt) : (document.getElementById('v2BkCreateCategory')?.value || 'car_wash');
    const isDcc = !isRedemptionMode && cat === 'dcc';
    const isSolar = cat === 'solar';
    const wrap = document.getElementById('v2BkCreateManualCompleteWrap');
    const chk = document.getElementById('v2BkCreateMarkCompleted');
    const fields = document.getElementById('v2BkCreateManualCompleteFields');
    const staffLabel = document.getElementById('v2BkCreateStaffLabel');
    const notesLabel = document.getElementById('v2BkCreateNotesLabel');
    const submitBtn = document.getElementById('v2BkCreateSubmitBtn');

    if (wrap) wrap.style.display = isDcc ? 'none' : 'flex';
    if (isDcc && chk) chk.checked = false;

    const checked = Boolean(chk && chk.checked && !isDcc);
    if (fields) fields.style.display = checked ? 'block' : 'none';
    if (staffLabel) {
      staffLabel.innerHTML = checked
        ? 'Staff Who Completed <span class="cwp-v2-req-star">*</span>'
        : (isSolar ? 'Assign Solar Technician (Optional)' : 'Assign Staff (Optional)');
    }
    if (notesLabel) {
      notesLabel.textContent = checked ? 'Completion Notes / Remarks (Optional)' : (isSolar ? 'Roof Access / Site Notes (Optional)' : 'Special Instructions (Optional)');
    }
    if (submitBtn) {
      if (checked) {
        submitBtn.textContent = 'Log Completed Entry';
      } else if (isRedemptionMode) {
        submitBtn.textContent = isSolar ? 'Schedule Solar Visit' : 'Schedule Package Visit';
      } else {
        submitBtn.textContent = 'Create Booking';
      }
    }
  }

  function readFileAsBase64(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('Failed to read selected photo file.'));
      reader.readAsDataURL(file);
    });
  }

  function setCreateWizardStep(step) {
    const target = Math.max(1, Math.min(3, Number(step) || 1));
    state.createStep = target;
    document.querySelectorAll('#v2ModalCreateBooking .cwp-v2-bk-step-pane').forEach(pane => {
      const s = Number(pane.getAttribute('data-bk-step'));
      pane.classList.toggle('is-active', s === target);
    });
    document.querySelectorAll('#v2BkCreateStepper .cwp-v2-bk-step-pill').forEach(pill => {
      const s = Number(pill.getAttribute('data-bk-step-target'));
      pill.classList.toggle('is-active', s === target);
      pill.classList.toggle('is-done', s < target);
    });
    const backBtn = document.getElementById('v2BkCreateBackBtn');
    const nextBtn = document.getElementById('v2BkCreateNextBtn');
    const submitBtn = document.getElementById('v2BkCreateSubmitBtn');
    if (backBtn) backBtn.style.display = target > 1 ? '' : 'none';
    if (nextBtn) nextBtn.style.display = target < 3 ? '' : 'none';
    if (submitBtn) submitBtn.style.display = target === 3 ? '' : 'none';
    if (target === 3) {
      renderCreateStep3Summary();
      syncManualCompleteUi();
    }
    const modalBody = document.querySelector('#v2ModalCreateBooking .cwp-v2-modal-body');
    if (modalBody) modalBody.scrollTop = 0;
  }

  async function openCreateModal(preselectedCustomerId = '') {
    state.selectedSeeService = null;
    state.selectedSeePackage = null;
    state.selectedSolarId = null;
    state.customerBookings = [];
    state.customerSolarInstallations = [];
    const form = document.getElementById('v2BkCreateForm');
    if (form) form.reset();
    const createTitleEl = document.getElementById('v2BkCreateModalTitle');
    const createSubEl = document.getElementById('v2BkCreateModalSubtitle');
    if (createTitleEl) createTitleEl.textContent = 'New Service Booking';
    if (createSubEl) createSubEl.textContent = 'Schedule on-demand Car Wash, Detailing, or Solar Cleaning';

    const searchInp = document.getElementById('v2BkCreateCustomerSearch');
    if (searchInp) searchInp.value = '';

    // Ensure customers are loaded
    if (!state.customers || !state.customers.length) {
      try {
        const custRes = await window.CWP_ADMIN_V2.api.request('getAllCustomers', {});
        state.customers = Array.isArray(custRes) ? custRes : (custRes.records || []);
      } catch (e) {
        console.warn('Failed to load customers for modal:', e.message);
      }
    }

    populateCreateCustomerSelect('', preselectedCustomerId);

    const catSel = document.getElementById('v2BkCreateCategory');
    if (catSel) catSel.value = 'car_wash';

    const dateInput = document.getElementById('v2BkCreateDate');
    if (dateInput) dateInput.value = getTodayIso();

    const timeSel = document.getElementById('v2BkCreateTime');
    if (timeSel) timeSel.value = '09:00 AM - 11:00 AM';

    const pkgSel = document.getElementById('v2BkCreatePackage');
    if (pkgSel) pkgSel.innerHTML = '<option value="">One-time Booking (Pay per service)</option>';

    const vehicleSel = document.getElementById('v2BkCreateVehicle');
    const locationSel = document.getElementById('v2BkCreateLocation');
    if (vehicleSel) { vehicleSel.innerHTML = '<option value="">Select customer first</option>'; vehicleSel.disabled = true; }
    if (locationSel) { locationSel.innerHTML = '<option value="">Select customer first</option>'; locationSel.disabled = true; }

    const paymentStatusSel = document.getElementById('v2BkCreatePaymentStatus');
    if (paymentStatusSel) paymentStatusSel.value = 'unpaid';

    const priceInput = document.getElementById('v2BkCreatePrice');
    if (priceInput) priceInput.value = '';

    const manualChk = document.getElementById('v2BkCreateMarkCompleted');
    if (manualChk) manualChk.checked = false;
    const manualPhoto = document.getElementById('v2BkCreateAfterPhoto');
    if (manualPhoto) manualPhoto.value = '';
    syncManualCompleteUi();

    await Promise.all([
      loadSeeServicesForBooking(true),
      ensureStaffLoaded()
    ]);
    onBookingCategoryChanged();

    if (preselectedCustomerId) {
      await loadBookingCustomerContext();
    }

    setCreateWizardStep(1);

    if (window.CWP_ADMIN_V2.overlay) {
      window.CWP_ADMIN_V2.overlay.open('v2ModalCreateBooking');
    }
  }

  async function openCreateAndRedeem(customerId, bookingId) {
    const shell = window.CWP_ADMIN_V2.shell;
    if (shell && typeof shell.navigateTo === 'function') {
      shell.navigateTo('serviceAssign');
    }
    await openCreateModal(customerId || '');
    if (bookingId) {
      const createTitleEl = document.getElementById('v2BkCreateModalTitle');
      const createSubEl = document.getElementById('v2BkCreateModalSubtitle');
      if (createTitleEl) createTitleEl.textContent = 'Schedule Package Visit';
      if (createSubEl) createSubEl.textContent = 'Redeem an included visit from the active package';
      applyPackageEntitlement(bookingId);
      setCreateWizardStep(3);
    }
  }

  async function openCreateForCustomer(customerId) {
    const shell = window.CWP_ADMIN_V2.shell;
    if (shell && typeof shell.navigateTo === 'function') {
      shell.navigateTo('serviceAssign');
    }
    await openCreateModal(customerId || '');
  }

  async function loadSeeServicesForBooking(force = false) {
    if (!force && state.seeServices && state.seeServices.length && state.seePackages && state.seePackages.length) return;
    const select = document.getElementById('v2BkCreateService');
    if (select && (!state.seeServices || !state.seeServices.length)) select.innerHTML = '<option value="">Loading services & packages…</option>';
    try {
      const [svcRes, pkgRes] = await Promise.all([
        window.CWP_ADMIN_V2.api.request('getServices', {}),
        window.CWP_ADMIN_V2.api.request('getPackages', {})
      ]);
      const list = Array.isArray(svcRes) ? svcRes : (svcRes.services || []);
      state.seeServices = list.filter(service => service.is_active !== false);
      const pkgList = Array.isArray(pkgRes) ? pkgRes : (pkgRes.packages || pkgRes.catalog || []);
      state.seePackages = pkgList.filter(p => p.is_active !== false && !/pkg-mx0|p-mx0|TEST/i.test(p.name || ''));
    } catch (error) {
      if (select) select.innerHTML = '<option value="">Service catalogue unavailable</option>';
      showToast(`Could not load services: ${error.message}`, 'error');
    }
  }

  function getSelectedVehicleSeater() {
    const vehicleSel = document.getElementById('v2BkCreateVehicle');
    const selectedOpt = vehicleSel?.selectedOptions?.[0];
    return selectedOpt?.getAttribute('data-seater') || '5_seater';
  }

  function formatSingleOptionPrice(item, category) {
    if (!item) return '';
    if (category === 'solar') {
      return ' (Panel-Tier Planned)';
    }
    const seater = getSelectedVehicleSeater();
    const is5Plus = seater === '5_plus_seater' || seater === '7_seater';
    const rawPrice = is5Plus
      ? (item.price_5_plus_seater ?? item.price_5_seater ?? item.price)
      : (item.price_5_seater ?? item.price_5_plus_seater ?? item.price);
    if (rawPrice === null || rawPrice === undefined || rawPrice === '') return '';
    return ` (₹${Number(rawPrice).toLocaleString('en-IN')})`;
  }

  function onBookingCategoryChanged() {
    const categorySel = document.getElementById('v2BkCreateCategory');
    const category = categorySel ? categorySel.value : 'car_wash';

    // 1. Filter services & packages matching category (with single seater-specific price)
    const serviceSel = document.getElementById('v2BkCreateService');
    const prevServiceId = serviceSel ? serviceSel.value : '';
    if (serviceSel) {
      const pkgsSource = (state.seePackages && state.seePackages.length) ? state.seePackages : (state.packagesList || []);

      if (category === 'dcc') {
        const dccPkgs = pkgsSource.filter(p => {
          if (!p || p.is_active === false) return false;
          if (/pkg-mx0|p-mx0|TEST/i.test(p.name || '')) return false;
          const items = Array.isArray(p.items) ? p.items : [];
          return p.includes_dcc || items.some(i => i.service_category === 'dcc' || i.service_category === 'daily_car_cleaning') || /dcc|daily/i.test(p.name);
        });

        if (dccPkgs.length) {
          serviceSel.innerHTML = dccPkgs.map((p, idx) => {
            const priceLabel = formatSingleOptionPrice(p, category);
            return `<option value="${escapeHtml(p.id)}" data-is-pkg="true" ${idx === 0 ? 'selected' : ''}>${escapeHtml(p.name)}${priceLabel}</option>`;
          }).join('');
        } else {
          serviceSel.innerHTML = '<option value="">No active DCC packages configured in Catalogue</option>';
        }
      } else if (category === 'car_wash') {
        const washSvcs = (state.seeServices || []).filter(s => {
          if (!s || s.is_active === false) return false;
          if (/pkg-mx0|p-mx0|TEST/i.test(s.name || '')) return false;
          const cat = String(s.category || s.service_category_id || '').toLowerCase();
          return cat === 'car_wash' || cat === 'car_washing' || /wash/i.test(s.name);
        });
        const washPkgs = pkgsSource.filter(p => {
          if (!p || p.is_active === false) return false;
          if (/pkg-mx0|p-mx0|TEST/i.test(p.name || '')) return false;
          const items = Array.isArray(p.items) ? p.items : [];
          return (!p.includes_dcc && !p.includes_solar && items.some(i => i.service_category === 'car_wash' || i.service_category === 'car_washing')) || (/wash|cws/i.test(p.name) && !/dcc|daily/i.test(p.name));
        });

        let opts = '';
        if (washSvcs.length) {
          opts += washSvcs.map((s, idx) => {
            const priceLabel = formatSingleOptionPrice(s, category);
            return `<option value="${escapeHtml(s.id)}" data-is-pkg="false" ${idx === 0 && !opts ? 'selected' : ''}>${escapeHtml(s.name)}${priceLabel}</option>`;
          }).join('');
        }
        if (washPkgs.length) {
          opts += washPkgs.map((p, idx) => {
            const priceLabel = formatSingleOptionPrice(p, category);
            return `<option value="${escapeHtml(p.id)}" data-is-pkg="true" ${!opts && idx === 0 ? 'selected' : ''}>${escapeHtml(p.name)} [Package]${priceLabel}</option>`;
          }).join('');
        }
        serviceSel.innerHTML = opts || '<option value="">No car wash services or packages configured</option>';
      } else {
        const filtered = (state.seeServices || []).filter(s => {
          if (!s || s.is_active === false) return false;
          if (/pkg-mx0|p-mx0|TEST/i.test(s.name || '')) return false;
          const cat = String(s.category || s.service_category_id || '').toLowerCase();
          if (category === 'detailing') {
            return cat === 'detailing' || /detail|ceramic/i.test(s.name);
          }
          if (category === 'solar') {
            return cat === 'solar' || cat === 'solar_cleaning' || cat === 'solar_panel_cleaning' || /solar/i.test(s.name);
          }
          return true;
        });

        if (filtered.length) {
          serviceSel.innerHTML = filtered.map((s, idx) => {
            const priceLabel = formatSingleOptionPrice(s, category);
            return `<option value="${escapeHtml(s.id)}" data-is-pkg="false" ${idx === 0 ? 'selected' : ''}>${escapeHtml(s.name)}${priceLabel}</option>`;
          }).join('');
        } else {
          serviceSel.innerHTML = '<option value="">No services configured in this category</option>';
        }
      }
      if (prevServiceId && Array.from(serviceSel.options).some(o => o.value === prevServiceId)) {
        serviceSel.value = prevServiceId;
      }
    }

    // 2. Dynamic asset toggling: Vehicle vs Solar Panels
    const isSolar = category === 'solar';
    const vehicleField = document.getElementById('v2BkCreateVehicleField');
    const solarField = document.getElementById('v2BkCreateSolarField');
    const vehicleSel = document.getElementById('v2BkCreateVehicle');
    const panelInput = document.getElementById('v2BkCreatePanelCount');

    if (vehicleField) vehicleField.style.display = isSolar ? 'none' : '';
    if (vehicleSel) {
      vehicleSel.required = !isSolar;
      if (isSolar) {
        if (vehicleSel.value) state.lastSelectedVehicleId = vehicleSel.value;
        vehicleSel.value = '';
      } else if (!vehicleSel.value) {
        if (state.lastSelectedVehicleId && Array.from(vehicleSel.options).some(o => o.value === state.lastSelectedVehicleId)) {
          vehicleSel.value = state.lastSelectedVehicleId;
        } else if (vehicleSel.options.length > 1) {
          vehicleSel.selectedIndex = 1;
        }
      }
    }
    if (solarField) solarField.style.display = isSolar ? '' : 'none';
    if (panelInput) {
      panelInput.required = isSolar;
      if (isSolar && (!panelInput.value || Number(panelInput.value) <= 0 || panelInput.dataset.prefilledFromCustomer !== 'true')) {
        const custPanels = Number(state.customerSolarInstallations?.[0]?.panel_count || 0);
        if (custPanels > 0) {
          panelInput.value = String(custPanels);
          panelInput.dataset.prefilledFromCustomer = 'true';
        } else if (!panelInput.value || Number(panelInput.value) <= 0) {
          panelInput.value = '10';
        }
      } else if (!panelInput.value || Number(panelInput.value) <= 0) {
        panelInput.value = '10';
      }
    }
    if (isSolar && !state.selectedSolarId && state.customerSolarInstallations?.length) {
      state.selectedSolarId = state.customerSolarInstallations[0].id || null;
    }

    populateCreateStaffSelect(category);

    // 3. Load compatible add-ons
    loadBookingAddons(category);

    // 5. Update service summary, active package banner, and recalculate price
    renderActivePackagesAlert();
    onBookingServiceChanged();
  }

  function onBookingServiceChanged() {
    const serviceSel = document.getElementById('v2BkCreateService');
    const category = document.getElementById('v2BkCreateCategory')?.value || 'car_wash';
    const serviceId = serviceSel?.value;
    const selectedOpt = serviceSel?.selectedOptions?.[0];
    const isPkg = selectedOpt?.getAttribute('data-is-pkg') === 'true';

    if (isPkg) {
      const pkg = (state.seePackages || []).find(p => String(p.id) === String(serviceId)) || null;
      state.selectedSeePackage = pkg;
      const pkgCategory = pkg
        ? (pkg.includes_solar && !pkg.includes_car ? 'solar' : (pkg.includes_dcc ? 'dcc' : category))
        : category;
      state.selectedSeeService = (pkg && pkg.items && pkg.items[0]) ? {
        id: pkg.items[0].service_id || pkg.id,
        name: pkg.name,
        category: pkgCategory,
        price_5_seater: pkg.price_5_seater,
        price_5_plus_seater: pkg.price_5_plus_seater,
        description: pkg.description || `${pkg.validity_days || 30} days package subscription`
      } : null;
    } else {
      state.selectedSeePackage = null;
      const service = (state.seeServices || []).find(s => String(s.id) === String(serviceId)) || null;
      state.selectedSeeService = service;
    }

    const item = state.selectedSeePackage || state.selectedSeeService;
    const summary = document.getElementById('v2BkCreateServiceSummary');
    if (summary) {
      if (item) {
        const parts = [];
        if (item.description) parts.push(item.description);
        if (state.selectedSeePackage) {
          parts.push(`Plan: ${state.selectedSeePackage.validity_days || 30} Days Validity`);
          if (Array.isArray(state.selectedSeePackage.items) && state.selectedSeePackage.items.length) {
            parts.push(`Includes: ${state.selectedSeePackage.items.map(i => i.service_name || 'Service').join(' + ')}`);
          }
        } else {
          if (item.checklist_requirements && item.checklist_requirements.length) {
            parts.push(`Checklist: ${item.checklist_requirements.length} tasks`);
          }
          if (item.photo_requirements?.required) {
            parts.push('Photo proof required');
          }
        }
        summary.textContent = parts.join(' • ');
      } else {
        summary.textContent = '';
      }
    }

    if (Array.isArray(state.customerBookings)) {
      renderBookingEntitlements(state.customerBookings, serviceId);
    }

    updateBookingCalculatedPrice();
  }

  function matchesSelectedAssetEntitlement(b) {
    if (!b || (b.status || '').toLowerCase() !== 'active' || Number(b.remaining_count || 0) <= 0) {
      return false;
    }
    if (b.end_date) {
      const endIso = extractBookingDateIso(b.end_date);
      if (endIso && endIso < getTodayIso()) return false;
    }
    const category = document.getElementById('v2BkCreateCategory')?.value || '';
    const bookingCat = inferCentralBookingCategory(b);
    const isSolarBooking = b.asset_type === 'solar' || bookingCat === 'solar';
    if (category === 'solar') {
      return isSolarBooking;
    }
    if (isSolarBooking) {
      return false;
    }
    const selectedVehicleId = document.getElementById('v2BkCreateVehicle')?.value || '';
    if (!selectedVehicleId) {
      return !b.vehicle_id;
    }
    return !b.vehicle_id || String(b.vehicle_id) === String(selectedVehicleId);
  }

  function renderActivePackagesAlert() {
    const alertEl = document.getElementById('v2BkActivePackagesAlert');
    if (!alertEl) return;

    const category = document.getElementById('v2BkCreateCategory')?.value || '';
    const activeEnts = (state.customerBookings || []).filter(b => {
      if (!b || (b.status || '').toLowerCase() !== 'active' || Number(b.remaining_count || 0) <= 0) return false;
      if (b.end_date) {
        const endIso = extractBookingDateIso(b.end_date);
        if (endIso && endIso < getTodayIso()) return false;
      }
      if (inferCentralBookingCategory(b) === 'dcc') return false;
      return true;
    });
    if (activeEnts.length === 0) {
      alertEl.style.display = 'none';
      alertEl.innerHTML = '';
      return;
    }

    const selectedPkgId = document.getElementById('v2BkCreatePackage')?.value || '';
    alertEl.style.display = 'block';
    alertEl.innerHTML = `
      <div style="display:flex; align-items:flex-start; gap:10px;">
        <span class="material-symbols-outlined" style="font-size:20px; color:#1d4ed8; margin-top:2px;">card_membership</span>
        <div style="flex:1;">
          <div style="font-size:12.5px; font-weight:700; color:#1e3a8a; margin-bottom:4px;">
            Active Package / Plan Entitlement Available
          </div>
          <div style="display:flex; flex-direction:column; gap:6px;">
            ${activeEnts.map(b => {
              const total = Number(b.total_count || b.remaining_count || 0);
              const rem = Number(b.remaining_count || 0);
              const used = Math.max(0, total - rem);
              const isSelected = selectedPkgId === b.id;
              const isSolarEnt = inferCentralBookingCategory(b) === 'solar';
              const assetTag = isSolarEnt
                ? (b.panel_count ? ` • ${b.panel_count} Solar Panels` : ' • Solar Site')
                : (b.registration_no ? ` • ${b.registration_no}` : '');
              const useBtnLabel = isSolarEnt ? 'Use 1 Visit from Plan (₹0)' : 'Use 1 Wash from Package (₹0)';
              const matchesCurrentAsset = matchesSelectedAssetEntitlement(b);
              const switchNotice = !matchesCurrentAsset && category !== (isSolarEnt ? 'solar' : category)
                ? ' (Switches asset to Solar)'
                : '';
              return `
                <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px; background:#fff; border:1px solid ${isSelected ? '#2563eb' : '#cbd5e1'}; border-radius:6px; padding:7px 10px;">
                  <div style="font-size:12px;">
                    <strong style="color:#0f172a;">${escapeHtml(b.package_name || b.service_name || 'Active Package')}${escapeHtml(assetTag)}</strong>
                    <div style="color:#475569; font-size:11.5px; margin-top:1px;">
                      <span style="color:#15803d; font-weight:600;">${rem} Remaining</span> &bull; ${used}/${total} Consumed
                    </div>
                  </div>
                  ${isSelected
                    ? `<button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-xs" data-clear-entitlement="${escapeHtml(b.id)}" style="color:#dc2626; border:1px solid #fecaca; background:#fef2f2;">Selected (₹0) • Switch to New Paid Booking</button>`
                    : `<button type="button" class="cwp-v2-btn cwp-v2-btn-primary cwp-v2-btn-xs" data-use-entitlement="${escapeHtml(b.id)}">${escapeHtml(useBtnLabel + switchNotice)}</button>`
                  }
                </div>
              `;
            }).join('')}
          </div>
        </div>
      </div>
    `;
  }

  function applyPackageEntitlement(bookingId) {
    const b = findCustomerCentralBookingById(bookingId);
    if (!b) return;
    if (!state.customerBookings.some(item => String(item.id) === String(b.id))) {
      state.customerBookings = [b, ...(state.customerBookings || [])];
    }

    const locSel = document.getElementById('v2BkCreateLocation');
    if (locSel && b.location_id && Array.from(locSel.options).some(o => o.value === b.location_id)) {
      locSel.value = b.location_id;
    }

    const inferredCat = inferCentralBookingCategory(b);
    const targetCat = inferredCat === 'dcc' ? 'car_wash' : inferredCat;
    const catSel = document.getElementById('v2BkCreateCategory');
    if (catSel) {
      catSel.value = targetCat;
    }

    const vehicleSel = document.getElementById('v2BkCreateVehicle');
    const panelInput = document.getElementById('v2BkCreatePanelCount');
    if (targetCat === 'solar') {
      const matchedSolar = (state.customerSolarInstallations || []).find(s => b.solar_id && String(s.id) === String(b.solar_id))
        || state.customerSolarInstallations?.[0]
        || null;
      state.selectedSolarId = b.solar_id || (matchedSolar ? matchedSolar.id : null);
      const panels = Number(b.panel_count || matchedSolar?.panel_count || 0);
      if (panelInput && panels > 0) {
        panelInput.value = String(panels);
        panelInput.dataset.prefilledFromCustomer = 'true';
      }
      if (vehicleSel) vehicleSel.value = '';
    } else {
      state.selectedSolarId = null;
      if (vehicleSel && b.vehicle_id && Array.from(vehicleSel.options).some(o => o.value === b.vehicle_id)) {
        vehicleSel.value = b.vehicle_id;
      }
    }

    onBookingCategoryChanged();

    const serviceSel = document.getElementById('v2BkCreateService');
    if (serviceSel) {
      if (b.service_id && Array.from(serviceSel.options).some(o => o.value === b.service_id)) {
        serviceSel.value = b.service_id;
        onBookingServiceChanged();
      } else if (targetCat === 'solar' && serviceSel.options.length > 0 && serviceSel.options[0].value) {
        serviceSel.selectedIndex = 0;
        onBookingServiceChanged();
      }
    }

    const pkgSel = document.getElementById('v2BkCreatePackage');
    if (pkgSel) {
      if (!Array.from(pkgSel.options).some(o => o.value === b.id)) {
        const label = `${b.package_name || b.service_name || 'Active Package'} — ${b.remaining_count} remaining`;
        pkgSel.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(b.id)}">${escapeHtml(label)}</option>`);
      }
      pkgSel.value = b.id;
      onBookingPackageChanged();
    }
    renderActivePackagesAlert();
    syncManualCompleteUi();
  }

  async function loadBookingCustomerContext() {
    const customerId = document.getElementById('v2BkCreateCustomer')?.value;
    const vehicleSel = document.getElementById('v2BkCreateVehicle');
    const locationSel = document.getElementById('v2BkCreateLocation');
    const entitlementSel = document.getElementById('v2BkCreatePackage');

    if (!customerId) {
      if (vehicleSel) { vehicleSel.innerHTML = '<option value="">Select customer first</option>'; vehicleSel.disabled = true; }
      if (locationSel) { locationSel.innerHTML = '<option value="">Select customer first</option>'; locationSel.disabled = true; }
      if (entitlementSel) entitlementSel.innerHTML = '<option value="">One-time Booking (Pay per service)</option>';
      state.customerBookings = [];
      state.customerSolarInstallations = [];
      state.selectedSolarId = null;
      syncBookingModalMode(false);
      if (entitlementSel) entitlementSel.value = '';
      syncBookingModalMode(false);
      renderActivePackagesAlert();
      onBookingCategoryChanged();
      return;
    }

    try {
      const response = await window.CWP_ADMIN_V2.api.request('getCustomerProfile', { customerId });
      if (document.getElementById('v2BkCreateCustomer')?.value !== customerId) return;

      const profile = (response && response.profile) ? response.profile : (response || {});
      const vehicles = (profile.vehicles || (profile.customer && profile.customer.vehicles) || []).filter(v => v.is_active !== false);
      const locations = (profile.addresses || profile.locations || []).filter(l => l.is_active !== false);
      const solars = (profile.solarInstallations || []).filter(s => s.is_active !== false);
      state.customerBookings = profile.bookings || [];
      state.customerSolarInstallations = solars;
      state.selectedSolarId = solars[0]?.id || null;

      if (vehicleSel) {
        if (vehicles.length > 0) {
          vehicleSel.innerHTML = '<option value="">Select vehicle…</option>' + vehicles.map((v, idx) => {
            const seater = v.seater_type || (v.category === 'suv' || v.category === 'large' ? '5_plus_seater' : '5_seater');
            const reg = v.registration_no || v.car_model || 'Vehicle';
            const brandModel = [v.car_brand, v.car_model].filter(Boolean).join(' ');
            const label = brandModel ? `${reg} (${brandModel} - ${seater === '5_plus_seater' ? '5+ Seater' : '5 Seater'})` : `${reg} (${seater === '5_plus_seater' ? '5+ Seater' : '5 Seater'})`;
            return `<option value="${escapeHtml(v.id)}" data-seater="${escapeHtml(seater)}" ${idx === 0 ? 'selected' : ''}>${escapeHtml(label)}</option>`;
          }).join('');
          vehicleSel.disabled = false;
        } else {
          vehicleSel.innerHTML = '<option value="">No vehicles registered</option>';
          vehicleSel.disabled = true;
        }
      }

      if (locationSel) {
        if (locations.length > 0) {
          locationSel.innerHTML = locations.map((loc, idx) => {
            const label = loc.label ? `${loc.label} — ${loc.address_text || ''}` : (loc.address_text || 'Service Location');
            return `<option value="${escapeHtml(loc.id)}" ${idx === 0 ? 'selected' : ''}>${escapeHtml(label)}</option>`;
          }).join('');
          locationSel.disabled = false;
        } else {
          locationSel.innerHTML = '<option value="">No locations registered</option>';
          locationSel.disabled = true;
        }
      }

      const panelInput = document.getElementById('v2BkCreatePanelCount');
      if (panelInput) {
        if (solars.length > 0 && Number(solars[0].panel_count) > 0) {
          panelInput.value = String(solars[0].panel_count);
          panelInput.dataset.prefilledFromCustomer = 'true';
        } else {
          delete panelInput.dataset.prefilledFromCustomer;
        }
      }

      // Auto-select Solar category for solar-only customers (no vehicles, has solar site/booking/profile)
      const catSel = document.getElementById('v2BkCreateCategory');
      const hasSolarBooking = state.customerBookings.some(b => inferCentralBookingCategory(b) === 'solar');
      const custCategorySolar = /solar/i.test(String(profile.customer?.service_category || profile.customer?.interested_service || ''));
      if (catSel && vehicles.length === 0 && (solars.length > 0 || hasSolarBooking || custCategorySolar)) {
        catSel.value = 'solar';
      }

      if (entitlementSel) entitlementSel.value = '';
      syncBookingModalMode(false);
      renderActivePackagesAlert();
      onBookingCategoryChanged();
      const selectedServiceId = document.getElementById('v2BkCreateService')?.value;
      renderBookingEntitlements(state.customerBookings, selectedServiceId);
      updateBookingCalculatedPrice();
    } catch (error) {
      showToast(`Could not load customer context: ${error.message}`, 'error');
      if (vehicleSel) vehicleSel.disabled = true;
      if (locationSel) locationSel.disabled = true;
    }
  }

  function renderBookingEntitlements(bookings, serviceId) {
    const select = document.getElementById('v2BkCreatePackage');
    if (!select) return;
    const prevVal = select.value;
    select.innerHTML = '<option value="">One-time Booking (Pay per service)</option>';
    (bookings || []).filter(b => matchesSelectedAssetEntitlement(b) && (!serviceId || !b.service_id || b.service_id === serviceId))
      .forEach(b => {
        const total = Number(b.total_count || b.remaining_count || 0);
        const rem = Number(b.remaining_count || 0);
        const used = Math.max(0, total - rem);
        const label = `${b.package_name || b.service_name || 'Active Booking'} — ${rem} remaining (${used}/${total} used)`;
        select.insertAdjacentHTML('beforeend', `<option value="${escapeHtml(b.id)}">${escapeHtml(label)}</option>`);
      });
    if (prevVal && Array.from(select.options).some(o => o.value === prevVal)) {
      select.value = prevVal;
    }
  }

  function syncBookingModalMode(isRedemptionMode) {
    const catCol = document.getElementById('v2BkNewBookingCategoryCol');
    const newSec = document.getElementById('v2BkNewBookingSection');
    const redeemedNotice = document.getElementById('v2BkStep2RedeemedNotice');

    if (catCol) catCol.style.display = isRedemptionMode ? 'none' : '';
    if (newSec) newSec.style.display = isRedemptionMode ? 'none' : 'flex';
    if (redeemedNotice) redeemedNotice.style.display = isRedemptionMode ? 'block' : 'none';
    syncManualCompleteUi();
    if (state.createStep === 3) renderCreateStep3Summary();
  }

  function onBookingPackageChanged() {
    const pkgSel = document.getElementById('v2BkCreatePackage');
    const paymentStatusSel = document.getElementById('v2BkCreatePaymentStatus');
    const priceInput = document.getElementById('v2BkCreatePrice');
    const isRedemption = Boolean(pkgSel && pkgSel.value);

    if (isRedemption) {
      if (paymentStatusSel) paymentStatusSel.value = 'paid';
      if (priceInput) priceInput.value = '0';
    } else {
      if (paymentStatusSel && paymentStatusSel.value === 'paid') {
        paymentStatusSel.value = 'unpaid';
      }
    }
    syncBookingModalMode(isRedemption);
    updateBookingCalculatedPrice();
    renderActivePackagesAlert();
  }

  async function loadBookingAddons(category) {
    const addonsEl = document.getElementById('v2BkCreateAddons');
    if (!addonsEl) return;
    addonsEl.innerHTML = '<span style="color:#64748b; font-size:12px;">Loading compatible add-ons…</span>';

    try {
      if (!state.allAddons) {
        const response = await window.CWP_ADMIN_V2.api.request('getAddons', {});
        state.allAddons = Array.isArray(response) ? response : (response.addons || []);
      }

      const activeAddons = (state.allAddons || []).filter(a => a.is_active !== false);
      const normCat = String(category || '').toLowerCase();
      const compatible = activeAddons.filter(a => {
        const addonCat = String(a.service_category_id || a.category || '').toLowerCase();
        if (normCat !== 'solar' && /solar|panel/i.test(a.name || '')) return false;
        if (!addonCat || addonCat === 'all' || addonCat === 'general') return true;
        if (normCat === 'car_wash') return addonCat === 'car_wash' || addonCat === 'car_washing';
        if (normCat === 'detailing') return addonCat === 'detailing';
        if (normCat === 'solar') return addonCat === 'solar' || addonCat === 'solar_cleaning';
        if (normCat === 'dcc') return addonCat === 'dcc' || addonCat === 'daily_car_cleaning';
        return true;
      });

      if (!compatible.length) {
        addonsEl.innerHTML = '<span style="color:#94a3b8; font-size:12px;">No compatible add-ons for this category.</span>';
        return;
      }

      addonsEl.innerHTML = compatible.map(addon => {
        const price = Number(addon.price || addon.price_5_seater || 0);
        return `<label class="cwp-v2-addon-chip" style="cursor:pointer; display:inline-flex; align-items:center; gap:6px; background:#fff; border:1px solid #cbd5e1; border-radius:6px; padding:4px 10px; font-size:12px; transition:all 0.15s ease;">
          <input type="checkbox" name="v2BkCreateAddon" value="${escapeHtml(addon.id)}" data-price="${price}" style="margin:0; cursor:pointer;" />
          <span style="font-weight:500; color:#334155;">${escapeHtml(addon.name)}</span>
          <span style="color:#0284c7; font-weight:600;">+₹${price}</span>
        </label>`;
      }).join('');

      addonsEl.querySelectorAll('input[name="v2BkCreateAddon"]').forEach(cb => {
        cb.addEventListener('change', () => {
          const chip = cb.closest('.cwp-v2-addon-chip');
          if (chip) {
            chip.style.borderColor = cb.checked ? '#2563eb' : '#cbd5e1';
            chip.style.background = cb.checked ? '#eff6ff' : '#fff';
          }
          updateBookingCalculatedPrice();
        });
      });
    } catch (err) {
      addonsEl.innerHTML = `<span style="color:#ef4444; font-size:12px;">Failed to load add-ons: ${escapeHtml(err.message)}</span>`;
    }
  }

  function updateBookingCalculatedPrice() {
    const categorySel = document.getElementById('v2BkCreateCategory');
    const category = categorySel ? categorySel.value : 'car_wash';
    const isSolar = category === 'solar';

    const service = state.selectedSeePackage || state.selectedSeeService;
    const pkgSel = document.getElementById('v2BkCreatePackage');
    const isCoveredByPackage = Boolean(pkgSel && pkgSel.value);

    let baseRate = 0;
    let assetDescription = '';

    if (isSolar) {
      const panelCount = Math.max(1, parseInt(document.getElementById('v2BkCreatePanelCount')?.value, 10) || 10);
      if (panelCount <= 15) {
        baseRate = Math.max(600, panelCount * 60);
      } else if (panelCount <= 30) {
        baseRate = Math.max(499, panelCount * 35);
      } else if (panelCount <= 50) {
        baseRate = Math.max(800, panelCount * 50);
      } else if (panelCount <= 100) {
        baseRate = Math.max(1199, panelCount * 25);
      } else {
        baseRate = Math.max(800, panelCount * 45);
      }
      assetDescription = `${panelCount} Panels • Tier Rate ₹${baseRate}`;
    } else {
      const vehicleSel = document.getElementById('v2BkCreateVehicle');
      const selectedOpt = vehicleSel?.selectedOptions?.[0];
      const seater = selectedOpt?.getAttribute('data-seater') || '5_seater';
      const is5Plus = seater === '5_plus_seater' || seater === '7_seater';

      if (service) {
        baseRate = is5Plus ? (service.price_5_plus_seater || service.price || 0) : (service.price_5_seater || service.price || 0);
      }
      assetDescription = is5Plus ? '5+ Seater (SUV / MPV)' : '5-Seater (Hatch / Sedan)';
    }

    let addonsSum = 0;
    const checkedAddons = document.querySelectorAll('input[name="v2BkCreateAddon"]:checked');
    checkedAddons.forEach(cb => {
      addonsSum += Number(cb.getAttribute('data-price') || 0);
    });

    const totalAmount = isCoveredByPackage ? 0 : (baseRate + addonsSum);

    const cardServiceName = document.getElementById('v2BkCardServiceName');
    const cardAssetDetails = document.getElementById('v2BkCardAssetDetails');
    const cardTotalAmount = document.getElementById('v2BkCardTotalAmount');

    if (cardServiceName) {
      cardServiceName.textContent = service ? service.name : 'Select a service';
    }
    if (cardAssetDetails) {
      if (isCoveredByPackage) {
        cardAssetDetails.textContent = `${assetDescription} • 100% Package Covered (₹0)`;
      } else {
        cardAssetDetails.textContent = `${assetDescription} • Base ₹${baseRate}${addonsSum > 0 ? ' + ₹' + addonsSum + ' add-ons' : ''}`;
      }
    }
    if (cardTotalAmount) {
      cardTotalAmount.textContent = `₹${totalAmount.toLocaleString('en-IN')}`;
    }

    const priceInput = document.getElementById('v2BkCreatePrice');
    if (priceInput && (!priceInput.value || Number(priceInput.value) === 0 || priceInput.dataset.autoCalc !== 'false')) {
      priceInput.value = totalAmount;
    }

    const paymentStatusSel = document.getElementById('v2BkCreatePaymentStatus');
    if (paymentStatusSel) {
      if (isCoveredByPackage) {
        paymentStatusSel.value = 'paid';
      } else if (paymentStatusSel.value === 'paid') {
        paymentStatusSel.value = 'unpaid';
      }
    }
  }

  async function submitCreateModal(e) {
    e.preventDefault();
    if (state.isSubmitting) return;
    if ((state.createStep || 1) < 3) {
      if (validateCreateStep(state.createStep || 1)) {
        setCreateWizardStep((state.createStep || 1) + 1);
      }
      return;
    }

    const customerId = document.getElementById('v2BkCreateCustomer')?.value;
    const rawDropdownCategory = document.getElementById('v2BkCreateCategory')?.value || 'car_wash';
    const entitlementAccountId = document.getElementById('v2BkCreatePackage')?.value || '';
    const selectedEntitlement = entitlementAccountId ? findCustomerCentralBookingById(entitlementAccountId) : null;
    const inferredEntitlementCategory = selectedEntitlement ? inferCentralBookingCategory(selectedEntitlement) : rawDropdownCategory;
    const category = selectedEntitlement
      ? (inferredEntitlementCategory === 'dcc' ? 'car_wash' : inferredEntitlementCategory)
      : rawDropdownCategory;
    const isSolar = category === 'solar';
    const vehicleId = isSolar ? null : (document.getElementById('v2BkCreateVehicle')?.value || selectedEntitlement?.vehicle_id || null);
    const panelCount = isSolar
      ? (parseInt(document.getElementById('v2BkCreatePanelCount')?.value, 10) || Number(selectedEntitlement?.panel_count || 0) || Number(state.customerSolarInstallations?.[0]?.panel_count || 0) || null)
      : null;
    const solarId = isSolar
      ? (selectedEntitlement?.solar_id || state.selectedSolarId || state.customerSolarInstallations?.[0]?.id || null)
      : null;
    const locationId = document.getElementById('v2BkCreateLocation')?.value || selectedEntitlement?.location_id || '';
    const serviceIdOrCode = document.getElementById('v2BkCreateService')?.value || selectedEntitlement?.service_id || '';
    const scheduledDate = document.getElementById('v2BkCreateDate')?.value || '';
    const scheduledTime = (document.getElementById('v2BkCreateTime')?.value || '').trim();
    const addonIds = Array.from(document.querySelectorAll('input[name="v2BkCreateAddon"]:checked')).map(input => input.value);
    const specialInstructions = (document.getElementById('v2BkCreateNotes')?.value || '').trim();
    const servicePrice = Number(document.getElementById('v2BkCreatePrice')?.value || 0);
    const rawPaymentStatus = document.getElementById('v2BkCreatePaymentStatus')?.value || (entitlementAccountId ? 'paid' : 'unpaid');
    const paymentStatus = ['paid', 'partial', 'unpaid'].includes(rawPaymentStatus) ? rawPaymentStatus : (['cash', 'upi', 'package_covered'].includes(rawPaymentStatus) ? 'paid' : 'unpaid');

    if (!customerId) {
      showToast('Customer selection is required.', 'warning');
      return;
    }
    if (!isSolar && !vehicleId) {
      showToast('Customer vehicle is required for vehicle services.', 'warning');
      return;
    }
    if (isSolar && (!panelCount || panelCount <= 0)) {
      showToast('A positive solar panel count is required.', 'warning');
      return;
    }
    if (!locationId) {
      showToast('Service location is required.', 'warning');
      return;
    }
    if (!serviceIdOrCode && !entitlementAccountId) {
      showToast('Service selection is required.', 'warning');
      return;
    }

    const vehicleSel = document.getElementById('v2BkCreateVehicle');
    const selectedVehicleOpt = vehicleSel?.selectedOptions?.[0];
    const seaterType = isSolar ? null : (selectedVehicleOpt?.getAttribute('data-seater') || '5_seater');
    const resolvedPackageId = entitlementAccountId
      ? (selectedEntitlement?.package_id || null)
      : (state.selectedSeePackage ? state.selectedSeePackage.id : null);
    const resolvedServiceType = (selectedEntitlement && (selectedEntitlement.service_name || selectedEntitlement.package_name))
      || (state.selectedSeePackage || state.selectedSeeService)?.name
      || (isSolar ? 'Solar Panel Cleaning' : null);

    const staffId = document.getElementById('v2BkCreateStaff')?.value || null;
    const markCompleted = Boolean(document.getElementById('v2BkCreateMarkCompleted')?.checked && category !== 'dcc');
    if (markCompleted && !staffId) {
      showToast('Please select the staff member who completed this work.', 'warning');
      return;
    }

    let uploadedPhotos = [];
    const afterPhotoFile = document.getElementById('v2BkCreateAfterPhoto')?.files?.[0] || null;
    if (markCompleted && afterPhotoFile) {
      try {
        const b64 = await readFileAsBase64(afterPhotoFile);
        if (b64) uploadedPhotos.push({ base64: b64, mimeType: afterPhotoFile.type || 'image/jpeg' });
      } catch (fileErr) {
        showToast(fileErr.message || 'Could not read photo file.', 'warning');
      }
    }

    const submitBtn = document.getElementById('v2BkCreateSubmitBtn');
    state.isSubmitting = true;
    try {
      await window.CWP_ADMIN_V2.api.withLoadingButton(submitBtn, async () => {
        const res = await window.CWP_ADMIN_V2.api.request('createServiceBooking', {
          bookingData: {
            customerId,
            assetType: isSolar ? 'solar' : 'vehicle',
            vehicleId: isSolar ? null : vehicleId,
            solarId: isSolar ? solarId : null,
            seaterType,
            panelCount: isSolar ? panelCount : null,
            locationId,
            serviceId: entitlementAccountId ? (serviceIdOrCode || null) : (state.selectedSeePackage ? null : (serviceIdOrCode || null)),
            serviceIdOrCode: serviceIdOrCode || null,
            serviceType: resolvedServiceType,
            serviceCategoryId: category,
            servicePrice,
            paymentStatus,
            bookingId: entitlementAccountId || null,
            entitlementAccountId: entitlementAccountId || null,
            packageId: resolvedPackageId,
            addonIds,
            scheduledDate: scheduledDate || null,
            scheduledTime: scheduledTime || null,
            staffId: staffId || null,
            specialInstructions: specialInstructions || null,
            bookingSource: 'admin',
            markCompleted,
            completedAt: markCompleted && scheduledDate ? `${scheduledDate}T12:00:00+05:30` : undefined,
            completionNotes: markCompleted ? (specialInstructions || 'Manual entry by Admin') : undefined,
            photos: uploadedPhotos.length ? uploadedPhotos : undefined
          }
        });
        showToast(
          markCompleted
            ? 'Manual completed entry recorded!'
            : (staffId ? 'Booking created & staff assigned!' : 'Booking created successfully.'),
          'success'
        );
        if (window.CWP_ADMIN_V2.overlay) {
          window.CWP_ADMIN_V2.overlay.close('v2ModalCreateBooking');
        }
        document.getElementById('v2BkCreateForm')?.reset();

        const todayIso = getTodayIso();
        state.kpiFilter = null;
        state.filters.datePreset = scheduledDate ? (scheduledDate === todayIso ? 'today' : 'custom') : 'all';
        state.filters.date = scheduledDate || '';
        if (state.filters.status !== 'all') {
          state.filters.status = 'all';
          const statusSel = document.getElementById('v2BkFilterStatus');
          if (statusSel) statusSel.value = 'all';
        }
        if (category === 'dcc' && !state.filters.services.includes('daily_car_cleaning')) {
          state.filters.services = ['daily_car_cleaning'];
          syncMultiSelectUi('services');
        }
        syncDateFilterUi();

        const createdId = res?.booking?.id || res?.booking?.jobId || res?.job?.id || null;
        await loadData({ force: true });
        if (createdId && state.viewMode !== 'customerWise') {
          openDetail(createdId);
        }
      });
    } catch (err) {
      showToast(err.message || 'Failed to create booking.', 'error');
    } finally {
      state.isSubmitting = false;
    }
  }

  // -------------------------------------------------------------------------
  // CANCEL & UNABLE TO COMPLETE MODALS
  // -------------------------------------------------------------------------
  function syncCancelSettlementUi(mode, suggestedAmount) {
    document.querySelectorAll('#v2BkCancelSettleOptions .cwp-v2-bk-settle-card').forEach(card => {
      const cardMode = card.getAttribute('data-settle-card');
      const radio = card.querySelector('input[type="radio"]');
      const active = cardMode === mode;
      card.classList.toggle('is-selected', active);
      if (radio) radio.checked = active;
    });
    const amtWrap = document.getElementById('v2BkCancelAmountWrap');
    const amtInput = document.getElementById('v2BkCancelSettledAmount');
    const showAmount = mode === 'prorata_paid' || mode === 'prorata_pending' || mode === 'payment_denied';
    if (amtWrap) amtWrap.hidden = !showAmount;
    if (amtInput && suggestedAmount !== undefined && suggestedAmount !== null) {
      amtInput.value = String(suggestedAmount);
    }
  }

  function renderCancelContextBanner(b, preview = null) {
    const ctxEl = document.getElementById('v2BkCancelContext');
    if (!ctxEl || !b) return;
    const staffTxt = (!isUnassignedBooking(b) && (b.staffName || b.staffId))
      ? `${escapeHtml(b.staffName || b.staffId)} (will be unassigned)`
      : 'Unassigned';
    const svcTxt = escapeHtml(b.serviceType || b.serviceCategory || 'Service');
    const assetTxt = escapeHtml(b.panelCount ? `${b.panelCount} Solar Panels` : (b.vehicle || '—'));
    let usageHtml = '';
    if (b.isDccBooking) {
      const totalAmt = preview ? preview.totalAmount : (Number(b.totalAmount) || 0);
      const daysTxt = preview ? `${preview.daysServed} / ${preview.totalDays} days` : 'Calculating...';
      const proRataTxt = preview ? `₹${preview.suggestedAmount}` : '—';
      usageHtml = `
        <div class="cwp-v2-bk-cancel-usage">
          <div class="cwp-v2-bk-cancel-usage-item">
            <span class="cwp-v2-bk-cancel-usage-k">Days Served</span>
            <span class="cwp-v2-bk-cancel-usage-v">${escapeHtml(daysTxt)}</span>
          </div>
          <div class="cwp-v2-bk-cancel-usage-item">
            <span class="cwp-v2-bk-cancel-usage-k">Plan Amount</span>
            <span class="cwp-v2-bk-cancel-usage-v">&#8377;${escapeHtml(String(totalAmt))}</span>
          </div>
          <div class="cwp-v2-bk-cancel-usage-item">
            <span class="cwp-v2-bk-cancel-usage-k">Pro-Rata Est.</span>
            <span class="cwp-v2-bk-cancel-usage-v">${escapeHtml(proRataTxt)}</span>
          </div>
        </div>
      `;
    }
    ctxEl.innerHTML = `
      <div class="cwp-v2-bk-cancel-context-head">
        <span>${escapeHtml(b.customerName || 'Customer')}</span>
        <span style="font-size:11.5px; font-weight:600; color:#475569;">${svcTxt}</span>
      </div>
      <div style="display:flex; justify-content:space-between; gap:8px; flex-wrap:wrap; font-size:12px; color:#475569;">
        <span>Asset: <strong>${assetTxt}</strong></span>
        <span>Staff: <strong>${staffTxt}</strong></span>
      </div>
      ${usageHtml}
    `;
    ctxEl.hidden = false;
  }

  async function openCancelModal(jobId, opts = {}) {
    state.cancelModal.jobId = jobId;
    const b = opts.booking || state.allBookings.find(item => (item.id || item.jobId) === jobId) || null;
    state.cancelModal.booking = b;
    state.cancelModal.onSaved = typeof opts.onSaved === 'function' ? opts.onSaved : null;

    const form = document.getElementById('v2BkCancelForm');
    if (form) form.reset();
    const createTitleEl = document.getElementById('v2BkCreateModalTitle');
    const createSubEl = document.getElementById('v2BkCreateModalSubtitle');
    if (createTitleEl) createTitleEl.textContent = 'New Service Booking';
    if (createSubEl) createSubEl.textContent = 'Schedule on-demand Car Wash, Detailing, or Solar Cleaning';

    document.querySelectorAll('#v2BkCancelReasonChips .cwp-v2-bk-reason-chip').forEach(chip => {
      chip.classList.remove('is-active');
    });

    const defaultMode = 'waive';
    const baseAmt = b ? Math.max(0, Number(b.totalAmount ?? b.total_amount ?? b.price ?? 0)) : 0;
    syncCancelSettlementUi(defaultMode, baseAmt);
    renderCancelContextBanner(b, null);

    if (window.CWP_ADMIN_V2.overlay) {
      window.CWP_ADMIN_V2.overlay.open('v2ModalCancelBooking');
    }

    if (b && (b.isDccBooking || b.isCentralBooking)) {
      try {
        const preview = await window.CWP_ADMIN_V2.api.request('getBookingCancellationPreview', {
          bookingId: b.bookingId || b.id
        });
        if (state.cancelModal.jobId === jobId && preview && preview.success) {
          renderCancelContextBanner(b, preview);
          const suggested = preview.suggestedAmount !== undefined ? preview.suggestedAmount : baseAmt;
          if (preview.daysServed > 0) {
            syncCancelSettlementUi('prorata_pending', suggested);
          } else {
            const amtInput = document.getElementById('v2BkCancelSettledAmount');
            if (amtInput) amtInput.value = String(suggested);
          }
        }
      } catch (_err) {
        // Non-blocking preview fallback
      }
    }
  }

  function openCancelCentralBooking(rawBooking, opts = {}) {
    if (!rawBooking || !rawBooking.id) return;
    const adapted = adaptCentralBooking(rawBooking);
    return openCancelModal(adapted.id, { booking: adapted, onSaved: opts.onSaved });
  }

  async function submitCancelModal(e) {
    e.preventDefault();
    if (state.isSubmitting || !state.cancelModal.jobId) return;

    const reason = (document.getElementById('v2BkCancelReason')?.value || '').trim();
    const remarks = (document.getElementById('v2BkCancelRemarks')?.value || '').trim();
    if (!reason) {
      showToast('Cancellation reason is required.', 'warning');
      return;
    }

    const selectedRadio = document.querySelector('input[name="v2BkCancelSettleMode"]:checked');
    const settlementMode = selectedRadio ? selectedRadio.value : 'waive';
    const rawAmt = document.getElementById('v2BkCancelSettledAmount')?.value;
    const settledAmount = settlementMode === 'waive'
      ? 0
      : (rawAmt !== undefined && rawAmt !== '' ? Math.max(0, Number(rawAmt) || 0) : undefined);

    const b = state.cancelModal.booking || state.allBookings.find(item => (item.id || item.jobId) === state.cancelModal.jobId);
    const isCentral = Boolean(b && (b.isDccBooking || b.isCentralBooking));

    const submitBtn = document.getElementById('v2BkCancelSubmitBtn');
    state.isSubmitting = true;
    try {
      await window.CWP_ADMIN_V2.api.withLoadingButton(submitBtn, async () => {
        if (isCentral) {
          await window.CWP_ADMIN_V2.api.request('cancelAndSettleBooking', {
            bookingId: b.bookingId || b.id,
            isDccBooking: Boolean(b.isDccBooking),
            reason,
            remarks,
            settlementMode,
            settledAmount
          });
        } else {
          await window.CWP_ADMIN_V2.api.request('cancelBooking', {
            jobId: state.cancelModal.jobId,
            reason,
            remarks,
            settlementMode,
            settledAmount
          });
        }
        showToast(settlementMode === 'payment_denied' ? 'Booking cancelled & payment denial flagged.' : 'Booking cancelled and settled.', 'success');
        if (window.CWP_ADMIN_V2.overlay) {
          window.CWP_ADMIN_V2.overlay.close('v2ModalCancelBooking');
        }
        if (state.hasLoadedOnce) await loadData();
        if (typeof state.cancelModal.onSaved === 'function') {
          const cb = state.cancelModal.onSaved;
          state.cancelModal.onSaved = null;
          await cb();
        }
      });
    } catch (err) {
      showToast(err.message || 'Failed to cancel booking.', 'error');
    } finally {
      state.isSubmitting = false;
    }
  }

  function openFailModal(jobId) {
    state.failModal.jobId = jobId;
    const form = document.getElementById('v2BkFailForm');
    if (form) form.reset();
    const createTitleEl = document.getElementById('v2BkCreateModalTitle');
    const createSubEl = document.getElementById('v2BkCreateModalSubtitle');
    if (createTitleEl) createTitleEl.textContent = 'New Service Booking';
    if (createSubEl) createSubEl.textContent = 'Schedule on-demand Car Wash, Detailing, or Solar Cleaning';
    if (window.CWP_ADMIN_V2.overlay) {
      window.CWP_ADMIN_V2.overlay.open('v2ModalFailBooking');
    }
  }

  async function submitFailModal(e) {
    e.preventDefault();
    if (state.isSubmitting || !state.failModal.jobId) return;

    const failureReason = (document.getElementById('v2BkFailReason')?.value || '').trim();
    const failureRemarks = (document.getElementById('v2BkFailRemarks')?.value || '').trim();
    if (!failureReason) {
      showToast('Reason is required.', 'warning');
      return;
    }

    const submitBtn = document.getElementById('v2BkFailSubmitBtn');
    state.isSubmitting = true;
    try {
      await window.CWP_ADMIN_V2.api.withLoadingButton(submitBtn, async () => {
        await window.CWP_ADMIN_V2.api.request('failServiceJob', {
          jobId: state.failModal.jobId,
          failureReason,
          failureRemarks
        });
        showToast('Booking marked unable to complete.', 'success');
        if (window.CWP_ADMIN_V2.overlay) {
          window.CWP_ADMIN_V2.overlay.close('v2ModalFailBooking');
        }
        await loadData();
      });
    } catch (err) {
      showToast(err.message || 'Failed to update booking.', 'error');
    } finally {
      state.isSubmitting = false;
    }
  }

  // -------------------------------------------------------------------------
  // EVENT BINDINGS
  // -------------------------------------------------------------------------
  function bindToolbarEvents() {
    document.getElementById('v2BkBtnRefresh')?.addEventListener('click', () => loadData());
    document.getElementById('v2BkBtnNewBooking')?.addEventListener('click', () => openCreateModal());
    document.getElementById('v2BkHideTestToggle')?.addEventListener('change', (e) => {
      state.hideTestData = Boolean(e.target.checked);
      state.pagination.currentPage = 1;
      applyFiltersAndRender();
      if (state.viewMode === 'customerWise') renderCustomerWiseBookings();
    });

    document.getElementById('v2BkViewModeTabs')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-bk-view-mode]');
      if (!btn) return;
      setViewMode(btn.getAttribute('data-bk-view-mode'));
    });

    document.getElementById('v2BkCustomerWiseWrap')?.addEventListener('click', (e) => {
      const editBtn = e.target.closest('[data-bk-cw-edit]');
      if (editBtn) {
        const bid = editBtn.getAttribute('data-bk-cw-edit');
        const raw = (state.rawCentralBookings || []).find(b => String(b.id) === String(bid));
        openEditBookingModal(raw || bid);
        return;
      }
      const redeemBtn = e.target.closest('[data-bk-cw-redeem]');
      if (redeemBtn) {
        const bid = redeemBtn.getAttribute('data-bk-cw-redeem');
        const raw = (state.rawCentralBookings || []).find(b => String(b.id) === String(bid));
        if (raw && raw.customer_id) openCreateAndRedeem(raw.customer_id, raw.id);
        return;
      }
      const cancelBtn = e.target.closest('[data-bk-cw-cancel]');
      if (cancelBtn) {
        const bid = cancelBtn.getAttribute('data-bk-cw-cancel');
        const raw = (state.rawCentralBookings || []).find(b => String(b.id) === String(bid));
        if (raw) openCancelCentralBooking(raw);
        return;
      }
      const createBtn = e.target.closest('[data-bk-cw-create]');
      if (createBtn) {
        openCreateModal(createBtn.getAttribute('data-bk-cw-create'));
        return;
      }
      const profileBtn = e.target.closest('[data-bk-cw-profile]');
      if (profileBtn) {
        const cid = profileBtn.getAttribute('data-bk-cw-profile');
        openCustomerQuickViewModal(cid);
        return;
      }
      const openJobBtn = e.target.closest('[data-bk-cw-open-job]');
      if (openJobBtn) {
        const jid = openJobBtn.getAttribute('data-bk-cw-open-job');
        openDetail(jid);
      }
    });

    document.getElementById('v2BkTableBody')?.addEventListener('click', (e) => {
      if (e.target.closest('#v2BkEmptyShowAllBtn')) {
        state.filters.datePreset = 'all';
        state.filters.status = 'all';
        const stEl = document.getElementById('v2BkFilterStatus');
        if (stEl) stEl.value = 'all';
        syncDateFilterUi();
        updateKpis();
        applyFiltersAndRender();
        return;
      }
      if (e.target.closest('#v2BkEmptyCustomerWiseBtn')) {
        setViewMode('customerWise');
      }
    });

    document.querySelectorAll('#v2BkKpiStrip .cwp-v2-bk-kpi-card').forEach(card => {
      card.addEventListener('click', () => {
        const kpi = card.getAttribute('data-kpi');
        if (kpi === 'total' || state.kpiFilter === kpi) {
          state.kpiFilter = null;
        } else {
          state.kpiFilter = kpi;
        }
        state.pagination.currentPage = 1;
        updateKpis();
        applyFiltersAndRender();
      });
    });

    const searchInput = document.getElementById('v2BkSearchInput');
    const searchClear = document.getElementById('v2BkSearchClear');
    let searchTimer = null;
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        if (searchClear) searchClear.classList.toggle('is-visible', Boolean(searchInput.value));
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          state.searchQuery = searchInput.value;
          state.pagination.currentPage = 1;
          applyFiltersAndRender();
        }, 160);
      });
    }
    if (searchClear && searchInput) {
      searchClear.addEventListener('click', () => {
        searchInput.value = '';
        searchClear.classList.remove('is-visible');
        state.searchQuery = '';
        state.pagination.currentPage = 1;
        applyFiltersAndRender();
      });
    }

    const bindFilter = (id, key) => {
      const el = document.getElementById(id);
      if (!el) return;
      el.addEventListener('change', () => {
        state.filters[key] = el.value;
        state.pagination.currentPage = 1;
        applyFiltersAndRender();
      });
    };
    bindFilter('v2BkFilterStatus', 'status');
    bindFilter('v2BkFilterRoute', 'route');

    const datePresetEl = document.getElementById('v2BkFilterDatePreset');
    const dateEl = document.getElementById('v2BkFilterDate');
    if (datePresetEl) {
      datePresetEl.addEventListener('change', () => {
        state.filters.datePreset = datePresetEl.value || 'action_needed';
        if (state.filters.datePreset === 'custom' && !state.filters.date) {
          state.filters.date = getTodayIso();
        }
        syncDateFilterUi();
        state.pagination.currentPage = 1;
        updateKpis();
        applyFiltersAndRender();
      });
    }
    if (dateEl) {
      dateEl.addEventListener('change', () => {
        state.filters.date = dateEl.value;
        state.pagination.currentPage = 1;
        updateKpis();
        applyFiltersAndRender();
      });
    }

    const closeAllMultiSelects = (exceptWrapId = null) => {
      ['v2BkFilterServiceWrap', 'v2BkFilterStaffWrap'].forEach(wrapId => {
        if (exceptWrapId && wrapId === exceptWrapId) return;
        const wrap = document.getElementById(wrapId);
        if (!wrap) return;
        const btn = wrap.querySelector('.cwp-v2-bk-ms-trigger');
        const panel = wrap.querySelector('.cwp-v2-bk-ms-panel');
        if (panel) panel.hidden = true;
        if (btn) btn.setAttribute('aria-expanded', 'false');
      });
    };

    const bindMultiSelect = (wrapId, panelId, listId, filterKey) => {
      const wrap = document.getElementById(wrapId);
      const btn = wrap?.querySelector('.cwp-v2-bk-ms-trigger');
      const panel = document.getElementById(panelId);
      const listEl = document.getElementById(listId);
      const clearBtn = wrap?.querySelector(`[data-ms-clear="${filterKey}"]`);
      if (!wrap || !btn || !panel || !listEl) return;

      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = panel.hidden;
        closeAllMultiSelects(willOpen ? wrapId : null);
        panel.hidden = !willOpen;
        btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      });

      panel.addEventListener('click', (e) => e.stopPropagation());

      listEl.addEventListener('change', () => {
        const checkedVals = Array.from(listEl.querySelectorAll('input[type="checkbox"]:checked'))
          .map(cb => String(cb.value));
        state.filters[filterKey] = checkedVals;
        syncMultiSelectUi(filterKey);
        state.pagination.currentPage = 1;
        if (filterKey === 'services') updateKpis();
        applyFiltersAndRender();
      });

      clearBtn?.addEventListener('click', () => {
        state.filters[filterKey] = [];
        syncMultiSelectUi(filterKey);
        state.pagination.currentPage = 1;
        if (filterKey === 'services') updateKpis();
        applyFiltersAndRender();
      });
    };

    bindMultiSelect('v2BkFilterServiceWrap', 'v2BkFilterServicePanel', 'v2BkFilterServiceList', 'services');
    bindMultiSelect('v2BkFilterStaffWrap', 'v2BkFilterStaffPanel', 'v2BkFilterStaffList', 'staffs');

    document.addEventListener('click', (e) => {
      if (!e.target.closest('.cwp-v2-bk-multiselect')) {
        closeAllMultiSelects();
      }
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeAllMultiSelects();
    });

    document.getElementById('v2BkResetFilters')?.addEventListener('click', () => {
      state.kpiFilter = null;
      state.searchQuery = '';
      state.filters = {
        status: 'all',
        services: [],
        datePreset: 'action_needed',
        date: getTodayIso(),
        staffs: [],
        route: 'all'
      };
      if (searchInput) searchInput.value = '';
      if (searchClear) searchClear.classList.remove('is-visible');
      ['v2BkFilterStatus', 'v2BkFilterRoute'].forEach(id => {
        const el = document.getElementById(id);
        if (el) el.value = 'all';
      });
      syncMultiSelectUi('services');
      syncMultiSelectUi('staffs');
      syncDateFilterUi();
      closeAllMultiSelects();
      state.pagination.currentPage = 1;
      updateKpis();
      applyFiltersAndRender();
    });

    document.getElementById('v2BkBulkAssignBtn')?.addEventListener('click', () => {
      openAssignModal(Array.from(state.checkedIds));
    });
    document.getElementById('v2BkBulkClearBtn')?.addEventListener('click', () => {
      state.checkedIds.clear();
      renderTable();
      updateBulkBar();
    });
  }

  function bindTableEvents() {
    document.querySelectorAll('#v2BkTable thead th.is-sortable').forEach(th => {
      th.addEventListener('click', () => {
        const col = th.getAttribute('data-sort-col');
        if (state.sort.column === col) {
          state.sort.direction = state.sort.direction === 'asc' ? 'desc' : 'asc';
        } else {
          state.sort.column = col;
          state.sort.direction = 'asc';
        }
        document.querySelectorAll('#v2BkTable thead th.is-sortable').forEach(h => {
          h.classList.toggle('is-sorted', h === th);
          const ic = h.querySelector('.cwp-v2-bk-sort-icon');
          if (ic) {
            ic.textContent = h === th ? (state.sort.direction === 'asc' ? 'arrow_upward' : 'arrow_downward') : 'unfold_more';
          }
        });
        applyFiltersAndRender();
      });
    });

    document.getElementById('v2BkSelectAll')?.addEventListener('change', (e) => {
      const checked = e.target.checked;
      const { currentPage, pageSize } = state.pagination;
      const pageItems = state.filteredBookings.slice((currentPage - 1) * pageSize, currentPage * pageSize);
      pageItems.forEach(b => {
        const id = b.id || b.jobId;
        if (checked) state.checkedIds.add(id);
        else state.checkedIds.delete(id);
      });
      renderTable();
      updateBulkBar();
    });

    const tbody = document.getElementById('v2BkTableBody');
    if (tbody) {
      tbody.addEventListener('change', (e) => {
        const cb = e.target.closest('.v2-bk-row-check');
        if (!cb) return;
        const jobId = cb.getAttribute('data-job-id');
        if (cb.checked) state.checkedIds.add(jobId);
        else state.checkedIds.delete(jobId);
        renderTable();
        updateBulkBar();
      });

      tbody.addEventListener('click', (e) => {
        const actBtn = e.target.closest('[data-bk-action]');
        if (actBtn) {
          const act = actBtn.getAttribute('data-bk-action');
          const jobId = actBtn.getAttribute('data-job-id');
          if (act === 'assign') openAssignModal([jobId]);
          else if (act === 'manage-route') openRoutePlanForBooking(actBtn.getAttribute('data-route-id'));
          else if (act === 'edit-booking') openEditBookingModal(jobId);
          else if (act === 'view') openDetail(jobId);
          else if (act === 'verify') {
            (async () => {
              try {
                await window.CWP_ADMIN_V2.api.withLoadingButton(actBtn, () => window.CWP_ADMIN_V2.api.request('verifySpecialJob', { jobId }));
                showToast('Booking verified & approved.', 'success');
                await loadData();
              } catch (err) {
                showToast(err.message || 'Verification failed.', 'error');
              }
            })();
          }
          else if (act === 'redeem-wash') {
            const targetBooking = state.allBookings.find(b => (b.id || b.jobId) === jobId);
            if (targetBooking && targetBooking.customerId) {
              openCreateAndRedeem(targetBooking.customerId, targetBooking.bookingId || targetBooking.id);
            }
          }
          return;
        }
        const row = e.target.closest('tr[data-job-id]');
        if (row) {
          openDetail(row.getAttribute('data-job-id'));
        }
      });
    }

    document.getElementById('v2BkPageSize')?.addEventListener('change', (e) => {
      state.pagination.pageSize = parseInt(e.target.value, 10) || 25;
      state.pagination.currentPage = 1;
      applyFiltersAndRender();
    });
    document.getElementById('v2BkPagePrev')?.addEventListener('click', () => {
      if (state.pagination.currentPage > 1) {
        state.pagination.currentPage -= 1;
        applyFiltersAndRender();
      }
    });
    document.getElementById('v2BkPageNext')?.addEventListener('click', () => {
      const totalPages = Math.max(1, Math.ceil(state.pagination.totalRecords / state.pagination.pageSize));
      if (state.pagination.currentPage < totalPages) {
        state.pagination.currentPage += 1;
        applyFiltersAndRender();
      }
    });
    document.getElementById('v2BkPageNumbers')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-bk-page]');
      if (!btn) return;
      state.pagination.currentPage = parseInt(btn.getAttribute('data-bk-page'), 10) || 1;
      applyFiltersAndRender();
    });
  }

  async function openRescheduleModal(jobId) {
    const b = state.allBookings.find(item => (item.id || item.jobId) === jobId) || null;
    if (!b) return;
    state.rescheduleJobId = jobId;
    const summaryEl = document.getElementById('v2BkReschedSummary');
    if (summaryEl) {
      summaryEl.textContent = `${b.customerName || 'Customer'} • ${b.serviceType || b.serviceCategory || 'Service'} (Current: ${formatDateDisplay(b.scheduledDate)})`;
    }
    const dateEl = document.getElementById('v2BkReschedDate');
    if (dateEl) dateEl.value = extractBookingDateIso(b.scheduledDate) || getTodayIso();
    const timeEl = document.getElementById('v2BkReschedTime');
    if (timeEl && b.scheduledTime && Array.from(timeEl.options).some(o => o.value === b.scheduledTime)) {
      timeEl.value = b.scheduledTime;
    }
    const reasonEl = document.getElementById('v2BkReschedReason');
    if (reasonEl) reasonEl.value = '';

    await ensureStaffLoaded();
    const staffSel = document.getElementById('v2BkReschedStaff');
    if (staffSel) {
      let opts = '<option value="__KEEP__">Keep Current Assignment</option><option value="">Leave Unassigned (Assign Later)</option>';
      (state.staffList || []).filter(s => isStaffActive(s) && staffHasCapability(s, b.serviceCategoryId || b.serviceCategory)).forEach(s => {
        const sid = s.staffCode || s.id;
        opts += `<option value="${escapeHtml(sid)}">${escapeHtml(s.name || sid)} (${escapeHtml(s.staffCode || '')})</option>`;
      });
      staffSel.innerHTML = opts;
      staffSel.value = '__KEEP__';
    }

    if (window.CWP_ADMIN_V2.overlay) {
      window.CWP_ADMIN_V2.overlay.open('v2ModalRescheduleBooking');
    }
  }

  async function submitRescheduleModal(e) {
    e.preventDefault();
    if (state.isSubmitting || !state.rescheduleJobId) return;
    const scheduledDate = document.getElementById('v2BkReschedDate')?.value || '';
    const scheduledTime = document.getElementById('v2BkReschedTime')?.value || null;
    const staffVal = document.getElementById('v2BkReschedStaff')?.value;
    const reason = document.getElementById('v2BkReschedReason')?.value.trim() || '';
    if (!scheduledDate || !reason) {
      showToast('Please provide a new date and reschedule reason.', 'warning');
      return;
    }
    const payload = { jobId: state.rescheduleJobId, scheduledDate, scheduledTime, reason };
    if (staffVal !== '__KEEP__') payload.staffId = staffVal || null;

    const btn = document.getElementById('v2BkReschedSubmitBtn');
    state.isSubmitting = true;
    try {
      await window.CWP_ADMIN_V2.api.withLoadingButton(btn, () => window.CWP_ADMIN_V2.api.request('rescheduleServiceJob', payload));
      showToast('Booking rescheduled & logged.', 'success');
      if (window.CWP_ADMIN_V2.overlay) window.CWP_ADMIN_V2.overlay.close('v2ModalRescheduleBooking');
      await loadData();
      openDetail(state.rescheduleJobId);
    } catch (err) {
      showToast(err.message || 'Reschedule failed.', 'error');
    } finally {
      state.isSubmitting = false;
    }
  }

  function bindDetailEvents() {
    document.getElementById('v2BkDetailActions')?.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-detail-act]');
      if (!btn) return;
      const act = btn.getAttribute('data-detail-act');
      const jobId = btn.getAttribute('data-job-id');
      if (act === 'close') { closeDetail(); return; }
      if (act === 'assign') openAssignModal([jobId]);
      else if (act === 'manage-route') openRoutePlanForBooking(btn.getAttribute('data-route-id'));
      else if (act === 'edit-booking') openEditBookingModal(jobId);
      else if (act === 'edit-parent-booking') {
        const parentId = btn.getAttribute('data-booking-id');
        const custId = btn.getAttribute('data-customer-id');
        if (parentId) openEditBookingModal(parentId, { customerId: custId });
      }
      else if (act === 'redeem-visit') {
        const targetBooking = state.allBookings.find(b => (b.id || b.jobId) === jobId);
        if (targetBooking && targetBooking.customerId) {
          openCreateAndRedeem(targetBooking.customerId, targetBooking.bookingId || targetBooking.id);
        }
      }
      else if (act === 'unassign') handleUnassignJob(jobId);
      else if (act === 'reschedule') openRescheduleModal(jobId);
      else if (act === 'cancel') openCancelModal(jobId);
      else if (act === 'fail') openFailModal(jobId);
      else if (act === 'manual-complete') {
        if (window.CWP_ADMIN_V2.specialJobs && typeof window.CWP_ADMIN_V2.specialJobs.openStatusModal === 'function') {
          window.CWP_ADMIN_V2.specialJobs.openStatusModal(jobId, 'admin_complete', () => loadData());
        } else {
          showToast('Use Other Cleaning Status to mark this job completed.', 'info');
        }
      }
      else if (act === 'verify') {
        try {
          await window.CWP_ADMIN_V2.api.withLoadingButton(btn, () => window.CWP_ADMIN_V2.api.request('verifySpecialJob', { jobId }));
          showToast('Booking verified & approved.', 'success');
          await loadData();
        } catch (err) {
          showToast(err.message || 'Verification failed.', 'error');
        }
      }
    });
  }

  function bindAssignModalEvents() {
    document.getElementById('v2BkAssignStaffSearch')?.addEventListener('input', () => {
      renderAssignStaffRoster();
    });

    document.getElementById('v2BkAssignStaffBody')?.addEventListener('click', (e) => {
      const row = e.target.closest('tr[data-staff-id]');
      if (!row) return;
      state.assignModal.selectedStaffId = row.getAttribute('data-staff-id');
      const errEl = document.getElementById('v2BkAssignError');
      if (errEl) {
        errEl.textContent = '';
        errEl.hidden = true;
      }
      renderAssignStaffRoster();
      updateAssignWarningBanner();
    });

    document.getElementById('v2BkAssignStaffBody')?.addEventListener('change', (e) => {
      const radio = e.target.closest('input[name="v2BkAssignStaffRadio"]');
      if (!radio) return;
      state.assignModal.selectedStaffId = radio.value;
      const errEl = document.getElementById('v2BkAssignError');
      if (errEl) {
        errEl.textContent = '';
        errEl.hidden = true;
      }
      renderAssignStaffRoster();
      updateAssignWarningBanner();
    });

    document.getElementById('v2BkAssignForm')?.addEventListener('submit', submitAssignModal);
  }

  function bindCreateModalEvents() {
    document.getElementById('v2BkCreateCustomerSearch')?.addEventListener('input', (e) => {
      const prevVal = document.getElementById('v2BkCreateCustomer')?.value || '';
      populateCreateCustomerSelect(e.target.value, '');
      const nextVal = document.getElementById('v2BkCreateCustomer')?.value || '';
      if (nextVal && nextVal !== prevVal) {
        loadBookingCustomerContext();
      }
    });
    document.getElementById('v2BkCreateCategory')?.addEventListener('change', onBookingCategoryChanged);
    document.getElementById('v2BkCreateCustomer')?.addEventListener('change', loadBookingCustomerContext);
    document.getElementById('v2BkCreateService')?.addEventListener('change', onBookingServiceChanged);
    document.getElementById('v2BkCreateVehicle')?.addEventListener('change', () => {
      const pkgSel = document.getElementById('v2BkCreatePackage');
      if (pkgSel && pkgSel.value) {
        const selectedEnt = (state.customerBookings || []).find(b => b.id === pkgSel.value);
        const nextVehId = document.getElementById('v2BkCreateVehicle')?.value || '';
        if (selectedEnt && selectedEnt.vehicle_id && String(selectedEnt.vehicle_id) !== String(nextVehId)) {
          pkgSel.value = '';
          syncBookingModalMode(false);
        }
      }
      renderActivePackagesAlert();
      onBookingCategoryChanged();
    });
    document.getElementById('v2BkCreatePanelCount')?.addEventListener('input', updateBookingCalculatedPrice);
    document.getElementById('v2BkCreatePanelCount')?.addEventListener('change', updateBookingCalculatedPrice);
    document.getElementById('v2BkCreatePackage')?.addEventListener('change', onBookingPackageChanged);
    document.getElementById('v2BkCreateMarkCompleted')?.addEventListener('change', syncManualCompleteUi);
    document.getElementById('v2BkActivePackagesAlert')?.addEventListener('click', (e) => {
      const useBtn = e.target.closest('[data-use-entitlement]');
      if (useBtn) {
        applyPackageEntitlement(useBtn.getAttribute('data-use-entitlement'));
        return;
      }
      const clearBtn = e.target.closest('[data-clear-entitlement]');
      if (clearBtn) {
        const pkgSel = document.getElementById('v2BkCreatePackage');
        if (pkgSel) {
          pkgSel.value = '';
          onBookingPackageChanged();
        }
      }
    });
    document.getElementById('v2BkCreateNextBtn')?.addEventListener('click', () => {
      const cur = state.createStep || 1;
      if (validateCreateStep(cur)) {
        setCreateWizardStep(cur + 1);
      }
    });
    document.getElementById('v2BkCreateBackBtn')?.addEventListener('click', () => {
      setCreateWizardStep(Math.max(1, (state.createStep || 1) - 1));
    });
    document.getElementById('v2BkCreateStepper')?.addEventListener('click', (e) => {
      const pill = e.target.closest('[data-bk-step-target]');
      if (!pill) return;
      const target = Number(pill.getAttribute('data-bk-step-target'));
      const cur = state.createStep || 1;
      if (target < cur) {
        setCreateWizardStep(target);
      } else if (target > cur) {
        for (let s = cur; s < target; s++) {
          if (!validateCreateStep(s)) return;
        }
        setCreateWizardStep(target);
      }
    });
    document.getElementById('v2BkQuickAddVehicleBtn')?.addEventListener('click', () => openQuickAddAssetModal('vehicle'));
    document.getElementById('v2BkQuickAddSolarBtn')?.addEventListener('click', () => openQuickAddAssetModal('solar'));
    document.getElementById('v2QuickAssetForm')?.addEventListener('submit', submitQuickAddAssetModal);
    document.getElementById('v2BkCreateForm')?.addEventListener('submit', submitCreateModal);
  }

  function openQuickAddAssetModal(mode = 'vehicle') {
    const customerId = document.getElementById('v2BkCreateCustomer')?.value || '';
    if (!customerId) {
      showToast('Please select a customer in Step 1 first.', 'warning');
      return;
    }
    const bookingLocSel = document.getElementById('v2BkCreateLocation');
    const validLocOpts = bookingLocSel
      ? Array.from(bookingLocSel.options).filter(o => Boolean(o.value))
      : [];
    if (!validLocOpts.length) {
      showToast('Please add a service location for this customer first.', 'warning');
      return;
    }

    const form = document.getElementById('v2QuickAssetForm');
    if (form) form.reset();

    const modeInput = document.getElementById('v2QuickAssetMode');
    if (modeInput) modeInput.value = mode;

    const locSel = document.getElementById('v2QuickAssetLocation');
    if (locSel) {
      locSel.innerHTML = validLocOpts
        .map(o => `<option value="${escapeHtml(o.value)}">${escapeHtml(o.textContent)}</option>`)
        .join('');
      if (bookingLocSel.value && Array.from(locSel.options).some(o => o.value === bookingLocSel.value)) {
        locSel.value = bookingLocSel.value;
      }
    }

    const isSolar = mode === 'solar';
    const vehFields = document.getElementById('v2QuickAssetVehicleFields');
    const solFields = document.getElementById('v2QuickAssetSolarFields');
    if (vehFields) vehFields.style.display = isSolar ? 'none' : 'flex';
    if (solFields) solFields.style.display = isSolar ? 'flex' : 'none';

    const regInp = document.getElementById('v2QuickAssetRegNo');
    const seaterSel = document.getElementById('v2QuickAssetSeater');
    const panelInp = document.getElementById('v2QuickAssetPanelCount');
    if (regInp) regInp.required = !isSolar;
    if (seaterSel) {
      seaterSel.required = !isSolar;
      seaterSel.value = '5_seater';
    }
    if (panelInp) {
      panelInp.required = isSolar;
      if (isSolar) {
        const curPanels = parseInt(document.getElementById('v2BkCreatePanelCount')?.value, 10);
        panelInp.value = String(!isNaN(curPanels) && curPanels > 0 ? curPanels : 10);
      }
    }

    const titleEl = document.getElementById('v2QuickAssetModalTitle');
    const submitBtn = document.getElementById('v2QuickAssetSubmitBtn');
    if (titleEl) titleEl.textContent = isSolar ? 'Add New Solar Installation' : 'Add New Vehicle';
    if (submitBtn) submitBtn.textContent = isSolar ? 'Save & Select Solar' : 'Save & Select Car';

    if (window.CWP_ADMIN_V2.overlay) {
      window.CWP_ADMIN_V2.overlay.open('v2ModalQuickAddAsset', {
        initialFocus: isSolar ? '#v2QuickAssetPanelCount' : '#v2QuickAssetRegNo'
      });
    }
  }

  async function submitQuickAddAssetModal(e) {
    e.preventDefault();
    const customerId = document.getElementById('v2BkCreateCustomer')?.value || '';
    const locationId = document.getElementById('v2QuickAssetLocation')?.value || '';
    const mode = document.getElementById('v2QuickAssetMode')?.value || 'vehicle';
    const submitBtn = document.getElementById('v2QuickAssetSubmitBtn');

    if (!customerId) {
      showToast('Customer selection is required.', 'warning');
      return;
    }
    if (!locationId) {
      showToast('Service location is required.', 'warning');
      return;
    }

    try {
      await window.CWP_ADMIN_V2.api.withLoadingButton(submitBtn, async () => {
        if (mode === 'solar') {
          const panelCount = parseInt(document.getElementById('v2QuickAssetPanelCount')?.value, 10);
          if (!Number.isInteger(panelCount) || panelCount <= 0) {
            throw new Error('Please enter a valid positive number of solar panels.');
          }
          const capRaw = document.getElementById('v2QuickAssetCapacityKw')?.value;
          const capacityKw = capRaw !== '' && capRaw != null ? Number(capRaw) : null;
          const roofType = (document.getElementById('v2QuickAssetRoofType')?.value || '').trim() || null;
          const notes = (document.getElementById('v2QuickAssetNotes')?.value || '').trim() || null;

          const res = await window.CWP_ADMIN_V2.api.request('saveSolarInstallation', {
            customerId,
            locationId,
            panelCount,
            capacityKw: Number.isFinite(capacityKw) && capacityKw > 0 ? capacityKw : null,
            roofType,
            notes
          });
          const sol = res?.solarInstallation || null;
          if (sol) {
            state.customerSolarInstallations = [sol, ...(state.customerSolarInstallations || [])];
            state.selectedSolarId = sol.id || null;
          }
          const bkPanelInp = document.getElementById('v2BkCreatePanelCount');
          if (bkPanelInp) {
            bkPanelInp.value = String(sol?.panel_count || panelCount);
            bkPanelInp.dataset.prefilledFromCustomer = 'true';
          }
          if (window.CWP_ADMIN_V2.overlay) {
            window.CWP_ADMIN_V2.overlay.close('v2ModalQuickAddAsset');
          }
          updateBookingCalculatedPrice();
          renderActivePackagesAlert();
          renderBookingEntitlements(state.customerBookings, document.getElementById('v2BkCreateService')?.value);
          showToast(`Solar installation (${sol?.panel_count || panelCount} panels) added and selected!`, 'success');
          return;
        }

        const registrationNo = (document.getElementById('v2QuickAssetRegNo')?.value || '').trim().toUpperCase();
        const seaterType = document.getElementById('v2QuickAssetSeater')?.value || '5_seater';
        const carModel = (document.getElementById('v2QuickAssetCarModel')?.value || '').trim() || null;
        const carColor = (document.getElementById('v2QuickAssetCarColor')?.value || '').trim() || null;
        if (!registrationNo) {
          throw new Error('Vehicle registration number is required.');
        }

        const res = await window.CWP_ADMIN_V2.api.request('saveVehicle', {
          customerId,
          locationId,
          registrationNo,
          seaterType,
          carModel,
          carColor
        });
        const v = res?.vehicle;
        if (!v || !v.id) {
          throw new Error('Vehicle saved but response was incomplete.');
        }

        const vehicleSel = document.getElementById('v2BkCreateVehicle');
        if (vehicleSel) {
          if (vehicleSel.disabled || !Array.from(vehicleSel.options).some(o => o.value)) {
            vehicleSel.innerHTML = '<option value="">Select vehicle…</option>';
          }
          const seater = v.seater_type || seaterType || '5_seater';
          const reg = v.registration_no || registrationNo;
          const brandModel = [v.car_brand, v.car_model].filter(Boolean).join(' ');
          const label = brandModel
            ? `${reg} (${brandModel} - ${seater === '5_plus_seater' ? '5+ Seater' : '5 Seater'})`
            : `${reg} (${seater === '5_plus_seater' ? '5+ Seater' : '5 Seater'})`;
          vehicleSel.insertAdjacentHTML(
            'beforeend',
            `<option value="${escapeHtml(v.id)}" data-seater="${escapeHtml(seater)}">${escapeHtml(label)}</option>`
          );
          vehicleSel.disabled = false;
          vehicleSel.value = v.id;
        }
        state.lastSelectedVehicleId = v.id;

        const pkgSel = document.getElementById('v2BkCreatePackage');
        if (pkgSel && pkgSel.value) {
          pkgSel.value = '';
          syncBookingModalMode(false);
        }

        if (window.CWP_ADMIN_V2.overlay) {
          window.CWP_ADMIN_V2.overlay.close('v2ModalQuickAddAsset');
        }
        onBookingCategoryChanged();
        showToast(`Vehicle ${v.registration_no || registrationNo} added and selected!`, 'success');
      });
    } catch (err) {
      showToast(err.message || 'Failed to save asset.', 'error');
    }
  }

  async function openDueConsumablesModal() {
    const container = document.getElementById('v2BkDueListContainer');
    const countEl = document.getElementById('v2BkDueSelectedCount');
    if (container) container.innerHTML = 'Loading due consumables…';
    if (countEl) countEl.textContent = '0 selected';
    if (window.CWP_ADMIN_V2.overlay) {
      window.CWP_ADMIN_V2.overlay.open('v2ModalDueConsumables');
    }
    try {
      await ensureStaffLoaded();
      const res = await window.CWP_ADMIN_V2.api.request('getDueConsumables', { daysAhead: 7, limit: 100 });
      const items = Array.isArray(res?.items) ? res.items : [];
      state.dueConsumables = items;
      if (!container) return;
      if (items.length === 0) {
        container.innerHTML = '<div style="text-align:center; padding:24px; color:#64748b;">All active package consumables are either scheduled or up to date.</div>';
        return;
      }
      const todayIso = getTodayIso();
      container.innerHTML = items.map((c, idx) => {
        const dueStr = c.next_due_date ? String(c.next_due_date).slice(0, 10) : todayIso;
        const isOverdue = dueStr < todayIso;
        const eligibleStaff = (state.staffList || []).filter(s => {
          if (!isStaffActive(s) || !staffHasCapability(s, c.service_category)) return false;
          const isSynthetic = /stf-mx0/i.test(`${s.id || ''} ${s.staffCode || ''} ${s.name || ''}`);
          if (isSynthetic && String(s.id) !== String(c.preferred_staff_id)) return false;
          return true;
        });
        const staffOpts = '<option value="">Unassigned</option>' + eligibleStaff.map(s => {
          const sid = s.staffCode || s.id;
          const sel = (c.preferred_staff_id && (String(s.id) === String(c.preferred_staff_id) || String(s.staffCode) === String(c.preferred_staff_code))) ? 'selected' : '';
          return `<option value="${escapeHtml(sid)}" ${sel}>${escapeHtml(s.name || sid)}</option>`;
        }).join('');
        return `
          <div style="display:flex; align-items:center; gap:12px; padding:10px 12px; border:1px solid #e2e8f0; border-radius:8px; background:#fff;" data-due-row="${escapeHtml(c.id)}">
            <input type="checkbox" class="v2-bk-due-check" data-due-id="${escapeHtml(c.id)}" ${idx < 10 ? 'checked' : ''} />
            <div style="flex:1; min-width:0;">
              <div style="font-weight:600; font-size:13px; color:#0f172a;">
                ${escapeHtml(c.customer_name || 'Customer')} · ${escapeHtml(c.service_name || c.service_category)}
                ${isOverdue ? '<span class="cwp-v2-badge is-danger" style="font-size:10px; margin-left:4px;">Overdue</span>' : ''}
              </div>
              <div style="font-size:11.5px; color:#64748b; margin-top:2px;">
                ${escapeHtml(c.package_name || 'Plan')} · ${escapeHtml(c.panel_count ? `${c.panel_count} Panels` : (c.registration_no || 'Vehicle'))} · Left: ${c.available_qty}/${c.total_qty} · Schedule: ${escapeHtml(c.frequency || 'one-time')}
              </div>
            </div>
            <input type="date" class="cwp-v2-input v2-bk-due-date" value="${escapeHtml(dueStr < todayIso ? todayIso : dueStr)}" style="width:136px; height:34px; font-size:12px;" />
            <select class="cwp-v2-select v2-bk-due-staff" style="width:165px; height:34px; font-size:12px;">${staffOpts}</select>
          </div>
        `;
      }).join('');
      const syncDueCount = () => {
        const checked = container.querySelectorAll('.v2-bk-due-check:checked').length;
        if (countEl) countEl.textContent = `${checked} selected`;
      };
      syncDueCount();
      container.onchange = syncDueCount;
    } catch (err) {
      if (container) container.innerHTML = `<div style="color:#dc2626;">Failed to load due consumables: ${escapeHtml(err.message)}</div>`;
    }
  }

  async function submitDueConsumablesBulk() {
    const container = document.getElementById('v2BkDueListContainer');
    const btn = document.getElementById('v2BkDueBulkSubmitBtn');
    if (!container || state.isSubmitting) return;
    const rows = Array.from(container.querySelectorAll('[data-due-row]'));
    const items = [];
    for (const row of rows) {
      const cb = row.querySelector('.v2-bk-due-check');
      if (!cb || !cb.checked) continue;
      items.push({
        consumableId: cb.getAttribute('data-due-id'),
        scheduledDate: row.querySelector('.v2-bk-due-date')?.value || getTodayIso(),
        staffId: row.querySelector('.v2-bk-due-staff')?.value || null
      });
    }
    if (items.length === 0) {
      showToast('Select at least one due consumable to schedule.', 'warning');
      return;
    }
    state.isSubmitting = true;
    try {
      const res = await window.CWP_ADMIN_V2.api.withLoadingButton(btn, () =>
        window.CWP_ADMIN_V2.api.request('bulkScheduleConsumables', { items })
      );
      showToast(`Scheduled ${res.createdCount || items.length} visit(s)!`, 'success');
      if (window.CWP_ADMIN_V2.overlay) window.CWP_ADMIN_V2.overlay.close('v2ModalDueConsumables');
      await loadData();
    } catch (err) {
      showToast(err.message || 'Bulk schedule failed.', 'error');
    } finally {
      state.isSubmitting = false;
    }
  }

  // -------------------------------------------------------------------------
  // EDIT CENTRAL BOOKING MODAL (AMC <-> ONE-TIME, VISITS, PRICING & DATES)
  // -------------------------------------------------------------------------
  async function loadEditBookingCatalogs() {
    await Promise.all([
      loadSeeServicesForBooking(false),
      ensureStaffLoaded(),
      (async () => {
        if (Array.isArray(state.solarTiers) && state.solarTiers.length > 0) return;
        try {
          const res = await window.CWP_ADMIN_V2.api.request('getSolarPricingTiers', {});
          const tiers = Array.isArray(res) ? res : (res?.tiers || []);
          state.solarTiers = tiers.filter(t => t && t.is_active !== false);
        } catch (_e) {
          state.solarTiers = [];
        }
      })()
    ]);
  }

  function calculateSolarTierPriceLocal(panelCount, isAmc, visitCount) {
    const panels = Math.max(1, parseInt(panelCount, 10) || 1);
    const visits = Math.max(1, parseInt(visitCount, 10) || 1);
    const tiers = (state.solarTiers || []).filter(t =>
      Number(t.min_panels) <= panels && (t.max_panels === null || t.max_panels === undefined || Number(t.max_panels) >= panels)
    ).sort((a, b) => Number(a.min_panels) - Number(b.min_panels));
    const tier = tiers[0] || null;
    if (tier) {
      const perPanel = Number(tier.per_panel_rate || 0);
      const floor = isAmc ? Number(tier.min_billing_amc || 0) : Number(tier.min_billing_onetime || 0);
      const perVisit = Math.max(floor, panels * perPanel);
      return {
        perVisit,
        total: perVisit * visits,
        tierName: tier.tier_name,
        perPanel,
        floor
      };
    }
    // Fallback matching v2-bookings default solar bracket
    let fallbackPerVisit = 600;
    if (panels <= 15) fallbackPerVisit = Math.max(isAmc ? 500 : 600, panels * 60);
    else if (panels <= 30) fallbackPerVisit = Math.max(isAmc ? 499 : 600, panels * 35);
    else if (panels <= 50) fallbackPerVisit = Math.max(800, panels * 50);
    else if (panels <= 100) fallbackPerVisit = Math.max(1199, panels * 25);
    else fallbackPerVisit = Math.max(800, panels * 45);
    return {
      perVisit: fallbackPerVisit,
      total: fallbackPerVisit * visits,
      tierName: 'Standard Tier',
      perPanel: null,
      floor: null
    };
  }

  function computeSuggestedEditBookingPrice(autoApplyAmount = false) {
    const b = state.editBookingModal.booking;
    if (!b) return;
    const mode = state.editBookingModal.mode;
    const freq = document.getElementById('v2BkEditFrequency')?.value || 'one_time';
    const totalCount = Math.max(0, parseInt(document.getElementById('v2BkEditTotalCount')?.value, 10) || 0);
    const amountEl = document.getElementById('v2BkEditTotalAmount');
    const hintEl = document.getElementById('v2BkEditPriceHint');

    let suggested = null;
    let hintText = '';

    if (b.asset_type === 'solar') {
      const panels = Number(b.panel_count || 0);
      const isAmc = mode === 'package' && freq !== 'one_time';
      if (panels > 0) {
        const quote = calculateSolarTierPriceLocal(panels, isAmc, Math.max(1, totalCount));
        suggested = quote.total;
        hintText = `${panels} panels · ₹${quote.perVisit.toLocaleString('en-IN')}/visit × ${Math.max(1, totalCount)} = ₹${quote.total.toLocaleString('en-IN')}`;
      }
    } else {
      const is5Plus = b.seater_type === '5_plus_seater';
      if (mode === 'package') {
        const pkgId = document.getElementById('v2BkEditPackageId')?.value;
        const pkg = (state.seePackages || []).find(p => String(p.id) === String(pkgId));
        if (pkg && pkg.price_5_seater !== null && pkg.price_5_seater !== undefined) {
          suggested = is5Plus ? Number(pkg.price_5_plus_seater ?? pkg.price_5_seater) : Number(pkg.price_5_seater);
          hintText = `${pkg.name} (${is5Plus ? '5+ Seater' : '5 Seater'}) = ₹${suggested.toLocaleString('en-IN')}`;
        }
      } else {
        const svcId = document.getElementById('v2BkEditServiceId')?.value;
        const svc = (state.seeServices || []).find(s => String(s.id) === String(svcId));
        if (svc && svc.price_5_seater !== null && svc.price_5_seater !== undefined) {
          const perVisit = is5Plus ? Number(svc.price_5_plus_seater ?? svc.price_5_seater) : Number(svc.price_5_seater);
          suggested = perVisit * Math.max(1, totalCount);
          hintText = `${svc.name}: ₹${perVisit.toLocaleString('en-IN')} × ${Math.max(1, totalCount)} = ₹${suggested.toLocaleString('en-IN')}`;
        }
      }
    }

    if (hintEl) hintEl.textContent = hintText || 'Enter agreed total amount for this booking';
    if (autoApplyAmount && amountEl && suggested !== null && Number.isFinite(suggested)) {
      amountEl.value = String(suggested);
    }
    return suggested;
  }

  function syncEditBookingRemainingPreview() {
    const previewEl = document.getElementById('v2BkEditRemainingPreview');
    const totalEl = document.getElementById('v2BkEditTotalCount');
    if (!previewEl || !totalEl) return;
    const used = Number(state.editBookingModal.usedCount || 0);
    const total = Math.max(0, parseInt(totalEl.value, 10) || 0);
    const rem = Math.max(0, total - used);
    if (total < used) {
      previewEl.style.color = '#dc2626';
      previewEl.textContent = `Used/scheduled (${used}) exceeds Total (${total})`;
    } else {
      previewEl.style.color = rem === 0 ? '#15803d' : '#0369a1';
      previewEl.textContent = `Used: ${used} · Remaining: ${rem}${rem === 0 && total > 0 ? ' (All done)' : ''}`;
    }
  }

  function syncEditBookingModeUi(mode, applyDefaults = false) {
    state.editBookingModal.mode = mode === 'one_time' ? 'one_time' : 'package';
    const isOneTime = state.editBookingModal.mode === 'one_time';

    document.querySelectorAll('#v2BkEditModeToggle .cwp-v2-bk-edit-mode-btn').forEach(btn => {
      btn.classList.toggle('is-active', btn.getAttribute('data-bk-edit-mode') === state.editBookingModal.mode);
    });

    const pkgField = document.getElementById('v2BkEditPackageField');
    const svcField = document.getElementById('v2BkEditServiceField');
    const pkgSel = document.getElementById('v2BkEditPackageId');
    const svcSel = document.getElementById('v2BkEditServiceId');
    const freqSel = document.getElementById('v2BkEditFrequency');
    const totalEl = document.getElementById('v2BkEditTotalCount');
    const startEl = document.getElementById('v2BkEditStartDate');
    const endEl = document.getElementById('v2BkEditEndDate');
    const reasonEl = document.getElementById('v2BkEditReason');

    if (pkgField) pkgField.style.display = isOneTime ? 'none' : '';
    if (svcField) svcField.style.display = isOneTime ? '' : 'none';
    if (pkgSel) pkgSel.required = !isOneTime;
    if (svcSel) svcSel.required = isOneTime;

    if (applyDefaults) {
      const used = Number(state.editBookingModal.usedCount || 0);
      if (isOneTime) {
        if (svcSel && !svcSel.value && svcSel.options.length > 1) {
          svcSel.selectedIndex = 1;
        }
        if (freqSel) freqSel.value = 'one_time';
        if (totalEl) totalEl.value = String(Math.max(1, used));
        if (startEl && startEl.value && endEl) {
          const startIso = startEl.value;
          const baseEnd = used >= 1 ? getTodayIso() : shiftDateIso(startIso, 30);
          endEl.value = baseEnd >= startIso ? baseEnd : startIso;
        }
        if (reasonEl && !reasonEl.value.trim()) {
          reasonEl.value = 'Converted from AMC / Package to One-Time Cleaning';
        }
        computeSuggestedEditBookingPrice(true);
      } else {
        if (pkgSel && !pkgSel.value && pkgSel.options.length > 1) {
          pkgSel.selectedIndex = 1;
        }
        const pkg = (state.seePackages || []).find(p => String(p.id) === String(pkgSel?.value));
        if (pkg) {
          const items = Array.isArray(pkg.items) ? pkg.items : [];
          const nonDccQty = items.filter(i => i.service_category !== 'dcc').reduce((acc, i) => acc + Number(i.quantity || 1), 0);
          const rawItemFreq = items[0]?.frequency || (pkg.includes_dcc ? 'daily' : 'one_time');
          const itemFreq = (!pkg.includes_dcc && (rawItemFreq === 'daily' || rawItemFreq === 'alternate')) ? 'one_time' : rawItemFreq;
          if (freqSel && itemFreq) freqSel.value = itemFreq;
          if (totalEl) totalEl.value = String(Math.max(used, nonDccQty > 0 ? nonDccQty : 30));
          if (startEl && startEl.value && endEl && pkg.validity_days) {
            endEl.value = shiftDateIso(startEl.value, Number(pkg.validity_days));
          }
        }
        computeSuggestedEditBookingPrice(true);
      }
    } else {
      computeSuggestedEditBookingPrice(false);
    }
    syncEditBookingRemainingPreview();
  }

  async function openEditBookingModal(bookingOrId, opts = {}) {
    let b = (bookingOrId && typeof bookingOrId === 'object') ? bookingOrId : null;
    const bookingId = b ? b.id : String(bookingOrId || '').trim();
    if (!bookingId) return;

    // If passed an adapted object from v2-bookings, unwrap or fetch fresh row from API
    if (b && b._rawCentralBooking) b = b._rawCentralBooking;
    if (!b || !b.customer_id) {
      const cached = state.allBookings.find(item => String(item.bookingId || item.id) === bookingId);
      if (cached && cached._rawCentralBooking) b = cached._rawCentralBooking;
    }

    try {
      await loadEditBookingCatalogs();
      if (!b || !b.customer_id) {
        const res = await window.CWP_ADMIN_V2.api.request('getBookings', {
          customerId: opts.customerId || undefined
        });
        const list = Array.isArray(res?.bookings) ? res.bookings : [];
        b = list.find(item => String(item.id) === bookingId) || b;
      }
      if (!b) {
        showToast('Booking details not found.', 'error');
        return;
      }

      let locations = [];
      if (b.customer_id && state.customerMap[b.customer_id]) {
        try {
          const profRes = await window.CWP_ADMIN_V2.api.request('getCustomerProfile', { customerId: b.customer_id });
          const profile = (profRes && profRes.profile) ? profRes.profile : (profRes || {});
          locations = (profile.addresses || profile.locations || []).filter(l => l.is_active !== false);
        } catch (_e) {
          locations = [];
        }
      }

      const usedCount = Math.max(0, Number(b.total_count ?? 0) - Number(b.remaining_count ?? 0));
      state.editBookingModal = {
        booking: b,
        mode: b.package_id ? 'package' : 'one_time',
        usedCount,
        locations,
        onSaved: typeof opts.onSaved === 'function' ? opts.onSaved : null
      };

      const errEl = document.getElementById('v2BkEditError');
      if (errEl) { errEl.textContent = ''; errEl.hidden = true; }

      document.getElementById('v2BkEditId').value = b.id;
      const custName = b.customer_name || opts.customer?.customerName || opts.customer?.name || 'Customer';
      const assetDesc = b.asset_type === 'solar'
        ? `${b.panel_count || '?'} Solar Panels`
        : (b.registration_no ? `Vehicle ${b.registration_no}` : 'Vehicle');
      const curPlan = b.package_name || b.service_name || 'Booking';

      const subEl = document.getElementById('v2BkEditSubtitle');
      if (subEl) subEl.textContent = `${custName} • ${assetDesc}`;

      const ctxEl = document.getElementById('v2BkEditContextBanner');
      if (ctxEl) {
        ctxEl.innerHTML = `
          <div class="cwp-v2-bk-edit-context-top">
            <strong style="font-size:13px; color:#0f172a;">Current Plan: ${escapeHtml(curPlan)}</strong>
            <span class="cwp-v2-badge ${b.status === 'active' ? 'cwp-v2-badge-success' : 'cwp-v2-badge-neutral'}" style="font-size:10.5px;">${escapeHtml(b.status || 'active')}</span>
          </div>
          <div class="cwp-v2-bk-edit-context-stats">
            <span>Asset: <strong>${escapeHtml(assetDesc)}</strong></span>
            <span>Used: <strong>${usedCount} / ${Number(b.total_count ?? 0)}</strong></span>
            <span>Remaining: <strong>${Number(b.remaining_count ?? 0)}</strong></span>
            <span>Billed: <strong>₹${Number(b.total_amount || 0).toLocaleString('en-IN')}</strong> (${escapeHtml(b.payment_status || 'unpaid')})</span>
          </div>
        `;
      }

      // Populate compatible packages & services
      const isSolar = b.asset_type === 'solar';
      const resolvedCat = String(b.resolved_category || b.service_category || '').toLowerCase();
      const pkgSel = document.getElementById('v2BkEditPackageId');
      if (pkgSel) {
        let compatPkgs = (state.seePackages || []).filter(p => {
          if (!p) return false;
          if (String(p.id) === String(b.package_id)) return true;
          if (p.is_active === false) return false;
          return isSolar ? Boolean(p.includes_solar) : Boolean(p.includes_car && !p.includes_solar);
        });
        if (compatPkgs.length === 0) {
          compatPkgs = (state.seePackages || []).filter(p => p && p.is_active !== false);
        }
        if (b.package_id && !compatPkgs.some(p => String(p.id) === String(b.package_id))) {
          compatPkgs = [{ id: b.package_id, name: b.package_name || b.package_id, validity_days: b.validity_days || 30 }, ...compatPkgs];
        }
        pkgSel.innerHTML = '<option value="">Select package…</option>' + compatPkgs.map(p =>
          `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)} (${p.validity_days || 30}d)</option>`
        ).join('');
        if (b.package_id) pkgSel.value = b.package_id;
      }

      const svcSel = document.getElementById('v2BkEditServiceId');
      if (svcSel) {
        const compatSvcs = (state.seeServices || []).filter(s => {
          if (!s) return false;
          if (String(s.id) === String(b.service_id)) return true;
          if (s.is_active === false) return false;
          return isSolar ? s.category === 'solar' : s.category !== 'solar';
        });
        svcSel.innerHTML = '<option value="">Select service…</option>' + compatSvcs.map(s =>
          `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)} (${escapeHtml(s.category)})</option>`
        ).join('');
        if (b.service_id) {
          svcSel.value = b.service_id;
        } else if (isSolar && compatSvcs.length > 0) {
          svcSel.value = compatSvcs[0].id;
        }
      }

      const freqSel = document.getElementById('v2BkEditFrequency');
      if (freqSel) freqSel.value = b.frequency || 'one_time';

      const totalCountEl = document.getElementById('v2BkEditTotalCount');
      if (totalCountEl) {
        totalCountEl.min = isSolar || resolvedCat !== 'dcc' ? String(usedCount) : '0';
        totalCountEl.value = String(Number(b.total_count ?? 1));
      }

      const amountEl = document.getElementById('v2BkEditTotalAmount');
      if (amountEl) amountEl.value = String(Number(b.total_amount ?? 0));

      const payEl = document.getElementById('v2BkEditPaymentStatus');
      if (payEl) payEl.value = b.payment_status || 'unpaid';

      const startEl = document.getElementById('v2BkEditStartDate');
      if (startEl) startEl.value = extractBookingDateIso(b.start_date) || getTodayIso();

      const endEl = document.getElementById('v2BkEditEndDate');
      if (endEl) endEl.value = extractBookingDateIso(b.end_date) || '';

      const statusEl = document.getElementById('v2BkEditStatus');
      if (statusEl) statusEl.value = b.status || 'active';

      const locSel = document.getElementById('v2BkEditLocationId');
      if (locSel) {
        if (locations.length > 0) {
          locSel.innerHTML = locations.map(l => {
            const lbl = l.label || (l.is_primary ? 'Home' : 'Address');
            return `<option value="${escapeHtml(l.id)}">${escapeHtml(lbl)} — ${escapeHtml(l.address_text || '')}</option>`;
          }).join('');
          if (b.location_id) locSel.value = b.location_id;
        } else {
          locSel.innerHTML = `<option value="${escapeHtml(b.location_id || '')}">${escapeHtml(b.address_text || 'Primary Location')}</option>`;
        }
      }

      const isDcc = !isSolar && (resolvedCat === 'dcc' || b.frequency === 'daily' || b.frequency === 'alternate');
      const staffField = document.getElementById('v2BkEditStaffField');
      const staffSel = document.getElementById('v2BkEditStaffId');
      if (staffField) staffField.style.display = isDcc ? '' : 'none';
      if (staffSel && isDcc) {
        const dccStaff = (state.staffList || []).filter(s => isStaffActive(s) && staffHasCapability(s, 'daily_car_cleaning'));
        staffSel.innerHTML = '<option value="">Unassigned</option>' + dccStaff.map(s =>
          `<option value="${escapeHtml(s.id)}">${escapeHtml(s.name)} (${escapeHtml(s.staffCode || s.staff_code || '')})</option>`
        ).join('');
        staffSel.value = b.assigned_dcc_staff_id || '';
      }

      const reasonEl = document.getElementById('v2BkEditReason');
      if (reasonEl) reasonEl.value = '';
      const notesEl = document.getElementById('v2BkEditNotes');
      if (notesEl) notesEl.value = b.notes || '';

      const cancelBtn = document.getElementById('v2BkEditCancelBookingBtn');
      if (cancelBtn) {
        cancelBtn.style.display = b.status === 'active' ? '' : 'none';
      }

      syncEditBookingModeUi(b.package_id ? 'package' : 'one_time', false);

      if (window.CWP_ADMIN_V2.overlay) {
        window.CWP_ADMIN_V2.overlay.open('v2ModalEditBooking');
      }
    } catch (err) {
      showToast(`Could not open booking editor: ${err.message}`, 'error');
    }
  }

  async function submitEditBookingModal(e) {
    e.preventDefault();
    if (state.isSubmitting) return;
    const b = state.editBookingModal.booking;
    if (!b || !b.id) return;

    const errEl = document.getElementById('v2BkEditError');
    const showEditErr = (msg) => {
      if (errEl) { errEl.textContent = msg; errEl.hidden = false; }
      showToast(msg, 'warning');
    };
    if (errEl) { errEl.textContent = ''; errEl.hidden = true; }

    const mode = state.editBookingModal.mode;
    const isOneTime = mode === 'one_time';
    const packageId = isOneTime ? null : (document.getElementById('v2BkEditPackageId')?.value || null);
    const serviceId = isOneTime ? (document.getElementById('v2BkEditServiceId')?.value || null) : null;
    const frequency = document.getElementById('v2BkEditFrequency')?.value || 'one_time';
    const totalCount = parseInt(document.getElementById('v2BkEditTotalCount')?.value, 10);
    const totalAmount = Number(document.getElementById('v2BkEditTotalAmount')?.value);
    const paymentStatus = document.getElementById('v2BkEditPaymentStatus')?.value || 'unpaid';
    const startDate = document.getElementById('v2BkEditStartDate')?.value || '';
    const endDate = document.getElementById('v2BkEditEndDate')?.value || null;
    const status = document.getElementById('v2BkEditStatus')?.value || 'active';
    const locationId = document.getElementById('v2BkEditLocationId')?.value || null;
    const reason = (document.getElementById('v2BkEditReason')?.value || '').trim();
    const notes = (document.getElementById('v2BkEditNotes')?.value || '').trim();

    if (!isOneTime && !packageId) return showEditErr('Please select a Package / Plan.');
    if (isOneTime && !serviceId) return showEditErr('Please select a Single Service.');
    if (!Number.isInteger(totalCount) || totalCount < 0) return showEditErr('Total visits must be a valid non-negative integer.');
    if (totalCount < state.editBookingModal.usedCount) {
      return showEditErr(`Total visits (${totalCount}) cannot be less than already used/scheduled visits (${state.editBookingModal.usedCount}).`);
    }
    if (!Number.isFinite(totalAmount) || totalAmount < 0) return showEditErr('Total amount must be 0 or greater.');
    if (!startDate) return showEditErr('Start date is required.');
    if (endDate && endDate < startDate) return showEditErr('End date cannot be earlier than start date.');

    const payload = {
      id: b.id,
      packageId,
      serviceId,
      frequency,
      totalCount,
      totalAmount,
      startDate,
      endDate: endDate || null,
      status,
      notes: notes || null,
      reason: reason || (isOneTime && b.package_id ? 'Converted from AMC / Package to One-Time Cleaning' : 'Edited booking details')
    };
    const origPayStatus = String(b.payment_status || 'unpaid').toLowerCase();
    if (paymentStatus && paymentStatus !== origPayStatus) {
      payload.paymentStatus = paymentStatus;
    }
    if (locationId) payload.locationId = locationId;

    const staffField = document.getElementById('v2BkEditStaffField');
    if (staffField && staffField.style.display !== 'none') {
      const nextStaffId = document.getElementById('v2BkEditStaffId')?.value || null;
      if ((nextStaffId || null) !== (b.assigned_dcc_staff_id || null)) {
        payload.assignedDccStaffId = nextStaffId;
      }
    }

    const submitBtn = document.getElementById('v2BkEditSubmitBtn');
    state.isSubmitting = true;
    try {
      await window.CWP_ADMIN_V2.api.withLoadingButton(submitBtn, async () => {
        const res = await window.CWP_ADMIN_V2.api.request('updateBooking', payload);
        showToast('Booking updated successfully!', 'success');
        if (window.CWP_ADMIN_V2.overlay) {
          window.CWP_ADMIN_V2.overlay.close('v2ModalEditBooking');
        }
        if (state.hasLoadedOnce) {
          await loadData();
        }
        if (typeof state.editBookingModal.onSaved === 'function') {
          const cb = state.editBookingModal.onSaved;
          state.editBookingModal.onSaved = null;
          await cb(res?.booking || null);
        }
      });
    } catch (err) {
      const msg = err.message || 'Failed to update booking.';
      showEditErr(msg);
      showToast(msg, 'error');
    } finally {
      state.isSubmitting = false;
    }
  }

  function bindEditBookingModalEvents() {
    document.getElementById('v2BkEditModeToggle')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-bk-edit-mode]');
      if (!btn) return;
      syncEditBookingModeUi(btn.getAttribute('data-bk-edit-mode'), true);
    });
    document.getElementById('v2BkEditPackageId')?.addEventListener('change', () => {
      const pkgId = document.getElementById('v2BkEditPackageId')?.value;
      const pkg = (state.seePackages || []).find(p => String(p.id) === String(pkgId));
      if (pkg) {
        const items = Array.isArray(pkg.items) ? pkg.items : [];
        const nonDccQty = items.filter(i => i.service_category !== 'dcc').reduce((acc, i) => acc + Number(i.quantity || 1), 0);
        const itemFreq = items[0]?.frequency || (pkg.includes_dcc ? 'daily' : 'monthly');
        const freqSel = document.getElementById('v2BkEditFrequency');
        const totalEl = document.getElementById('v2BkEditTotalCount');
        const startEl = document.getElementById('v2BkEditStartDate');
        const endEl = document.getElementById('v2BkEditEndDate');
        if (freqSel && itemFreq) freqSel.value = itemFreq;
        if (totalEl) totalEl.value = String(Math.max(state.editBookingModal.usedCount, nonDccQty > 0 ? nonDccQty : 30));
        if (startEl && startEl.value && endEl && pkg.validity_days) {
          endEl.value = shiftDateIso(startEl.value, Number(pkg.validity_days));
        }
      }
      computeSuggestedEditBookingPrice(true);
      syncEditBookingRemainingPreview();
    });
    document.getElementById('v2BkEditServiceId')?.addEventListener('change', () => {
      computeSuggestedEditBookingPrice(true);
    });
    document.getElementById('v2BkEditFrequency')?.addEventListener('change', () => {
      computeSuggestedEditBookingPrice(false);
    });
    document.getElementById('v2BkEditTotalCount')?.addEventListener('input', () => {
      syncEditBookingRemainingPreview();
      computeSuggestedEditBookingPrice(false);
    });
    document.getElementById('v2BkEditRecalcPriceBtn')?.addEventListener('click', () => {
      const suggested = computeSuggestedEditBookingPrice(true);
      if (suggested !== null && Number.isFinite(suggested)) {
        showToast(`Suggested amount applied: ₹${suggested.toLocaleString('en-IN')}`, 'info');
      } else {
        showToast('No automatic tier rate available for this service; enter amount manually.', 'info');
      }
    });
    document.getElementById('v2BkEditCancelBookingBtn')?.addEventListener('click', () => {
      const b = state.editBookingModal.booking;
      const onSaved = state.editBookingModal.onSaved;
      if (!b) return;
      if (window.CWP_ADMIN_V2.overlay) {
        window.CWP_ADMIN_V2.overlay.close('v2ModalEditBooking');
      }
      openCancelCentralBooking(b, { onSaved });
    });
    document.getElementById('v2BkEditForm')?.addEventListener('submit', submitEditBookingModal);
  }

  function bindCancelFailModalEvents() {
    document.getElementById('v2BkBtnDueConsumables')?.addEventListener('click', openDueConsumablesModal);
    document.getElementById('v2BkDueBulkSubmitBtn')?.addEventListener('click', submitDueConsumablesBulk);
    document.getElementById('v2BkReschedForm')?.addEventListener('submit', submitRescheduleModal);
    document.getElementById('v2BkCancelForm')?.addEventListener('submit', submitCancelModal);
    document.getElementById('v2BkFailForm')?.addEventListener('submit', submitFailModal);

    document.getElementById('v2BkCancelReasonChips')?.addEventListener('click', (e) => {
      const chip = e.target.closest('[data-cancel-reason]');
      if (!chip) return;
      const reason = chip.getAttribute('data-cancel-reason') || '';
      const input = document.getElementById('v2BkCancelReason');
      if (input) input.value = reason;
      document.querySelectorAll('#v2BkCancelReasonChips .cwp-v2-bk-reason-chip').forEach(c => {
        c.classList.toggle('is-active', c === chip);
      });
      if (/denied/i.test(reason)) {
        syncCancelSettlementUi('payment_denied');
      }
    });

    document.getElementById('v2BkCancelSettleOptions')?.addEventListener('change', (e) => {
      const radio = e.target.closest('input[name="v2BkCancelSettleMode"]');
      if (!radio) return;
      syncCancelSettlementUi(radio.value);
    });
  }

  async function openCustomerQuickViewModal(customerId) {
    const cid = String(customerId || '').trim();
    if (!cid) return;

    const titleEl = document.getElementById('v2BkCustQuickTitle');
    const subEl = document.getElementById('v2BkCustQuickSubtitle');
    const bodyEl = document.getElementById('v2BkCustQuickBody');
    const createBtn = document.getElementById('v2BkCustQuickCreateBtn');
    const openFullBtn = document.getElementById('v2BkCustQuickOpenFullBtn');
    if (!bodyEl) return;

    const cached = state.customerMap[cid] || null;
    const custCentralBookings = (state.rawCentralBookings || []).filter(b => String(b.customer_id) === cid);
    const custOneOffJobs = (state.allBookings || []).filter(b => String(b.customerId) === cid && !b.isCentralBooking && !b.bookingId);
    const custBookings = [
      ...custCentralBookings.map(b => ({
        title: b.package_name || b.service_name || 'Booking',
        date: b.start_date,
        usage: b.total_count > 0 ? `${Number(b.remaining_count ?? 0)}/${Number(b.total_count)} left` : '',
        status: b.status || 'active'
      })),
      ...custOneOffJobs.map(j => ({
        title: j.serviceType || j.serviceCategory || 'Service Visit',
        date: j.scheduledDate,
        usage: j.scheduledTime || '',
        status: normalizeStatus(j.status, j.staffId, j.staffName)
      }))
    ];
    const firstBk = custCentralBookings[0] || (state.allBookings || []).find(b => String(b.customerId) === cid) || null;
    const fallbackName = cached?.name || cached?.customerName || firstBk?.customer_name || firstBk?.customerName || 'Customer';
    const fallbackPhone = cached?.phone || cached?.customerPhone || firstBk?.customer_phone || firstBk?.customerPhone || '';

    if (titleEl) titleEl.textContent = fallbackName;
    if (subEl) subEl.textContent = [cached?.customer_code || cached?.customerCode || cid, fallbackPhone].filter(Boolean).join(' • ') || 'Customer Overview';
    bodyEl.innerHTML = '<div style="padding:24px; text-align:center; color:#64748b; font-size:13px;">Loading customer details…</div>';

    if (createBtn) {
      createBtn.onclick = () => {
        if (window.CWP_ADMIN_V2.overlay) window.CWP_ADMIN_V2.overlay.close('v2ModalBkCustomerQuickView');
        openCreateModal(cid);
      };
    }
    if (openFullBtn) {
      openFullBtn.onclick = () => {
        if (window.CWP_ADMIN_V2.overlay) window.CWP_ADMIN_V2.overlay.close('v2ModalBkCustomerQuickView');
        if (window.CWP_ADMIN_V2.shell && typeof window.CWP_ADMIN_V2.shell.navigateTo === 'function') {
          window.CWP_ADMIN_V2.shell.navigateTo('records');
        }
        if (window.CWP_ADMIN_V2.customers && typeof window.CWP_ADMIN_V2.customers.selectCustomer === 'function') {
          window.CWP_ADMIN_V2.customers.selectCustomer(cid);
        }
      };
    }

    if (window.CWP_ADMIN_V2.overlay) {
      window.CWP_ADMIN_V2.overlay.open('v2ModalBkCustomerQuickView');
    }

    let profile = null;
    if (cached) {
      try {
        const res = await window.CWP_ADMIN_V2.api.request('getCustomerProfile', { customerId: cid });
        profile = (res && res.profile) ? res.profile : (res || null);
      } catch (_e) {
        profile = null;
      }
    }

    const cust = profile?.customer || cached || {};
    const name = cust.name || cust.customerName || fallbackName;
    const phone = cust.phone || cust.customerPhone || fallbackPhone || '—';
    const code = cust.customer_code || cust.customerCode || cid;
    const email = cust.email || '—';
    const status = cust.status || 'active';
    const notes = cust.notes || '';
    const vehicles = Array.isArray(profile?.vehicles) ? profile.vehicles.filter(v => v.is_active !== false) : [];
    const solars = Array.isArray(profile?.solarInstallations || profile?.solar) ? (profile.solarInstallations || profile.solar).filter(s => s.is_active !== false) : [];
    const addresses = Array.isArray(profile?.addresses || profile?.locations) ? (profile.addresses || profile.locations).filter(l => l.is_active !== false) : [];

    if (titleEl) titleEl.textContent = name;
    if (subEl) subEl.textContent = `${code}${phone !== '—' ? ` • ${phone}` : ''}`;

    const assetsHtml = [
      ...vehicles.map(v => `<div class="cwp-v2-bk-cust-qv-item"><span><strong>${escapeHtml(v.registration_no || v.car_name || 'Vehicle')}</strong>${v.model ? ` · ${escapeHtml(v.model)}` : ''}</span><span class="cwp-v2-badge is-neutral">${escapeHtml(v.seater_type === '5_plus_seater' ? '5+ Seater' : '5 Seater')}</span></div>`),
      ...solars.map(s => `<div class="cwp-v2-bk-cust-qv-item"><span><strong>${escapeHtml(s.panel_count ? `${s.panel_count} Solar Panels` : 'Solar Installation')}</strong>${s.system_kw ? ` · ${escapeHtml(String(s.system_kw))} kW` : ''}</span><span class="cwp-v2-badge is-info">Solar</span></div>`)
    ].join('') || '<div style="font-size:12px; color:#64748b;">No registered vehicles or solar installations found.</div>';

    const addressesHtml = addresses.length > 0
      ? addresses.map(a => {
          const mapLink = a.google_maps_url
            ? `<a href="${escapeHtml(a.google_maps_url)}" target="_blank" rel="noopener" style="color:#1e40af; font-weight:600; text-decoration:none;">Map</a>`
            : '';
          return `<div class="cwp-v2-bk-cust-qv-item"><span><strong>${escapeHtml(a.label || 'Address')}</strong>: ${escapeHtml(a.address_text || a.area || '—')}</span>${mapLink}</div>`;
        }).join('')
      : `<div style="font-size:12px; color:#64748b;">${escapeHtml(cust.address || firstBk?.address || 'No saved addresses.')}</div>`;

    const bookingsHtml = custBookings.length > 0
      ? custBookings.map(b => `<div class="cwp-v2-bk-cust-qv-item"><span><strong>${escapeHtml(b.title)}</strong> · ${escapeHtml(formatDateDisplay(b.date))}${b.usage ? ` · ${escapeHtml(b.usage)}` : ''}</span><span class="cwp-v2-bk-status ${b.status === 'active' || b.status === 'completed' || b.status === 'verified' ? 'is-completed' : 'is-assigned'}">${escapeHtml(b.status)}</span></div>`).join('')
      : '<div style="font-size:12px; color:#64748b;">No active plans or bookings recorded.</div>';

    bodyEl.innerHTML = `
      <div class="cwp-v2-bk-seq-step">
        <div class="cwp-v2-bk-seq-head"><span class="cwp-v2-bk-seq-num">1</span><span>Contact &amp; Account</span></div>
        <div class="cwp-v2-bk-seq-grid">
          <div class="cwp-v2-bk-seq-kv"><span class="cwp-v2-bk-seq-k">Phone</span><span class="cwp-v2-bk-seq-v">${escapeHtml(phone)}</span></div>
          <div class="cwp-v2-bk-seq-kv"><span class="cwp-v2-bk-seq-k">Status</span><span class="cwp-v2-bk-seq-v">${escapeHtml(status)}</span></div>
          <div class="cwp-v2-bk-seq-kv"><span class="cwp-v2-bk-seq-k">Customer Code</span><span class="cwp-v2-bk-seq-v">${escapeHtml(code)}</span></div>
          <div class="cwp-v2-bk-seq-kv"><span class="cwp-v2-bk-seq-k">Email</span><span class="cwp-v2-bk-seq-v">${escapeHtml(email)}</span></div>
          ${notes ? `<div class="cwp-v2-bk-seq-kv" style="grid-column:1/-1;"><span class="cwp-v2-bk-seq-k">Notes</span><span class="cwp-v2-bk-seq-v">${escapeHtml(notes)}</span></div>` : ''}
        </div>
      </div>
      <div class="cwp-v2-bk-seq-step">
        <div class="cwp-v2-bk-seq-head"><span class="cwp-v2-bk-seq-num">2</span><span>Vehicles &amp; Solar Assets</span></div>
        <div class="cwp-v2-bk-cust-qv-list">${assetsHtml}</div>
      </div>
      <div class="cwp-v2-bk-seq-step">
        <div class="cwp-v2-bk-seq-head"><span class="cwp-v2-bk-seq-num">3</span><span>Saved Addresses</span></div>
        <div class="cwp-v2-bk-cust-qv-list">${addressesHtml}</div>
      </div>
      <div class="cwp-v2-bk-seq-step">
        <div class="cwp-v2-bk-seq-head"><span class="cwp-v2-bk-seq-num">4</span><span>Bookings &amp; Plans (${custBookings.length})</span></div>
        <div class="cwp-v2-bk-cust-qv-list">${bookingsHtml}</div>
      </div>
    `;
  }

  async function fetchAvailableSlots({ date, cityId, zoneId, businessUnitId, durationMinutes = 30 } = {}) {
    const params = new URLSearchParams();
    if (date) params.set('date', date);
    if (cityId) params.set('cityId', cityId);
    if (zoneId) params.set('zoneId', zoneId);
    if (businessUnitId) params.set('businessUnitId', businessUnitId);
    params.set('durationMinutes', String(durationMinutes));
    const res = await fetch(`/api/v1/bookings/slots?${params.toString()}`, { credentials: 'same-origin' });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error((json.error && json.error.message) || 'Failed to load slots');
    }
    return json.data;
  }

  async function saveCalendarConfig(payload) {
    const csrfMatch = document.cookie.match(/(?:^|;\s*)cwp_csrf=([^;]+)/);
    const headers = { 'Content-Type': 'application/json' };
    if (csrfMatch) headers['X-CSRF-Token'] = decodeURIComponent(csrfMatch[1]);
    const res = await fetch('/api/v1/bookings/calendar/config', {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: JSON.stringify(payload || {})
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error((json.error && json.error.message) || 'Failed to save calendar configuration');
    }
    return json.data && json.data.config;
  }

  window.CWP_ADMIN_V2.bookings = {
    init,
    loadData,
    setViewMode,
    openDetail,
    closeDetail,
    openCustomerQuickViewModal,
    openAssignModal,
    openCreateModal,
    openCreateForCustomer,
    openCreateAndRedeem,
    openEditBookingModal,
    openCancelCentralBooking,
    navigateToBooking,
    navigateToStaffBookings,
    fetchAvailableSlots,
    saveCalendarConfig,
    getState: () => state
  };
})(window);

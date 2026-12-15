/**
 * =========================================================================
 * CWP ADMIN V2 — CUSTOMER MANAGEMENT MODULE
 * =========================================================================
 * Production Migration, Functional Restoration & Split-View Workstation.
 * Strictly scoped to window.CWP_ADMIN_V2.customers.
 *
 * Capabilities:
 * - High-density split-view workstation (table directory + persistent detail panel)
 * - Real live data hydration from /api getAllCustomers, getStaffList, getAllRoutes
 * - Truthful live KPI strip with click-to-filter drilldowns
 * - Live debounced search across Name, Phone, Vehicle Plate, Model, Route, Area
 * - Primary & secondary collapsible filters with reset capability
 * - Multi-column sorting (ascending, descending) & truthful pagination
 * - Keyboard & click row selection with persistent detail panel sync
 * - Rich Vehicle Cards with multi-vehicle management & expand/collapse
 * - 5-Step guided Add Customer wizard with inline validation & duplicate prevention
 * - Tabbed flexible Edit Customer form (Info, Vehicles, Plan, Operations)
 * - Persistent Quick Actions: Assign DCC Schedule, Add Vehicle, Update Plan
 * - Overflow actions: WhatsApp, Call, Active/Suspension toggle, Administrative Delete
 */

(function (window) {
  'use strict';

  window.CWP_ADMIN_V2 = window.CWP_ADMIN_V2 || {};

  // Module state
  const state = {
    allCustomers: [],
    filteredCustomers: [],
    selectedCustomer: null,
    staffList: [],
    routesList: [],
    packagesList: [],
    kpiFilter: null,
    searchQuery: '',
    filters: {
      status: 'all',
      category: 'all',
      route: 'all',
      staff: 'all',
      seater: 'all'
    },
    sort: {
      column: 'name',
      direction: 'asc'
    },
    pagination: {
      currentPage: 1,
      pageSize: 25,
      totalRecords: 0
    },
    addWizard: {
      currentStep: 1,
      assetMode: 'vehicle',
      vehicles: [],
      solars: []
    },
    editForm: {
      currentTab: 'info',
      customer: null,
      vehicles: []
    },
    directAddVehiclePhoto: null,
    isLoading: false,
    initialized: false
  };

  const INDIAN_PHONE_REGEX = /^[6-9]\d{9}$/;

  function isValidIndianPhone(phone) {
    if (!phone) return false;
    const clean = String(phone).replace(/\D/g, '');
    const num10 = clean.length > 10 ? clean.slice(-10) : clean;
    return INDIAN_PHONE_REGEX.test(num10);
  }

  function formatPhoneDisplay(phone) {
    if (!phone) return '—';
    const clean = String(phone).replace(/\D/g, '');
    const num10 = clean.length > 10 ? clean.slice(-10) : clean;
    if (num10.length === 10) {
      return `+91 ${num10.slice(0, 5)} ${num10.slice(5)}`;
    }
    return phone;
  }

  function getCleanPhone10(phone) {
    if (!phone) return '';
    const clean = String(phone).replace(/\D/g, '');
    return clean.length > 10 ? clean.slice(-10) : clean;
  }

  function normalizePlateCompact(raw) {
    return String(raw || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();
  }

  function parseGovtPlate(raw) {
    const compact = normalizePlateCompact(raw);
    if (!compact) return null;
    // Standard Indian MoRTH format: 2 letters state, 1-2 digits RTO, 0-3 letters series, 4 digits number
    const stdMatch = compact.match(/^([A-Z]{2})([0-9]{1,2})([A-Z]{0,3})([0-9]{4})$/);
    if (stdMatch) {
      const [, stateCode, rto, series, num] = stdMatch;
      const paddedRto = rto.length === 1 ? '0' + rto : rto;
      const formatted = [stateCode, paddedRto, series, num].filter(Boolean).join(' ');
      return { compact: `${stateCode}${paddedRto}${series}${num}`, formatted };
    }
    // Bharat (BH) Series: 2 digits year, BH, 4 digits, 1-2 letters
    const bhMatch = compact.match(/^([0-9]{2})(BH)([0-9]{4})([A-Z]{1,2})$/);
    if (bhMatch) {
      const [, yr, bh, num, series] = bhMatch;
      const formatted = `${yr} ${bh} ${num} ${series}`;
      return { compact: `${yr}${bh}${num}${series}`, formatted };
    }
    return null;
  }

  const PENDING_PLATE_REGEX = /^PENDING(?:[-_\s]?[A-Z0-9]+)?$/i;

  function isPendingPlate(raw) {
    return PENDING_PLATE_REGEX.test(String(raw || '').trim());
  }

  function generateNextPendingPlate(seenSet) {
    let idx = 1;
    while (idx < 1000) {
      const candidate = `PENDING-${idx}`;
      const compact = candidate.replace(/[^A-Za-z0-9]/g, '').toUpperCase();
      if (!seenSet || (!seenSet.has(candidate) && !seenSet.has(compact))) {
        return candidate;
      }
      idx++;
    }
    return `PENDING-${Date.now().toString().slice(-4)}`;
  }

  function formatPlateDisplay(raw) {
    if (isPendingPlate(raw)) return 'Plate Pending';
    const parsed = parseGovtPlate(raw);
    return parsed ? parsed.formatted : String(raw || '').trim().toUpperCase();
  }

  function validateVehicleListPlates(vehicles) {
    const seen = new Set();
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      const raw = (v.registrationNo || v.registration_no || '').trim();
      const pendingFlag = Boolean(v.platePending || v.plate_pending) || isPendingPlate(raw);
      if (pendingFlag) {
        let pendingReg = isPendingPlate(raw) ? raw.toUpperCase() : generateNextPendingPlate(seen);
        let compactPending = normalizePlateCompact(pendingReg);
        if (seen.has(compactPending)) {
          pendingReg = generateNextPendingPlate(seen);
          compactPending = normalizePlateCompact(pendingReg);
        }
        seen.add(compactPending);
        v.platePending = true;
        if ('registrationNo' in v || !('registration_no' in v)) v.registrationNo = pendingReg;
        if ('registration_no' in v) v.registration_no = pendingReg;
        continue;
      }
      if (!raw) {
        return { valid: false, error: `Vehicle #${i + 1}: Car registration number is required (or tick "Car number not available yet").` };
      }
      const parsed = parseGovtPlate(raw);
      if (!parsed) {
        return {
          valid: false,
          error: `Invalid car number "${raw}". Must follow Indian Govt. norms (e.g. UP 65 AP 5055 or 22 BH 1234 AA).`
        };
      }
      if (seen.has(parsed.compact)) {
        return {
          valid: false,
          error: `Duplicate car registration number "${parsed.formatted}" is not allowed for the same customer.`
        };
      }
      seen.add(parsed.compact);
      v.platePending = false;
      if ('registrationNo' in v) v.registrationNo = parsed.formatted;
      if ('registration_no' in v) v.registration_no = parsed.formatted;
    }
    return { valid: true };
  }

  function escapeHtml(val) {
    if (window.CWP_ADMIN_V2.ui && typeof window.CWP_ADMIN_V2.ui.escapeHtml === 'function') {
      return window.CWP_ADMIN_V2.ui.escapeHtml(val);
    }
    return String(val === null || val === undefined ? '' : val)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function getInitials(name) {
    if (!name) return 'CU';
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return name.slice(0, 2).toUpperCase();
  }

  function hasAuthToken() {
    const gate = document.getElementById('v2LoginGate');
    if (gate && !gate.hidden && gate.style.display !== 'none') return false;
    const token = (window.CWP_ADMIN_V2.auth && typeof window.CWP_ADMIN_V2.auth.getToken === 'function')
      ? window.CWP_ADMIN_V2.auth.getToken()
      : (sessionStorage.getItem('cwp_admin_token') || localStorage.getItem('cwp_admin_token') || '');
    return Boolean(token && token.trim());
  }

  const VEHICLE_COLORS = [
    { value: 'White', label: 'White' },
    { value: 'Silver', label: 'Silver' },
    { value: 'Grey', label: 'Grey' },
    { value: 'Black', label: 'Black' },
    { value: 'Blue', label: 'Blue' },
    { value: 'Red', label: 'Red' },
    { value: 'Brown', label: 'Brown' },
    { value: 'Golden', label: 'Golden / Beige' },
    { value: 'Green', label: 'Green' },
    { value: 'Orange', label: 'Orange' },
    { value: 'Other', label: 'Other' }
  ];

  function renderColorOptionsHtml(selectedVal) {
    const sel = String(selectedVal || 'White').trim();
    let hasMatch = false;
    let html = VEHICLE_COLORS.map(c => {
      const isSelected = c.value.toLowerCase() === sel.toLowerCase();
      if (isSelected) hasMatch = true;
      return `<option value="${c.value}" ${isSelected ? 'selected' : ''}>${c.label}</option>`;
    }).join('');
    if (!hasMatch && sel && sel !== 'White') {
      html = `<option value="${escapeHtml(sel)}" selected>${escapeHtml(sel)}</option>` + html;
    }
    return html;
  }

  function readAndCompressImage(file, maxDimension = 1200, quality = 0.8) {
    return new Promise((resolve, reject) => {
      if (!file || !file.type || !file.type.startsWith('image/')) {
        return reject(new Error('Selected file is not an image'));
      }
      const reader = new FileReader();
      reader.onerror = reject;
      reader.onload = (e) => {
        const img = new Image();
        img.onerror = reject;
        img.onload = () => {
          let width = img.width;
          let height = img.height;
          if (width > maxDimension || height > maxDimension) {
            if (width > height) {
              height = Math.round((height * maxDimension) / width);
              width = maxDimension;
            } else {
              width = Math.round((width * maxDimension) / height);
              height = maxDimension;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', quality));
        };
        img.src = e.target.result;
      };
      reader.readAsDataURL(file);
    });
  }

  // -------------------------------------------------------------------------
  // INITIALIZATION
  // -------------------------------------------------------------------------
  function init() {
    if (state.initialized) return;
    state.initialized = true;

    bindToolbarEvents();
    bindTableEvents();
    bindWizardEvents();
    bindEditEvents();
    bindActionModalEvents();

    // Listen to tab change events from shell
    window.addEventListener('cwp-v2:tab-changed', (e) => {
      if (e && e.detail) {
        if (e.detail.tab === 'records') {
          if (state.allCustomers.length === 0 && hasAuthToken()) {
            loadData();
          }
        } else {
          // If customer overlays are open when leaving records tab, close them cleanly
          if (window.CWP_ADMIN_V2.overlay) {
            window.CWP_ADMIN_V2.overlay.close('v2ModalAddCustomer', { pushHistory: false });
            window.CWP_ADMIN_V2.overlay.close('v2ModalEditCustomer', { pushHistory: false });
            window.CWP_ADMIN_V2.overlay.close('v2ModalAddVehicle', { pushHistory: false });
          }
        }
      }
    });

    // Check if initial tab is records and authenticated
    const viewEl = document.getElementById('v2View_records');
    if (viewEl && viewEl.classList.contains('is-active') && hasAuthToken()) {
      loadData();
    }
  }

  // -------------------------------------------------------------------------
  // LIVE DATA LOADING
  // -------------------------------------------------------------------------
  async function loadData(forceRefresh = false) {
    if (state.isLoading) return;
    if (!hasAuthToken()) return;
    state.isLoading = true;

    const tbody = document.getElementById('v2CustTableBody');
    if (tbody && state.allCustomers.length === 0) {
      if (window.CWP_ADMIN_V2.ui) {
        window.CWP_ADMIN_V2.ui.renderSkeletonRows(tbody, 8, 8);
      }
    }

    try {
      const api = window.CWP_ADMIN_V2.api;
      if (!api || typeof api.request !== 'function') {
        throw new Error('API helper not available');
      }

      // Fetch customers, staff, routes, and packages in parallel
      const [custRes, staffRes, routesRes, pkgRes] = await Promise.allSettled([
        api.request('getAllCustomers', { forceRefresh }),
        api.request('getStaffList'),
        api.request('getAllRoutes'),
        api.request('getPackages')
      ]);

      if (custRes.status === 'fulfilled' && Array.isArray(custRes.value)) {
        // Filter out leads if any are tagged
        state.allCustomers = custRes.value.filter(c => !c.isLead && c.tag !== 'lead');
      } else {
        throw new Error((custRes.reason && custRes.reason.message) || 'Failed to load customers');
      }

      if (staffRes.status === 'fulfilled' && staffRes.value) {
        const sv = staffRes.value;
        state.staffList = Array.isArray(sv) ? sv : (Array.isArray(sv.staffList) ? sv.staffList : (Array.isArray(sv.staff) ? sv.staff : []));
        populateStaffDropdowns();
      }

      if (routesRes.status === 'fulfilled' && routesRes.value) {
        const rv = routesRes.value;
        state.routesList = Array.isArray(rv) ? rv : (Array.isArray(rv.routes) ? rv.routes : []);
        populateRoutesDropdowns();
      }

      if (pkgRes.status === 'fulfilled' && pkgRes.value) {
        const pkgs = Array.isArray(pkgRes.value) ? pkgRes.value : (pkgRes.value.packages || []);
        state.packagesList = pkgs;
        populatePackagesDropdowns();
      }

      updateKpis();
      applyFiltersAndSearch();

      // Preserve selection ONLY if user already had a customer open and it still exists
      if (state.selectedCustomer) {
        const found = state.allCustomers.find(c => c.id === state.selectedCustomer.id);
        if (found) {
          selectCustomer(found.id);
        } else {
          closeDetailPanel();
        }
      } else {
        closeDetailPanel();
      }
    } catch (err) {
      console.error('[CustomerModule] Error loading customer data:', err);
      const tbody = document.getElementById('v2CustTableBody');
      if (tbody) {
        tbody.innerHTML = `
          <tr>
            <td colspan="8" style="text-align:center; padding: 40px 16px;">
              <div class="cwp-v2-empty-state-panel" role="alert">
                <span class="material-symbols-outlined cwp-v2-empty-state-icon" style="color:var(--cwp-v2-status-danger);">error_outline</span>
                <div class="cwp-v2-empty-state-title">Failed to load live customers</div>
                <div class="cwp-v2-empty-state-desc">${escapeHtml(err.message || 'Please check your connection.')}</div>
                <button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-sm" onclick="window.CWP_ADMIN_V2.customers.loadData(true)" style="margin-top:8px;">
                  <span class="material-symbols-outlined" style="font-size:16px;">refresh</span>
                  <span>Retry</span>
                </button>
              </div>
            </td>
          </tr>
        `;
      }
      if (window.CWP_ADMIN_V2.toast) {
        window.CWP_ADMIN_V2.toast.error('Failed to load live customers: ' + (err.message || 'Error'));
      }
    } finally {
      state.isLoading = false;
    }
  }

  // -------------------------------------------------------------------------
  // KPI STRIP CALCULATION & FILTER DRILLDOWN
  // -------------------------------------------------------------------------
  function updateKpis() {
    const custs = state.allCustomers;
    const totalCount = custs.length;
    const activeCount = custs.filter(c => c.active !== 'No' && c.active !== false && !c.isStopped).length;
    const inactiveCount = custs.filter(c => c.active === 'No' || c.active === false || c.isStopped === true).length;
    const upcomingCount = custs.filter(c => c.hasService && (c.serviceCategory === 'Daily Car Cleaning' || c.planSource === 'hybrid') && !c.isStopped).length;

    const elTotal = document.getElementById('v2CustKpiTotal');
    const elActive = document.getElementById('v2CustKpiActive');
    const elInactive = document.getElementById('v2CustKpiInactive');
    const elUpcoming = document.getElementById('v2CustKpiUpcoming');

    if (elTotal) elTotal.textContent = totalCount;
    if (elActive) elActive.textContent = activeCount;
    if (elInactive) elInactive.textContent = inactiveCount;
    if (elUpcoming) elUpcoming.textContent = upcomingCount;
  }

  function handleKpiClick(filterType) {
    const cards = document.querySelectorAll('.cwp-v2-cust-kpi-card');
    cards.forEach(c => c.classList.remove('is-active'));

    if (state.kpiFilter === filterType) {
      // Toggle off
      state.kpiFilter = null;
    } else {
      state.kpiFilter = filterType;
      const card = document.querySelector(`.cwp-v2-cust-kpi-card[data-kpi="${filterType}"]`);
      if (card) card.classList.add('is-active');
    }

    applyFiltersAndSearch();
  }

  // -------------------------------------------------------------------------
  // FILTERING, SEARCH, SORTING & PAGINATION
  // -------------------------------------------------------------------------
  function applyFiltersAndSearch() {
    let result = [...state.allCustomers];

    // 1. KPI Drilldown Filter
    if (state.kpiFilter === 'active') {
      result = result.filter(c => c.active !== 'No' && c.active !== false && !c.isStopped);
    } else if (state.kpiFilter === 'inactive') {
      result = result.filter(c => c.active === 'No' || c.active === false || c.isStopped === true);
    } else if (state.kpiFilter === 'upcoming') {
      result = result.filter(c => c.hasService && (c.serviceCategory === 'Daily Car Cleaning' || c.planSource === 'hybrid') && !c.isStopped);
    }

    // 2. Search Query (Truthful live search)
    const q = (state.searchQuery || '').trim().toLowerCase();
    const qDigits = q.replace(/\D/g, '');
    if (q) {
      result = result.filter(c => {
        const name = (c.customerName || c.name || '').toLowerCase();
        const nameHi = (c.nameHi || '').toLowerCase();
        const phone = (c.phone || c.customerNumber || '').toLowerCase();
        const altPhone = (c.altPhone || '').toLowerCase();
        const phoneDigits = phone.replace(/\D/g, '');
        const altPhoneDigits = altPhone.replace(/\D/g, '');
        const vehicle = (c.vehicle || '').toLowerCase();
        const address = (c.address || '').toLowerCase();
        const staff = (c.staffName || '').toLowerCase();
        const pkg = (c.packageName || c.packageType || '').toLowerCase();

        let vehicleMatch = false;
        if (Array.isArray(c.vehicles)) {
          vehicleMatch = c.vehicles.some(v =>
            (v.registration_no || v.plateNumber || '').toLowerCase().includes(q) ||
            (v.car_model || v.brand_or_model || v.car_make || '').toLowerCase().includes(q) ||
            (v.car_color || '').toLowerCase().includes(q)
          );
        }

        const phoneDigitMatch = qDigits.length >= 3 && (phoneDigits.includes(qDigits) || altPhoneDigits.includes(qDigits));

        return name.includes(q) || nameHi.includes(q) || phone.includes(q) ||
               altPhone.includes(q) || phoneDigitMatch || vehicle.includes(q) || address.includes(q) ||
               staff.includes(q) || pkg.includes(q) || vehicleMatch;
      });
    }

    // 3. Status Filter
    if (state.filters.status === 'active') {
      result = result.filter(c => c.active !== 'No' && c.active !== false && !c.isStopped);
    } else if (state.filters.status === 'inactive') {
      result = result.filter(c => c.active === 'No' || c.active === false || c.isStopped === true);
    }

    // 4. Category/Plan Filter
    if (state.filters.category !== 'all') {
      result = result.filter(c => {
        const cat = (c.serviceCategory || c.interestedService || '').toLowerCase();
        return cat.includes(state.filters.category.toLowerCase());
      });
    }

    // 5. Route/Area Filter
    if (state.filters.route !== 'all') {
      result = result.filter(c => {
        const addr = (c.address || '').toLowerCase();
        const route = (c.route || '').toLowerCase();
        const filterVal = state.filters.route.toLowerCase();
        return addr.includes(filterVal) || route.includes(filterVal);
      });
    }

    // 6. Secondary Filters: Staff
    if (state.filters.staff === 'assigned') {
      result = result.filter(c => Boolean(c.staffName || c.staffId));
    } else if (state.filters.staff === 'unassigned') {
      result = result.filter(c => !c.staffName && !c.staffId);
    } else if (state.filters.staff !== 'all') {
      result = result.filter(c => (c.staffId === state.filters.staff || c.staffName === state.filters.staff));
    }

    // 7. Secondary Filters: Seater
    if (state.filters.seater !== 'all') {
      result = result.filter(c => (c.seaterType === state.filters.seater || c.seater_type === state.filters.seater));
    }

    // 8. Sorting
    const { column, direction } = state.sort;
    result.sort((a, b) => {
      let valA = '';
      let valB = '';

      switch (column) {
        case 'name':
          valA = (a.customerName || a.name || '').toLowerCase();
          valB = (b.customerName || b.name || '').toLowerCase();
          break;
        case 'phone':
          valA = (a.phone || a.customerNumber || '').toLowerCase();
          valB = (b.phone || b.customerNumber || '').toLowerCase();
          break;
        case 'vehicle':
          valA = (a.vehicle || '').toLowerCase();
          valB = (b.vehicle || '').toLowerCase();
          break;
        case 'plan':
          valA = (a.packageName || a.packageType || '').toLowerCase();
          valB = (b.packageName || b.packageType || '').toLowerCase();
          break;
        case 'route':
          valA = (a.route || a.address || '').toLowerCase();
          valB = (b.route || b.address || '').toLowerCase();
          break;
        case 'status':
          valA = a.active === 'No' || a.isStopped ? 'inactive' : 'active';
          valB = b.active === 'No' || b.isStopped ? 'inactive' : 'active';
          break;
        default:
          valA = (a.customerName || '').toLowerCase();
          valB = (b.customerName || '').toLowerCase();
      }

      if (valA < valB) return direction === 'asc' ? -1 : 1;
      if (valA > valB) return direction === 'asc' ? 1 : -1;
      return 0;
    });

    state.filteredCustomers = result;
    state.pagination.totalRecords = result.length;

    // Reset page to 1 if out of bounds
    const maxPage = Math.max(1, Math.ceil(result.length / state.pagination.pageSize));
    if (state.pagination.currentPage > maxPage) {
      state.pagination.currentPage = 1;
    }

    renderTable();
    renderPagination();
  }

  function handleSort(colName) {
    if (state.sort.column === colName) {
      state.sort.direction = state.sort.direction === 'asc' ? 'desc' : 'asc';
    } else {
      state.sort.column = colName;
      state.sort.direction = 'asc';
    }

    // Update header icons and aria-sort
    const headers = document.querySelectorAll('.cwp-v2-cust-table th.is-sortable');
    headers.forEach(th => {
      const col = th.getAttribute('data-sort-col');
      if (col === colName) {
        th.classList.add('is-sorted');
        th.setAttribute('aria-sort', state.sort.direction === 'asc' ? 'ascending' : 'descending');
        const icon = th.querySelector('.cwp-v2-sort-icon');
        if (icon) icon.textContent = state.sort.direction === 'asc' ? 'arrow_upward' : 'arrow_downward';
      } else {
        th.classList.remove('is-sorted');
        th.removeAttribute('aria-sort');
        const icon = th.querySelector('.cwp-v2-sort-icon');
        if (icon) icon.textContent = 'unfold_more';
      }
    });

    applyFiltersAndSearch();
  }

  // -------------------------------------------------------------------------
  // DIRECTORY TABLE RENDERING
  // -------------------------------------------------------------------------
  function renderTable() {
    const tbody = document.getElementById('v2CustTableBody');
    if (!tbody) return;

    const { currentPage, pageSize, totalRecords } = state.pagination;
    const startIndex = (currentPage - 1) * pageSize;
    const pageRecords = state.filteredCustomers.slice(startIndex, startIndex + pageSize);

    if (totalRecords === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="8" style="text-align:center; padding: 40px 16px;">
            <div class="cwp-v2-empty-state-panel">
              <span class="material-symbols-outlined cwp-v2-empty-state-icon" style="font-size:32px;">person_search</span>
              <div class="cwp-v2-empty-state-title" style="font-weight:600; margin-top:8px;">No matching customers</div>
              <div class="cwp-v2-empty-state-desc" style="color:#64748b; font-size:12px;">Try adjusting your search terms or filters.</div>
            </div>
          </td>
        </tr>
      `;
      return;
    }

    let rowsHtml = '';
    pageRecords.forEach(c => {
      const isSelected = state.selectedCustomer && state.selectedCustomer.id === c.id;
      const selectedClass = isSelected ? 'is-selected' : '';

      // 1. Customer Name + Area (English-only, compact single-row)
      const name = escapeHtml(c.customerName || c.name || 'Unnamed');
      const area = c.address ? escapeHtml(extractAreaFromAddress(c.address)) : '';

      // 2. Phone
      const phoneDisplay = formatPhoneDisplay(c.phone || c.customerNumber);
      const cleanPhone = getCleanPhone10(c.phone || c.customerNumber);

      // 3. Vehicles / Solar Assets
      let vehSummary = '';
      let vehCount = 0;
      let hasPendingPlate = false;
      const solarList = Array.isArray(c.solarInstallations) ? c.solarInstallations : [];
      if (Array.isArray(c.vehicles) && c.vehicles.length > 0) {
        vehCount = c.vehicles.length;
        hasPendingPlate = c.vehicles.some(v => isPendingPlate(v.registration_no || v.plateNumber || ''));
        const v1 = c.vehicles[0];
        const rawP = v1.registration_no || v1.plateNumber || '';
        const plate = formatPlateDisplay(rawP);
        const model = v1.car_model || v1.brand_or_model || v1.car_make || '';
        vehSummary = `${plate} ${model}`.trim();
      } else if (c.vehicle) {
        hasPendingPlate = isPendingPlate(c.vehicle);
        vehSummary = hasPendingPlate ? 'Plate Pending' : c.vehicle;
        vehCount = c.vehicle.includes('/') ? c.vehicle.split('/').length : 1;
      }
      let vehBadge = hasPendingPlate
        ? `<span class="cwp-v2-plate-pending-badge" title="Vehicle registration number not provided yet — open customer to fill"><span class="material-symbols-outlined" aria-hidden="true">pending_actions</span><span>Plate Pending</span></span>`
        : (vehSummary ? `<span class="cwp-v2-cust-vehicle-badge" title="${escapeHtml(vehSummary)}">${escapeHtml(vehSummary)}</span>` : '');
      if (!vehBadge && solarList.length > 0) {
        const s1 = solarList[0];
        const sLabel = `Solar: ${s1.panel_count} Panels${s1.kw_load ? ` (${s1.kw_load} kW)` : ''}`;
        vehBadge = `<span class="cwp-v2-cust-vehicle-badge" style="background:#fef3c7; color:#92400e; border-color:#fde68a;" title="${escapeHtml(sLabel)}">${escapeHtml(sLabel)}</span>`;
      } else if (!vehBadge && c.panelCount) {
        const sLabel = `Solar: ${c.panelCount} Panels`;
        vehBadge = `<span class="cwp-v2-cust-vehicle-badge" style="background:#fef3c7; color:#92400e; border-color:#fde68a;" title="${escapeHtml(sLabel)}">${escapeHtml(sLabel)}</span>`;
      }
      if (!vehBadge) {
        vehBadge = '<span style="color:#94a3b8;">None</span>';
      }
      const countPill = vehCount > 1
        ? `<button type="button" class="cwp-v2-cust-vehicle-count" data-action="vehicles" data-id="${escapeHtml(c.id)}" title="Click to view all ${vehCount} vehicles" style="cursor:pointer; border:none;">+${vehCount - 1}</button>`
        : (vehCount === 0 && solarList.length > 1
          ? `<span class="cwp-v2-cust-vehicle-count" title="${solarList.length} solar installations">+${solarList.length - 1}</span>`
          : '');

      // 4. Plan / Package
      const planName = (c.activePackageName || c.packageName || c.packageType || '').trim();
      const hasPlan = Boolean(planName && planName.toLowerCase() !== 'none' && c.serviceStatus !== 'none' && !c.isStopped);
      const planBadge = hasPlan
        ? `<span class="cwp-v2-badge is-primary" style="font-size:10.5px;">${escapeHtml(planName)}</span>`
        : (c.isStopped && planName
          ? `<span class="cwp-v2-badge is-neutral" style="font-size:10.5px; color:#dc2626;">${escapeHtml(planName)} (Stopped)</span>`
          : `<span class="cwp-v2-badge is-neutral" style="font-size:10.5px; color:#64748b;">No Active Plan</span>`);

      // 5. Route
      const routeDisplay = escapeHtml(c.route || (c.staffName ? `Route: ${c.staffName}` : area));

      // 6. Next Service
      const isDcc = c.serviceCategory === 'Daily Car Cleaning';
      const nextService = !c.hasService
        ? 'No Schedule'
        : (isDcc ? (c.isStopped ? 'Suspended' : 'Daily 06:30 AM') : (c.isStopped ? 'Cancelled' : 'On-Demand'));
      const nextColor = !c.hasService ? '#64748b' : (c.isStopped ? '#dc2626' : '#16a34a');

      // 7. Status
      const isActive = c.active !== 'No' && c.active !== false && !c.isStopped;
      const rowStatusClass = isActive ? '' : 'is-inactive';
      const statusBadge = isActive
        ? `<span class="cwp-v2-badge is-success" style="font-size:10px; font-weight:600;"><span class="cwp-v2-status-dot dot-success" aria-hidden="true"></span>Active</span>`
        : `<span class="cwp-v2-badge is-danger" style="font-size:10px; font-weight:600;"><span class="cwp-v2-status-dot dot-danger" aria-hidden="true"></span>Suspended</span>`;

      rowsHtml += `
        <tr class="${selectedClass} ${rowStatusClass}" data-customer-id="${escapeHtml(c.id)}" tabindex="0">
          <td>
            <div class="cwp-v2-cust-cell-name">
              <span class="cwp-v2-cust-name-main">${name}</span>
              ${area ? `<span class="cwp-v2-cust-name-sub" title="${area}">• ${area}</span>` : ''}
            </div>
          </td>
          <td>
            <span class="cwp-v2-cust-cell-phone">${phoneDisplay}</span>
          </td>
          <td>
            <div class="cwp-v2-cust-cell-vehicle">
              ${vehBadge}
              ${countPill}
            </div>
          </td>
          <td>${planBadge}</td>
          <td><span style="font-size:11.5px; color:#475569;">${routeDisplay}</span></td>
          <td><span style="font-size:11px; font-weight:600; color:${nextColor};">${nextService}</span></td>
          <td>${statusBadge}</td>
          <td>
            <div class="cwp-v2-cust-row-actions">
              <button type="button" class="cwp-v2-cust-action-btn" data-action="view" data-id="${escapeHtml(c.id)}" title="View Details">
                <span class="material-symbols-outlined">visibility</span>
              </button>
              <button type="button" class="cwp-v2-cust-action-btn" data-action="edit" data-id="${escapeHtml(c.id)}" title="Edit Customer">
                <span class="material-symbols-outlined">edit</span>
              </button>
              ${cleanPhone ? `
                <a href="tel:${cleanPhone}" class="cwp-v2-cust-action-btn" title="Call ${phoneDisplay}">
                  <span class="material-symbols-outlined">call</span>
                </a>
                <a href="https://wa.me/91${cleanPhone}" target="_blank" rel="noopener" class="cwp-v2-cust-action-btn" title="WhatsApp Message">
                  <span class="material-symbols-outlined" style="color:#16a34a;">chat</span>
                </a>
              ` : ''}
            </div>
          </td>
        </tr>
      `;
    });

    tbody.innerHTML = rowsHtml;
  }

  function extractAreaFromAddress(address) {
    if (!address) return '';
    const parts = address.split(',').map(p => p.trim()).filter(Boolean);
    if (parts.length >= 2) {
      return parts[parts.length - 2];
    }
    return parts[0] || '';
  }

  // -------------------------------------------------------------------------
  // PAGINATION CONTROLS
  // -------------------------------------------------------------------------
  function renderPagination() {
    const { currentPage, pageSize, totalRecords } = state.pagination;
    const totalPages = Math.max(1, Math.ceil(totalRecords / pageSize));
    const startRecord = totalRecords === 0 ? 0 : (currentPage - 1) * pageSize + 1;
    const endRecord = Math.min(totalRecords, currentPage * pageSize);

    const infoEl = document.getElementById('v2CustPageInfo');
    if (infoEl) {
      infoEl.textContent = `Showing ${startRecord}–${endRecord} of ${totalRecords} customers`;
    }

    const prevBtn = document.getElementById('v2CustPagePrev');
    const nextBtn = document.getElementById('v2CustPageNext');
    if (prevBtn) prevBtn.disabled = currentPage <= 1;
    if (nextBtn) nextBtn.disabled = currentPage >= totalPages;

    const btnsContainer = document.getElementById('v2CustPageNumbers');
    if (btnsContainer) {
      let btnsHtml = '';
      const startP = Math.max(1, currentPage - 2);
      const endP = Math.min(totalPages, currentPage + 2);

      for (let p = startP; p <= endP; p++) {
        const activeClass = p === currentPage ? 'is-active' : '';
        btnsHtml += `
          <button type="button" class="cwp-v2-cust-page-btn ${activeClass}" data-page="${p}">
            ${p}
          </button>
        `;
      }
      btnsContainer.innerHTML = btnsHtml;
    }
  }

  // -------------------------------------------------------------------------
  // CUSTOMER DETAIL PANEL (DISMISSIBLE & OPTIONAL)
  // -------------------------------------------------------------------------
  function closeDetailPanel() {
    state.selectedCustomer = null;

    const splitView = document.getElementById('v2CustSplitView');
    if (splitView) splitView.classList.add('is-detail-closed');

    const rows = document.querySelectorAll('#v2CustTableBody tr.is-selected');
    rows.forEach(tr => tr.classList.remove('is-selected'));

    renderDetailPanel(null);
  }

  function selectCustomer(customerId) {
    const found = state.allCustomers.find(c => c.id === customerId);
    if (!found) return;

    state.selectedCustomer = found;

    const splitView = document.getElementById('v2CustSplitView');
    if (splitView) splitView.classList.remove('is-detail-closed');

    // Update row highlighting without re-rendering the entire table (preserves scroll!)
    const rows = document.querySelectorAll('#v2CustTableBody tr');
    rows.forEach(tr => {
      if (tr.getAttribute('data-customer-id') === customerId) {
        tr.classList.add('is-selected');
        // Scroll into view gently if needed
        tr.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      } else {
        tr.classList.remove('is-selected');
      }
    });

    renderDetailPanel(found);
  }

  function renderDetailPanel(cust) {
    const panel = document.getElementById('v2CustDetailScroll');
    if (!panel) return;

    if (!cust) {
      panel.innerHTML = `
        <div class="cwp-v2-empty-state-panel" style="padding:40px 10px;">
          <span class="material-symbols-outlined cwp-v2-empty-state-icon">account_circle</span>
          <div class="cwp-v2-empty-state-title">No Customer Selected</div>
          <div class="cwp-v2-empty-state-desc">Select a customer from the directory table to inspect account details, vehicles, and active service schedules.</div>
        </div>
      `;
      return;
    }

    const name = escapeHtml(cust.customerName || cust.name || 'Unnamed');
    const initials = getInitials(cust.customerName || cust.name);
    const phoneDisplay = formatPhoneDisplay(cust.phone || cust.customerNumber);
    const cleanPhone = getCleanPhone10(cust.phone || cust.customerNumber);
    const isActive = cust.active !== 'No' && cust.active !== false && !cust.isStopped;
    const hasPaymentDenied = /\[PAYMENT DENIED/i.test(String(cust.notes || ''));
    const statusBadge = (isActive
      ? `<span class="cwp-v2-badge is-success">Active</span>`
      : `<span class="cwp-v2-badge is-danger">Suspended</span>`)
      + (hasPaymentDenied
        ? ` <span class="cwp-v2-badge is-danger" title="Prior payment denial recorded in notes">Payment Denied</span>`
        : '');

    // Sourced Date
    let customerSince = 'Recent';
    if (cust.createdAt) {
      try {
        const d = new Date(cust.createdAt);
        customerSince = d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
      } catch (e) {}
    }

    // Vehicle cards html
    let vehiclesHtml = '';
    const vehList = (Array.isArray(cust.vehicles) && cust.vehicles.length > 0)
      ? cust.vehicles
      : (cust.vehicle ? parseVehicleStringToArray(cust.vehicle, cust) : []);

    if (vehList.length > 0) {
      const pendingVehCount = vehList.filter(v => isPendingPlate(v.registration_no || v.plateNumber || '')).length;
      const pendingAlertHtml = pendingVehCount > 0
        ? `<div class="cwp-v2-pending-plate-alert">
             <div class="cwp-v2-pending-plate-alert-body">
               <span class="material-symbols-outlined" style="font-size:17px;" aria-hidden="true">warning</span>
               <span><strong>${pendingVehCount} vehicle${pendingVehCount > 1 ? 's' : ''} missing registration number.</strong> Add the real plate once received — it will update across all bookings and routes automatically.</span>
             </div>
             <button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-xs" onclick="window.CWP_ADMIN_V2.customers.openEditCustomerModal(window.CWP_ADMIN_V2.customers.getState().selectedCustomer); window.CWP_ADMIN_V2.customers.switchEditCustomerTab('vehicles');" style="flex-shrink:0;">Fill Plate</button>
           </div>`
        : '';
      vehiclesHtml = pendingAlertHtml + vehList.map((v, i) => {
        const rawReg = v.registration_no || v.plateNumber || '';
        const vehIsPending = isPendingPlate(rawReg);
        const plate = vehIsPending
          ? `<span class="cwp-v2-plate-pending-badge" title="Registration number pending"><span class="material-symbols-outlined" aria-hidden="true">pending_actions</span><span>Plate Pending</span></span>`
          : escapeHtml(formatPlateDisplay(rawReg) || 'NO PLATE');
        const make = escapeHtml(v.car_model || v.car_make || v.brand_or_model || cust.carMake || 'Sedan / Hatchback');
        const color = escapeHtml(v.car_color || cust.carColor || 'Standard');
        const seater = escapeHtml(v.seater_type || v.seaterType || cust.seaterType || '5_seater').replace('_', ' ').toUpperCase();
        const isPrimary = i === 0;

        const vehPhotoUrl = v.photo_url || v.photoUrl || v.photo || '';

        return `
          <div class="cwp-v2-cust-rich-vehicle-card" data-vehicle-idx="${i}">
            <div class="cwp-v2-cust-rvc-header">
              ${vehIsPending ? plate : `<span class="cwp-v2-cust-rvc-plate">${plate}</span>`}
              <div>
                ${isPrimary ? '<span class="cwp-v2-badge is-primary" style="font-size:9.5px;">Primary</span>' : ''}
                <span class="cwp-v2-badge is-neutral" style="font-size:9.5px;">${seater}</span>
              </div>
            </div>
            <div class="cwp-v2-cust-rvc-body" style="display:flex; justify-content:space-between; align-items:center;">
              <div style="display:flex; align-items:center; gap:6px;">
                <span class="cwp-v2-cust-color-dot" style="background:${getColorHex(color)};" title="Colour: ${color}"></span>
                <span>${make} • ${color}</span>
              </div>
              ${vehPhotoUrl ? `
                <img src="${escapeHtml(vehPhotoUrl)}" alt="Vehicle" style="width:38px; height:38px; object-fit:cover; border-radius:4px; border:1px solid #cbd5e1; cursor:pointer;" onclick="event.stopPropagation(); window.CWP_ADMIN_V2.customers.viewVehiclePhoto('${escapeHtml(vehPhotoUrl)}', '${plate}')" title="Click to view full vehicle photo" />
              ` : ''}
            </div>
            <div class="cwp-v2-cust-rvc-extra" style="display:none;" id="rvcExtra_${i}">
              <div><strong>Default Location:</strong> ${escapeHtml(cust.address || 'Standard Location')}</div>
              ${cust.parkingDetails ? `<div><strong>Parking:</strong> ${escapeHtml(cust.parkingDetails)}</div>` : ''}
            </div>
            <button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-xs" style="align-self:flex-start; margin-top:2px; font-size:10.5px;" onclick="window.CWP_ADMIN_V2.customers.toggleVehicleExtra(${i})">
              <span>View Location &amp; Notes</span>
            </button>
          </div>
        `;
      }).join('');
    } else {
      vehiclesHtml = `<div style="font-size:12px; color:#64748b; font-style:italic;">No registered vehicles.</div>`;
    }

    // Schedule / Frequency
    const currentPlanName = (cust.activePackageName || cust.packageName || cust.packageType || '').trim();
    const staffName = cust.staffName || (cust.staffId ? `Staff ID ${cust.staffId}` : 'Unassigned');

    panel.innerHTML = `
      <!-- 8.1 Pinned Header & Segmented Tabs -->
      <div class="cwp-v2-cust-detail-pinned-top">
        <div class="cwp-v2-cust-detail-header">
          <div class="cwp-v2-cust-detail-title-box">
            <div class="cwp-v2-cust-avatar">${initials}</div>
            <div class="cwp-v2-cust-detail-name-wrap">
              <h2 class="cwp-v2-cust-detail-name">${name}</h2>
              <div class="cwp-v2-cust-detail-phone-row">
                <span>${phoneDisplay}</span>
                ${statusBadge}
              </div>
            </div>
          </div>
          <div class="cwp-v2-cust-detail-actions">
            ${cleanPhone ? `
              <a href="https://wa.me/91${cleanPhone}" target="_blank" rel="noopener" class="cwp-v2-cust-action-btn" title="Send WhatsApp">
                <span class="material-symbols-outlined" style="color:#16a34a;">chat</span>
              </a>
              <a href="tel:${cleanPhone}" class="cwp-v2-cust-action-btn" title="Call">
                <span class="material-symbols-outlined">call</span>
              </a>
            ` : ''}
            <button type="button" class="cwp-v2-cust-action-btn" id="v2BtnEditCustomer" title="Edit Customer">
              <span class="material-symbols-outlined">edit</span>
            </button>
            <div style="position:relative; display:inline-block;">
              <button type="button" class="cwp-v2-cust-action-btn" id="v2BtnCustOverflow" title="More Actions">
                <span class="material-symbols-outlined">more_vert</span>
              </button>
              <div id="v2CustOverflowMenu" style="display:none; position:absolute; right:0; top:100%; background:#fff; border:1px solid #e2e8f0; border-radius:6px; box-shadow:0 4px 6px rgba(0,0,0,0.1); z-index:10; min-width:160px; padding:4px 0;">
                <button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-sm" style="width:100%; text-align:left; justify-content:flex-start; border-radius:0;" id="v2OverflowToggleActive">
                  <span class="material-symbols-outlined" style="font-size:16px;">${isActive ? 'pause_circle' : 'play_circle'}</span>
                  <span>${isActive ? 'Suspend Account' : 'Activate Account'}</span>
                </button>
                <button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-sm" style="width:100%; text-align:left; justify-content:flex-start; border-radius:0; color:#dc2626;" id="v2OverflowDelete">
                  <span class="material-symbols-outlined" style="font-size:16px;">delete</span>
                  <span>Delete Customer</span>
                </button>
              </div>
            </div>
            <button type="button" class="cwp-v2-cust-action-btn" id="v2BtnCloseDetailPanel" title="Close details" aria-label="Close customer details">
              <span class="material-symbols-outlined">close</span>
            </button>
          </div>
        </div>
        <div class="cwp-v2-cust-detail-tabs" id="v2CustDetailTabs" role="tablist">
          <button type="button" class="cwp-v2-cust-detail-tab is-active" data-cust-tab="overview" role="tab" aria-selected="true">Overview &amp; Usage</button>
          <button type="button" class="cwp-v2-cust-detail-tab" data-cust-tab="history" role="tab" aria-selected="false">Service History</button>
          <button type="button" class="cwp-v2-cust-detail-tab" data-cust-tab="logs" role="tab" aria-selected="false">Activity &amp; Logs</button>
        </div>
      </div>

      <div class="cwp-v2-cust-tab-pane is-active" data-cust-tab-pane="overview">

      <!-- 8.2 Customer Summary -->
      <div class="cwp-v2-cust-summary-grid">
        <div class="cwp-v2-cust-summary-item">
          <span class="cwp-v2-cust-summary-label">Phone</span>
          <span class="cwp-v2-cust-summary-val">${escapeHtml(cust.phone || '—')}</span>
        </div>
        <div class="cwp-v2-cust-summary-item">
          <span class="cwp-v2-cust-summary-label">Customer Since</span>
          <span class="cwp-v2-cust-summary-val">${customerSince}</span>
        </div>
        <div class="cwp-v2-cust-summary-item">
          <span class="cwp-v2-cust-summary-label">Current Plan / Package</span>
          <span class="cwp-v2-cust-summary-val">${currentPlanName && cust.serviceStatus !== 'none' ? escapeHtml(currentPlanName) : 'No active plan'}</span>
        </div>
        <div class="cwp-v2-cust-summary-item">
          <span class="cwp-v2-cust-summary-label">Assigned Staff</span>
          <span class="cwp-v2-cust-summary-val">${escapeHtml(staffName)}</span>
        </div>
        <div class="cwp-v2-cust-summary-item" style="grid-column: 1 / -1;">
          <span class="cwp-v2-cust-summary-label">Service Address</span>
          <span class="cwp-v2-cust-summary-val" style="font-weight:400; font-size:11.5px;">${escapeHtml(cust.address || 'No registered address')}</span>
        </div>
      </div>

      <!-- 8.3 Vehicle Cards -->
      <div>
        <div class="cwp-v2-cust-section-title">
          <span>Registered Vehicles (${vehList.length})</span>
          <button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-xs" id="v2BtnAddVehicleDirect">
            <span class="material-symbols-outlined" style="font-size:14px;">add</span>
            <span>Add Vehicle</span>
          </button>
        </div>
        <div class="cwp-v2-cust-vehicles-list">
          ${vehiclesHtml}
        </div>
      </div>

      ${(() => {
        const solarList = Array.isArray(cust.solarInstallations) ? cust.solarInstallations : [];
        const isSolarCat = /solar/i.test(cust.serviceCategory || cust.interestedService || '');
        if (solarList.length === 0 && !isSolarCat && !cust.panelCount) return '';
        const solarCardsHtml = solarList.length > 0
          ? solarList.map((s, idx) => `
              <div class="cwp-v2-cust-rich-vehicle-card" style="padding:10px; border-left:3px solid #f59e0b;">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                  <strong style="font-size:12.5px; color:#92400e;">Solar Array #${idx + 1} · ${escapeHtml(s.panel_count)} Panels</strong>
                  ${s.kw_load ? `<span class="cwp-v2-badge is-neutral" style="font-size:10.5px;">${escapeHtml(s.kw_load)} kW</span>` : ''}
                </div>
                ${s.address_text ? `<div style="font-size:11.5px; color:#64748b; margin-top:4px;">${escapeHtml(s.location_label || 'Location')}: ${escapeHtml(s.address_text)}</div>` : ''}
                ${s.notes ? `<div style="font-size:11.5px; color:#475569; margin-top:2px;">Notes: ${escapeHtml(s.notes)}</div>` : ''}
              </div>
            `).join('')
          : `<div style="font-size:12px; color:#64748b; padding:6px 0;">${cust.panelCount ? `Recorded Panel Count: ${escapeHtml(cust.panelCount)} panels (not yet linked as a Solar Installation record).` : 'No solar installations registered yet.'}</div>`;
        return `
          <div>
            <div class="cwp-v2-cust-section-title">
              <span>Solar Installations (${solarList.length})</span>
              <button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-xs" id="v2BtnManageSolarDirect">
                <span class="material-symbols-outlined" style="font-size:14px;">solar_power</span>
                <span>Manage Solar</span>
              </button>
            </div>
            <div class="cwp-v2-cust-vehicles-list">
              ${solarCardsHtml}
            </div>
          </div>
        `;
      })()}

      <div>
        <div class="cwp-v2-cust-section-title"><span>Active Bookings &amp; Packages</span></div>
        <div id="v2CustSeeBalance" aria-live="polite">Loading bookings…</div>
      </div>
      </div>

      <div class="cwp-v2-cust-tab-pane" data-cust-tab-pane="history">
        <div>
          <div class="cwp-v2-cust-section-title"><span>Service &amp; Job History</span></div>
          <div id="v2CustSeeHistory" aria-live="polite">Loading recorded service history…</div>
        </div>
      </div>

      <div class="cwp-v2-cust-tab-pane" data-cust-tab-pane="logs">
        <div>
          <div class="cwp-v2-cust-section-title" style="flex-wrap:wrap; gap:8px;">
            <span>Activity &amp; Incident Logs</span>
            <div id="v2CustTimelineFilters" style="display:flex; gap:6px;">
              <button type="button" class="cwp-v2-btn cwp-v2-btn-primary cwp-v2-btn-xs" data-tl-filter="all">All</button>
              <button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-xs" data-tl-filter="reschedule_exception">Reschedules &amp; Exceptions</button>
            </div>
          </div>
          <div id="v2CustTimelineBox" aria-live="polite">Loading activity logs…</div>
        </div>
      </div>
    `;

    document.getElementById('v2CustDetailTabs')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-cust-tab]');
      if (!btn) return;
      const target = btn.getAttribute('data-cust-tab');
      document.querySelectorAll('#v2CustDetailTabs .cwp-v2-cust-detail-tab').forEach(b => {
        const active = b === btn;
        b.classList.toggle('is-active', active);
        b.setAttribute('aria-selected', active ? 'true' : 'false');
      });
      document.querySelectorAll('#v2CustDetailScroll .cwp-v2-cust-tab-pane').forEach(p => {
        p.classList.toggle('is-active', p.getAttribute('data-cust-tab-pane') === target);
      });
      panel.scrollTop = 0;
    });

    bindDetailPanelEvents(cust);
    loadCustomerSeeInspector(cust);
  }

  async function loadCustomerSeeInspector(cust) {
    const balanceEl = document.getElementById('v2CustSeeBalance');
    const historyEl = document.getElementById('v2CustSeeHistory');
    if (!balanceEl || !historyEl) return;
    const customerId = cust.id;
    const formatSchedule = (freq) => {
      const f = String(freq || '').toLowerCase();
      if (f === 'daily') return 'Daily';
      if (f === 'alternate') return 'Alternate Days';
      if (f === 'weekly') return 'Weekly';
      if (f === 'biweekly') return 'Every 2 Weeks';
      if (f === 'monthly') return 'Monthly';
      if (f === 'one_time' || !f) return 'One-Time';
      return freq;
    };
    const formatCategoryTag = (cat) => {
      const c = String(cat || '').toLowerCase();
      if (c === 'dcc') return { label: 'DCC (Daily Cleaning)', bg: '#eff6ff', color: '#1d4ed8' };
      if (c === 'car_wash') return { label: 'Car Wash', bg: '#f0f9ff', color: '#0369a1' };
      if (c === 'solar') return { label: 'Solar Cleaning', bg: '#fffbeb', color: '#b45309' };
      if (c === 'detailing') return { label: 'Detailing', bg: '#f5f3ff', color: '#6d28d9' };
      return { label: cat || 'Service', bg: '#f1f5f9', color: '#334155' };
    };
    try {
      const res = await window.CWP_ADMIN_V2.api.request('getBookings', { customerId });
      if (document.getElementById('v2CustSeeBalance') !== balanceEl) return;
      const bookings = (res && Array.isArray(res.bookings)) ? res.bookings : [];
      const todayIst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      const todayMs = Date.parse(todayIst + 'T00:00:00Z');
      balanceEl.innerHTML = bookings.length ? `<div class="cwp-v2-cust-activity-list">${bookings.map(b => {
        const pkgOrSvc = b.package_name || b.service_name || 'Booking';
        const status = b.status || 'active';
        const endStr = b.end_date ? String(b.end_date).slice(0, 10) : '';
        const daysLeft = endStr ? Math.round((Date.parse(endStr + 'T00:00:00Z') - todayMs) / 86400000) : null;
        const expiryBadge = daysLeft === null ? ''
          : (daysLeft < 0 ? '<span class="cwp-v2-badge is-danger" style="font-size:10px; margin-left:6px;">Expired</span>'
          : (daysLeft === 0 ? '<span class="cwp-v2-badge is-danger" style="font-size:10px; margin-left:6px;">Expires Today</span>'
          : (daysLeft <= 5 ? `<span class="cwp-v2-badge is-warning" style="font-size:10px; margin-left:6px;">${daysLeft}d left</span>`
          : `<span class="cwp-v2-badge is-neutral" style="font-size:10px; margin-left:6px;">${daysLeft}d left</span>`)));
        const assetDesc = b.registration_no ? `Vehicle ${b.registration_no} (${b.seater_type === '5_plus_seater' ? '5+ Seater' : '5 Seater'})` : (b.panel_count ? `Solar (${b.panel_count} panels)` : 'Standard');
        const freqText = b.frequency ? `Schedule: ${formatSchedule(b.frequency)}` : '';
        const totalNum = Number(b.total_count ?? 0);
        const remNum = Number(b.remaining_count ?? 0);
        const doneNum = totalNum > 0 ? Math.max(0, totalNum - remNum) : 0;
        const pct = totalNum > 0 ? Math.min(100, Math.round((doneNum / totalNum) * 100)) : 0;
        const dateText = b.start_date ? `Valid: ${String(b.start_date).slice(0, 10)}${endStr ? ` → ${endStr}` : ''}` : '';
        const rawAmount = b.total_amount ?? b.price_charged;
        const priceText = (rawAmount !== null && rawAmount !== undefined && rawAmount !== '') ? `₹${Number(rawAmount).toLocaleString('en-IN')}` : '';
        const staffText = b.assigned_dcc_staff_name ? `Staff: ${b.assigned_dcc_staff_name}` : '';
        const details = [assetDesc, freqText, dateText, priceText, staffText].filter(Boolean).join(' · ');
        const progressHtml = totalNum > 0
          ? `<div style="margin-top:4px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:6px; padding:5px 8px;">
               <div style="display:flex; justify-content:space-between; font-size:11px; font-weight:600; color:#1e293b; margin-bottom:3px;">
                 <span>Used: ${doneNum} / ${totalNum}</span>
                 <span style="color:#0369a1;">${remNum} Left</span>
               </div>
               <div style="height:5px; background:#e2e8f0; border-radius:999px; overflow:hidden;">
                 <div style="width:${pct}%; height:100%; background:#2563eb; border-radius:999px;"></div>
               </div>
             </div>`
          : '';
        const canRedeem = status === 'active' && remNum > 0 && (daysLeft === null || daysLeft >= 0) && b.frequency !== 'daily' && b.frequency !== 'alternate';
        const redeemBtnHtml = canRedeem
          ? `<button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-xs" data-booking-card-redeem="${escapeHtml(b.id)}" data-redeem-booking-id="${escapeHtml(b.id)}">+ Schedule Visit (${remNum} left)</button>`
          : '';
        const editBtnHtml = `<button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-xs" data-edit-booking-id="${escapeHtml(b.id)}" title="Edit package, switch AMC to One-Time, or update visits & billing"><span class="material-symbols-outlined" style="font-size:13px;">edit</span><span>Edit Booking</span></button>`;
        const cancelBtnHtml = status === 'active'
          ? `<button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-xs" style="color:#dc2626;" data-cancel-booking-id="${escapeHtml(b.id)}" title="Cancel & settle this booking">Cancel</button>`
          : '';
        const actionsRowHtml = `<div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:6px;">${editBtnHtml}${redeemBtnHtml}${cancelBtnHtml}</div>`;
        return `<div class="cwp-v2-cust-activity-item"><span class="material-symbols-outlined cwp-v2-cust-activity-icon">assignment</span><div class="cwp-v2-cust-activity-info"><span class="cwp-v2-cust-activity-title">${escapeHtml(pkgOrSvc)} · ${escapeHtml(status)}${expiryBadge}</span><span class="cwp-v2-cust-activity-time">${escapeHtml(details)}</span><span class="cwp-v2-cust-activity-time">Payment: ${escapeHtml(b.payment_status || 'unpaid')}</span>${progressHtml}${actionsRowHtml}</div></div>`;
      }).join('')}</div>` : '<div class="cwp-v2-cust-activity-time">No active packages or bookings recorded for this customer.</div>';
      balanceEl.onclick = (e) => {
        if (e.target.closest('[data-see-retry]')) {
          loadCustomerSeeInspector(cust);
          return;
        }
        const editBtn = e.target.closest('[data-edit-booking-id]');
        if (editBtn) {
          const bid = editBtn.getAttribute('data-edit-booking-id');
          const bookingObj = bookings.find(item => String(item.id) === String(bid)) || null;
          if (window.CWP_ADMIN_V2.bookings && typeof window.CWP_ADMIN_V2.bookings.openEditBookingModal === 'function') {
            window.CWP_ADMIN_V2.bookings.openEditBookingModal(bookingObj || bid, {
              customer: cust,
              customerId,
              onSaved: async () => {
                await loadData(true);
                selectCustomer(customerId);
              }
            });
          }
          return;
        }
        const cancelBtn = e.target.closest('[data-cancel-booking-id]');
        if (cancelBtn) {
          const bid = cancelBtn.getAttribute('data-cancel-booking-id');
          const bookingObj = bookings.find(item => String(item.id) === String(bid)) || null;
          if (bookingObj && window.CWP_ADMIN_V2.bookings && typeof window.CWP_ADMIN_V2.bookings.openCancelCentralBooking === 'function') {
            window.CWP_ADMIN_V2.bookings.openCancelCentralBooking(bookingObj, {
              onSaved: async () => {
                await loadData(true);
                selectCustomer(customerId);
              }
            });
          }
          return;
        }
        const btn = e.target.closest('[data-redeem-booking-id]');
        if (!btn) return;
        const bid = btn.getAttribute('data-redeem-booking-id');
        if (window.CWP_ADMIN_V2.bookings && typeof window.CWP_ADMIN_V2.bookings.openCreateAndRedeem === 'function') {
          window.CWP_ADMIN_V2.bookings.openCreateAndRedeem(customerId, bid);
        }
      };
    } catch (error) {
      balanceEl.innerHTML = `<div class="cwp-v2-cust-activity-time" style="color:#dc2626; display:flex; align-items:center; justify-content:space-between; gap:8px;"><span>Bookings unavailable: ${escapeHtml(error.message)}</span><button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-xs" data-see-retry="1">Retry</button></div>`;
      balanceEl.onclick = (e) => {
        if (e.target.closest('[data-see-retry]')) loadCustomerSeeInspector(cust);
      };
    }

    try {
      const history = await window.CWP_ADMIN_V2.api.request('getCustomerServiceJobs', { customerId });
      if (document.getElementById('v2CustSeeHistory') !== historyEl) return;
      const consumables = Array.isArray(history.consumables) ? history.consumables : [];
      const formatShortDate = (isoStr) => {
        if (!isoStr) return '';
        const d = new Date(String(isoStr).slice(0, 10) + 'T00:00:00Z');
        if (isNaN(d.getTime())) return String(isoStr).slice(0, 10);
        return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' });
      };
      if (consumables.length && balanceEl) {
        // Hide duplicate '+ Schedule Visit' button on parent booking card when breakdown rows cover it
        const coveredBookingIds = new Set(consumables.filter(c => c.service_category !== 'dcc' && c.booking_id).map(c => String(c.booking_id)));
        coveredBookingIds.forEach(bid => {
          const dupBtn = balanceEl.querySelector(`[data-booking-card-redeem="${CSS.escape(bid)}"]`);
          if (dupBtn) dupBtn.style.display = 'none';
        });
        const consHtml = `
          <div style="margin-top:10px; padding-top:10px; border-top:1px dashed #cbd5e1;">
            <div style="font-size:11px; font-weight:700; color:#334155; margin-bottom:6px; text-transform:uppercase; letter-spacing:0.04em;">Service Usage &amp; Balance (DCC / Wash / Solar)</div>
            <div class="cwp-v2-cust-activity-list">
              ${consumables.map(c => {
                const isDcc = String(c.service_category || '').toLowerCase() === 'dcc';
                const tag = formatCategoryTag(c.service_category);
                if (isDcc) {
                  const cleaned = Math.max(0, Number(c.dcc_cleaned_count || c.consumed_qty || 0));
                  const skipped = Math.max(0, Number(c.dcc_exception_count || 0));
                  const cycleDays = Number(c.total_qty || 0) > 0 ? Number(c.total_qty) : (String(c.frequency || '').toLowerCase() === 'alternate' ? 15 : 30);
                  const remaining = Math.max(0, cycleDays - cleaned);
                  const pct = cycleDays > 0 ? Math.min(100, Math.round((cleaned / cycleDays) * 100)) : 0;
                  const subText = `Not Available / Missed: ${skipped} · Repeat: ${formatSchedule(c.frequency)} · Next Clean: Today`;
                  return `<div class="cwp-v2-cust-activity-item" style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:8px 10px;"><span class="material-symbols-outlined cwp-v2-cust-activity-icon" style="color:#0284c7;">directions_car</span><div class="cwp-v2-cust-activity-info" style="width:100%;"><div style="display:flex; align-items:center; justify-content:space-between; gap:6px; flex-wrap:wrap;"><span class="cwp-v2-cust-activity-title">${escapeHtml(c.service_name || tag.label)}</span><span style="font-size:10px; font-weight:600; padding:1px 6px; border-radius:999px; background:${tag.bg}; color:${tag.color};">${escapeHtml(tag.label)}</span></div><div style="display:flex; justify-content:space-between; font-size:11.5px; font-weight:600; color:#0f172a; margin-top:4px;"><span>Cleaned: ${cleaned} / ${cycleDays} Days</span><span style="color:#0369a1;">${remaining} Left</span></div><div style="height:5px; background:#e2e8f0; border-radius:999px; overflow:hidden; margin:4px 0;"><div style="width:${pct}%; height:100%; background:#0284c7; border-radius:999px;"></div></div><span class="cwp-v2-cust-activity-time">${escapeHtml(subText)}</span></div></div>`;
                }
                const total = Math.max(0, Number(c.total_qty || 0));
                const done = Math.max(0, Number(c.consumed_qty || 0));
                const sched = Math.max(0, Number(c.reserved_qty || 0));
                const avail = Math.max(0, total - sched - done);
                const pct = total > 0 ? Math.min(100, Math.round((done / total) * 100)) : 0;
                const dueIso = c.next_due_date ? String(c.next_due_date).slice(0, 10) : '';
                const todayIst = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
                const dueLabel = !dueIso
                  ? 'Ready Anytime'
                  : (avail > 0 && dueIso <= todayIst
                    ? `Due Now (Since ${formatShortDate(dueIso)})`
                    : `Next Due: ${formatShortDate(dueIso)}`);
                const schedBtn = avail > 0 && c.booking_id
                  ? `<button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-xs" data-redeem-booking-id="${escapeHtml(c.booking_id)}">+ Schedule ${escapeHtml(tag.label)} (${avail} left)</button>`
                  : '';
                const editConsBtn = c.booking_id
                  ? `<button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-xs" data-edit-booking-id="${escapeHtml(c.booking_id)}">Edit Plan</button>`
                  : '';
                const consActions = (schedBtn || editConsBtn)
                  ? `<div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:6px;">${schedBtn}${editConsBtn}</div>`
                  : '';
                return `<div class="cwp-v2-cust-activity-item" style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:8px 10px;"><span class="material-symbols-outlined cwp-v2-cust-activity-icon" style="color:${avail > 0 ? '#0284c7' : '#16a34a'};">${c.service_category === 'solar' ? 'solar_power' : 'local_car_wash'}</span><div class="cwp-v2-cust-activity-info" style="width:100%;"><div style="display:flex; align-items:center; justify-content:space-between; gap:6px; flex-wrap:wrap;"><span class="cwp-v2-cust-activity-title">${escapeHtml(c.service_name || tag.label)}</span><span style="font-size:10px; font-weight:600; padding:1px 6px; border-radius:999px; background:${tag.bg}; color:${tag.color};">${escapeHtml(tag.label)}</span></div><div style="display:flex; justify-content:space-between; font-size:11.5px; font-weight:600; color:#0f172a; margin-top:4px;"><span>Done: ${done} / ${total} Visits</span><span style="color:${avail > 0 ? '#0369a1' : '#16a34a'};">${avail} Left</span></div><div style="height:5px; background:#e2e8f0; border-radius:999px; overflow:hidden; margin:4px 0;"><div style="width:${pct}%; height:100%; background:${avail === 0 ? '#16a34a' : '#0284c7'}; border-radius:999px;"></div></div><span class="cwp-v2-cust-activity-time">Scheduled: ${sched} · Repeat: ${escapeHtml(formatSchedule(c.frequency))} · <span style="${avail > 0 && dueIso && dueIso <= todayIst ? 'color:#b45309; font-weight:600;' : ''}">${escapeHtml(dueLabel)}</span></span>${consActions}</div></div>`;
              }).join('')}
            </div>
          </div>`;
        balanceEl.insertAdjacentHTML('beforeend', consHtml);
      }
      const jobs = Array.isArray(history.all) ? history.all : (Array.isArray(history.jobs) ? history.jobs : []);
      historyEl.innerHTML = jobs.length ? `<div class="cwp-v2-cust-activity-list">${jobs.map(job => {
        const canonical = Boolean(job.service_payload && job.service_payload._seeManaged);
        const executionText = canonical ? (job.latest_execution_id ? `Execution ${job.latest_execution_id} · ${escapeHtml(job.latest_execution_outcome || 'recorded')}` : 'No canonical execution record') : 'Standard record';
        const proof = job.latest_proof_photos || {};
        const assignedStaff = job.assigned_staff_name || job.staff_name || job.assignedStaffName || 'Unassigned';
        const scheduled = [job.scheduled_date || 'Unscheduled', job.scheduled_time || job.scheduledTime].filter(Boolean).join(' · ');
        const proofText = job.latest_execution_id ? ` · Proof ${Array.isArray(proof.before) ? proof.before.length : 0} before / ${Array.isArray(proof.after) ? proof.after.length : 0} after` : '';
        const bookingId = job.id || job.jobId || job.job_id;
        const parentPlanId = job.booking_id || job.bookingId || null;
        const isTerminalJob = ['completed', 'verified', 'cancelled', 'unable_to_complete'].includes(String(job.status || '').toLowerCase());
        const canManualComplete = Boolean(bookingId && !isTerminalJob && window.CWP_ADMIN_V2.specialJobs && typeof window.CWP_ADMIN_V2.specialJobs.openStatusModal === 'function');
        return `<div class="cwp-v2-cust-activity-item"><span class="material-symbols-outlined cwp-v2-cust-activity-icon">${job.status === 'completed' ? 'check_circle' : 'event_note'}</span><div class="cwp-v2-cust-activity-info"><span class="cwp-v2-cust-activity-title">${escapeHtml(job.service_name_snapshot || job.service_type || 'Service booking')} · ${escapeHtml(job.status || 'unknown')}</span><span class="cwp-v2-cust-activity-time">${escapeHtml(scheduled)} · Staff ${escapeHtml(assignedStaff)} · Job ${escapeHtml(bookingId || '—')}</span><span class="cwp-v2-cust-activity-time">${executionText}${proofText}</span><div style="display:flex; flex-wrap:wrap; gap:6px; margin-top:4px;">${bookingId ? `<button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-xs" data-customer-booking-id="${escapeHtml(bookingId)}">View Booking</button>` : ''}${canManualComplete ? `<button type="button" class="cwp-v2-btn cwp-v2-btn-primary cwp-v2-btn-xs" data-customer-complete-job-id="${escapeHtml(bookingId)}">Mark Completed</button>` : ''}${parentPlanId ? `<button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-xs" data-customer-edit-plan-id="${escapeHtml(parentPlanId)}">Edit Plan / Booking</button>` : ''}</div></div></div>`;
      }).join('')}</div>` : '<div class="cwp-v2-cust-activity-time">No recorded service jobs.</div>';
    } catch (error) {
      historyEl.innerHTML = `<div class="cwp-v2-cust-activity-time" style="color:#dc2626; display:flex; align-items:center; justify-content:space-between; gap:8px;"><span>Service history unavailable: ${escapeHtml(error.message)}</span><button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-xs" data-see-retry="1">Retry</button></div>`;
      historyEl.onclick = (e) => {
        if (e.target.closest('[data-see-retry]')) loadCustomerSeeInspector(cust);
      };
    }

    const tlEl = document.getElementById('v2CustTimelineBox');
    const tlFilterBar = document.getElementById('v2CustTimelineFilters');
    if (tlEl) {
      try {
        const tlRes = await window.CWP_ADMIN_V2.api.request('getCustomerTimeline', { customerId, limit: 60 });
        if (document.getElementById('v2CustTimelineBox') !== tlEl) return;
        const allEvents = Array.isArray(tlRes?.events) ? tlRes.events : [];
        const renderTl = (filterMode = 'all') => {
          const list = filterMode === 'reschedule_exception'
            ? allEvents.filter(ev => ev.category === 'reschedule' || ev.category === 'exception')
            : allEvents;
          if (!list.length) {
            tlEl.innerHTML = `<div class="cwp-v2-cust-activity-time">${filterMode === 'all' ? 'No logged events yet.' : 'No reschedules or exceptions recorded.'}</div>`;
            return;
          }
          tlEl.innerHTML = `<div class="cwp-v2-cust-activity-list">${list.map(ev => {
            const dt = ev.timestamp ? new Date(ev.timestamp).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit', hour12: true }) : '—';
            const icon = ev.category === 'reschedule' ? 'event_repeat'
              : (ev.category === 'exception' ? 'warning'
              : (ev.category === 'completed' ? 'verified'
              : (ev.category === 'assignment' ? 'assignment_ind' : 'history')));
            const color = ev.category === 'exception' ? '#dc2626'
              : (ev.category === 'reschedule' ? '#d97706'
              : (ev.category === 'completed' ? '#16a34a' : '#1e40af'));
            return `<div class="cwp-v2-cust-activity-item"><span class="material-symbols-outlined cwp-v2-cust-activity-icon" style="color:${color};">${icon}</span><div class="cwp-v2-cust-activity-info"><span class="cwp-v2-cust-activity-title">${escapeHtml(ev.title || ev.action)}</span>${ev.details ? `<span class="cwp-v2-cust-activity-time">${escapeHtml(ev.details)}</span>` : ''}<span class="cwp-v2-cust-activity-time">${escapeHtml(dt)} · By ${escapeHtml(ev.actor || 'system')}</span></div></div>`;
          }).join('')}</div>`;
        };
        renderTl('all');
        if (tlFilterBar) {
          tlFilterBar.onclick = (e) => {
            const btn = e.target.closest('[data-tl-filter]');
            if (!btn) return;
            const mode = btn.getAttribute('data-tl-filter');
            tlFilterBar.querySelectorAll('[data-tl-filter]').forEach(b => {
              const active = b === btn;
              b.className = `cwp-v2-btn ${active ? 'cwp-v2-btn-primary' : 'cwp-v2-btn-ghost'} cwp-v2-btn-xs`;
            });
            renderTl(mode);
          };
        }
      } catch (err) {
        tlEl.innerHTML = `<div class="cwp-v2-cust-activity-time" style="color:#dc2626; display:flex; align-items:center; justify-content:space-between; gap:8px;"><span>Timeline unavailable: ${escapeHtml(err.message)}</span><button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-xs" data-see-retry="1">Retry</button></div>`;
        tlEl.onclick = (e) => {
          if (e.target.closest('[data-see-retry]')) loadCustomerSeeInspector(cust);
        };
      }
    }
  }

  function toggleVehicleExtra(idx) {
    const el = document.getElementById(`rvcExtra_${idx}`);
    if (el) {
      el.style.display = el.style.display === 'none' ? 'block' : 'none';
    }
  }

  function getColorHex(colorName) {
    const c = (colorName || '').toLowerCase().trim();
    if (c.includes('white')) return '#f8fafc';
    if (c.includes('black')) return '#0f172a';
    if (c.includes('silver') || c.includes('grey') || c.includes('gray')) return '#94a3b8';
    if (c.includes('red')) return '#ef4444';
    if (c.includes('blue')) return '#3b82f6';
    if (c.includes('brown')) return '#854d0e';
    if (c.includes('green')) return '#22c55e';
    if (c.includes('gold') || c.includes('yellow')) return '#eab308';
    return '#cbd5e1';
  }

  function parseVehicleStringToArray(vehStr, cust) {
    if (!vehStr) return [];
    const parts = vehStr.split(/\s*\/\s*/).map(p => p.trim()).filter(Boolean);
    return parts.map((p, idx) => {
      const match = p.match(/^([A-Za-z0-9\s]{4,14})(.*)$/);
      let plate = p;
      let model = cust.carMake || '';
      if (match) {
        plate = match[1].trim();
        if (match[2] && match[2].trim()) {
          model = match[2].trim().replace(/^[\(\-–—\s]+|[\)\s]+$/g, '');
        }
      }
      return {
        registration_no: plate,
        brand_or_model: model,
        car_make: model,
        car_color: cust.carColor || '',
        seater_type: cust.seaterType || '5_seater',
        is_primary: idx === 0
      };
    });
  }

  // -------------------------------------------------------------------------
  // 11. ADD CUSTOMER GUIDED WIZARD (5 STEPS)
  // -------------------------------------------------------------------------
  function syncAddressLabelField(typeSelectId, labelFieldId, labelInputId) {
    const typeEl = document.getElementById(typeSelectId);
    const labelField = document.getElementById(labelFieldId);
    const labelInput = document.getElementById(labelInputId);
    if (!typeEl || !labelField) return;
    const isOther = typeEl.value === 'other';
    labelField.style.display = isOther ? '' : 'none';
    if (!isOther && labelInput) {
      labelInput.value = '';
    }
  }

  function resolveAddressLabel(typeSelectId, labelInputId) {
    const addrType = document.getElementById(typeSelectId)?.value || 'primary';
    if (addrType === 'primary') return 'Home';
    if (addrType === 'office') return 'Office';
    const custom = (document.getElementById(labelInputId)?.value || '').trim();
    return custom || 'Other';
  }

  let custPhoneCheckTimer = null;
  let custPhoneCheckSeq = 0;

  function clearAddCustPhoneMatchBanner() {
    const banner = document.getElementById('v2AddCustPhoneMatchBanner');
    if (banner) {
      banner.hidden = true;
      banner.innerHTML = '';
      banner.className = 'cwp-v2-phone-match-banner cwp-v2-form-col-full';
    }
  }

  function renderAddCustPhoneMatchBanner(matchType, matchRecord) {
    const banner = document.getElementById('v2AddCustPhoneMatchBanner');
    if (!banner || !matchRecord) {
      clearAddCustPhoneMatchBanner();
      return;
    }
    const isLead = matchType === 'lead';
    const name = matchRecord.name || (isLead ? 'Existing Lead' : 'Existing Customer');
    const detail = isLead
      ? `Stage: ${matchRecord.leadStatus || 'open'}${matchRecord.interestedService ? ' • ' + matchRecord.interestedService : ''}`
      : (matchRecord.customerCode ? `Code: ${matchRecord.customerCode}` : '');
    const btnLabel = isLead ? 'Open in Leads' : 'Open Customer';
    const iconName = isLead ? 'person_search' : 'person_check';
    const title = isLead ? 'Already Present in Leads Pipeline' : 'Customer Already Exists';

    banner.className = `cwp-v2-phone-match-banner cwp-v2-form-col-full ${isLead ? 'is-lead' : 'is-customer'}`;
    banner.innerHTML = `
      <div class="cwp-v2-phone-match-banner-body">
        <span class="material-symbols-outlined" aria-hidden="true">${iconName}</span>
        <div>
          <span class="cwp-v2-phone-match-banner-title">${title}</span>
          <span class="cwp-v2-phone-match-banner-sub">${escapeHtml(name)}${detail ? ' • ' + escapeHtml(detail) : ''}</span>
        </div>
      </div>
      <button type="button" class="cwp-v2-phone-match-banner-btn" data-match-jump="${isLead ? 'lead' : 'customer'}" data-match-id="${escapeHtml(matchRecord.id || '')}">
        <span>${btnLabel}</span>
        <span class="material-symbols-outlined" style="font-size:15px;" aria-hidden="true">arrow_forward</span>
      </button>
    `;
    banner.hidden = false;

    const jumpBtn = banner.querySelector('[data-match-jump]');
    if (jumpBtn) {
      jumpBtn.addEventListener('click', () => {
        const targetId = jumpBtn.getAttribute('data-match-id');
        if (window.CWP_ADMIN_V2.overlay) {
          window.CWP_ADMIN_V2.overlay.close('v2ModalAddCustomer');
        }
        if (isLead) {
          if (window.CWP_ADMIN_V2.leads && typeof window.CWP_ADMIN_V2.leads.focusLead === 'function') {
            window.CWP_ADMIN_V2.leads.focusLead(targetId);
          } else if (window.CWP_ADMIN_V2.shell && typeof window.CWP_ADMIN_V2.shell.navigateTo === 'function') {
            window.CWP_ADMIN_V2.shell.navigateTo('leads');
          }
        } else {
          focusCustomer(targetId);
        }
      });
    }
  }

  async function checkAddCustPhoneMatch(rawPhone) {
    const cleanPhone = String(rawPhone || '').replace(/\D/g, '').slice(-10);
    if (!/^[6-9]\d{9}$/.test(cleanPhone)) {
      clearAddCustPhoneMatchBanner();
      return null;
    }
    const seq = ++custPhoneCheckSeq;
    try {
      const res = await window.CWP_ADMIN_V2.api.request('lookupPhoneMatch', { phone: cleanPhone });
      if (seq !== custPhoneCheckSeq) return null;
      if (res && res.customer) {
        renderAddCustPhoneMatchBanner('customer', res.customer);
        return { type: 'customer', record: res.customer };
      }
      if (res && res.lead) {
        renderAddCustPhoneMatchBanner('lead', res.lead);
        return { type: 'lead', record: res.lead };
      }
      clearAddCustPhoneMatchBanner();
      return null;
    } catch (_err) {
      return null;
    }
  }

  async function focusCustomer(customerId) {
    if (!customerId) return;
    if (window.CWP_ADMIN_V2.shell && typeof window.CWP_ADMIN_V2.shell.navigateTo === 'function') {
      window.CWP_ADMIN_V2.shell.navigateTo('customers');
    }
    const exists = (state.allCustomers || []).some(c => c.id === customerId || c.customerCode === customerId);
    if (!exists) {
      await loadData(true);
    }
    selectCustomer(customerId);
  }

  function openAddCustomerModal() {
    state.addWizard.currentStep = 1;
    state.addWizard.assetMode = 'vehicle';
    state.addWizard.vehicles = [
      { registrationNo: '', carMake: '', carColor: 'White', seaterType: '5_seater', isPrimary: true }
    ];
    state.addWizard.solars = [
      { panelCount: '', kwLoad: '', notes: '' }
    ];

    // Reset wizard fields
    const form = document.getElementById('v2AddCustomerForm');
    if (form) form.reset();
    clearAddCustPhoneMatchBanner();
    syncAddressLabelField('v2AddCustAddrType', 'v2AddCustAddrLabelField', 'v2AddCustAddrLabel');

    const modeEl = document.getElementById('v2AddCustAssetMode');
    if (modeEl) modeEl.value = 'vehicle';

    const startDateInput = document.getElementById('v2AddCustStartDate');
    if (startDateInput) startDateInput.value = new Date().toISOString().split('T')[0];
    const priceInput = document.getElementById('v2AddCustPrice');
    if (priceInput) {
      priceInput.value = '';
      priceInput.dataset.autoFilled = 'true';
    }

    ensurePackagesLoaded();
    populatePackagesDropdowns();
    populateRoutesDropdowns();
    syncWizardAssetMode();
    syncWizardOperationsStep();
    renderWizardVehicles();
    renderWizardSolars();
    goToAddCustomerStep(1);

    if (window.CWP_ADMIN_V2.overlay) {
      window.CWP_ADMIN_V2.overlay.open('v2ModalAddCustomer');
    }
  }

  function syncWizardAssetMode() {
    const modeEl = document.getElementById('v2AddCustAssetMode');
    const mode = modeEl ? modeEl.value : 'vehicle';
    state.addWizard.assetMode = mode;

    const step2Label = document.getElementById('v2WizardStep2Label');
    if (step2Label) {
      if (mode === 'solar') step2Label.textContent = 'Solar Setup';
      else if (mode === 'both') step2Label.textContent = 'Assets';
      else if (mode === 'none') step2Label.textContent = 'Assets (Skip)';
      else step2Label.textContent = 'Vehicles';
    }

    const vehSec = document.getElementById('v2WizardVehiclesSection');
    const solarSec = document.getElementById('v2WizardSolarSection');
    const noAssetSec = document.getElementById('v2WizardNoAssetSection');
    if (vehSec) vehSec.style.display = (mode === 'vehicle' || mode === 'both') ? '' : 'none';
    if (solarSec) {
      solarSec.style.display = (mode === 'solar' || mode === 'both') ? '' : 'none';
      solarSec.style.marginTop = mode === 'both' ? '14px' : '0';
    }
    if (noAssetSec) noAssetSec.style.display = mode === 'none' ? 'flex' : 'none';

    const catSelect = document.getElementById('v2AddCustCategory');
    if (catSelect) {
      if (mode === 'solar' && catSelect.value !== 'solar') {
        catSelect.value = 'solar';
      } else if (mode === 'vehicle' && catSelect.value === 'solar') {
        catSelect.value = 'dcc';
      }
    }
  }

  function goToAddCustomerStep(stepNum) {
    if (stepNum < 1 || stepNum > 5) return;

    // Validate current step before advancing
    if (stepNum > state.addWizard.currentStep) {
      const valid = validateAddCustomerStep(state.addWizard.currentStep);
      if (!valid) return;
    }

    state.addWizard.currentStep = stepNum;

    // Update stepper UI
    const steps = document.querySelectorAll('.cwp-v2-wizard-step');
    steps.forEach(s => {
      const num = parseInt(s.getAttribute('data-step'), 10);
      s.classList.remove('is-active');
      if (num === stepNum) {
        s.classList.add('is-active');
        s.setAttribute('aria-current', 'step');
      } else if (num < stepNum) {
        s.classList.add('is-completed');
        s.removeAttribute('aria-current');
      } else {
        s.classList.remove('is-completed');
        s.removeAttribute('aria-current');
      }
    });

    // Update panes UI
    const panes = document.querySelectorAll('.cwp-v2-wizard-pane');
    panes.forEach(p => {
      const num = parseInt(p.getAttribute('data-step-pane'), 10);
      p.classList.toggle('is-active', num === stepNum);
    });

    // Update buttons
    const prevBtn = document.getElementById('v2WizardBtnPrev');
    const nextBtn = document.getElementById('v2WizardBtnNext');
    const submitBtn = document.getElementById('v2WizardBtnSubmit');
    const submitBookBtn = document.getElementById('v2WizardBtnSubmitAndBook');

    if (prevBtn) prevBtn.style.display = stepNum === 1 ? 'none' : 'inline-flex';
    if (nextBtn) nextBtn.style.display = stepNum === 5 ? 'none' : 'inline-flex';
    if (submitBtn) submitBtn.style.display = stepNum === 5 ? 'inline-flex' : 'none';
    if (submitBookBtn) submitBookBtn.style.display = stepNum === 5 ? 'inline-flex' : 'none';

    if (stepNum === 2) {
      syncWizardAssetMode();
    } else if (stepNum === 3) {
      syncWizardVehiclesFromInputs();
      syncWizardSolarsFromInputs();
      populatePackagesDropdowns();
      updatePackageSummary();
    } else if (stepNum === 4) {
      syncWizardOperationsStep();
    } else if (stepNum === 5) {
      populateReviewStep();
    }
  }

  function validateAddCustomerStep(step) {
    let isValid = true;

    if (step === 1) {
      const nameInput = document.getElementById('v2AddCustName');
      const phoneInput = document.getElementById('v2AddCustPhone');
      const addrInput = document.getElementById('v2AddCustAddress');

      if (!nameInput || !nameInput.value.trim()) {
        showFieldError('v2AddCustNameField', 'Customer name is required.');
        isValid = false;
      } else {
        clearFieldError('v2AddCustNameField');
      }

      if (!phoneInput || !isValidIndianPhone(phoneInput.value.trim())) {
        showFieldError('v2AddCustPhoneField', 'Valid 10-digit Indian mobile number required (starting 6-9).');
        isValid = false;
      } else {
        clearFieldError('v2AddCustPhoneField');
      }

      if (!addrInput || !addrInput.value.trim()) {
        showFieldError('v2AddCustAddressField', 'Service address is required.');
        isValid = false;
      } else {
        clearFieldError('v2AddCustAddressField');
      }
    } else if (step === 2) {
      const mode = state.addWizard.assetMode || 'vehicle';
      if (mode === 'vehicle' || mode === 'both') {
        syncWizardVehiclesFromInputs();
        if (state.addWizard.vehicles.length === 0) {
          if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.warning('Please add at least one vehicle.');
          isValid = false;
        } else {
          const check = validateVehicleListPlates(state.addWizard.vehicles);
          if (!check.valid) {
            if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.warning(check.error);
            isValid = false;
          } else {
            renderWizardVehicles();
          }
        }
      }
      if (isValid && (mode === 'solar' || mode === 'both')) {
        syncWizardSolarsFromInputs();
        if (state.addWizard.solars.length === 0) {
          if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.warning('Please add at least one solar installation.');
          isValid = false;
        } else {
          for (let i = 0; i < state.addWizard.solars.length; i++) {
            const s = state.addWizard.solars[i];
            const panels = parseInt(s.panelCount, 10);
            if (!Number.isInteger(panels) || panels <= 0) {
              if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.warning(`Solar Array #${i + 1}: Please enter a valid number of solar panels (> 0).`);
              isValid = false;
              break;
            }
            if (s.kwLoad !== '' && s.kwLoad !== null && s.kwLoad !== undefined) {
              const kw = Number(s.kwLoad);
              if (!Number.isFinite(kw) || kw <= 0) {
                if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.warning(`Solar Array #${i + 1}: Capacity (kW) must be greater than 0.`);
                isValid = false;
                break;
              }
            }
          }
        }
      }
    }

    return isValid;
  }

  function showFieldError(fieldId, msg) {
    const f = document.getElementById(fieldId);
    if (f) {
      f.classList.add('has-error');
      const err = f.querySelector('.cwp-v2-field-error');
      if (err) err.textContent = msg;
    }
  }

  function clearFieldError(fieldId) {
    const f = document.getElementById(fieldId);
    if (f) {
      f.classList.remove('has-error');
      const err = f.querySelector('.cwp-v2-field-error');
      if (err) err.textContent = '';
    }
  }

  function renderWizardVehicles() {
    const container = document.getElementById('v2WizardVehiclesContainer');
    if (!container) return;

    let html = '';
    state.addWizard.vehicles.forEach((v, idx) => {
      const vehPhoto = v.photoUrl || v.photo || '';
      const isPending = Boolean(v.platePending) || isPendingPlate(v.registrationNo || '');
      html += `
        <div class="cwp-v2-cust-rich-vehicle-card" data-wiz-idx="${idx}" style="padding:10px;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
            <strong style="font-size:12px;">Vehicle #${idx + 1} ${isPending ? '<span class="cwp-v2-plate-pending-badge" style="margin-left:6px;">Plate Pending</span>' : ''}</strong>
            ${state.addWizard.vehicles.length > 1 ? `
              <button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-xs" onclick="window.CWP_ADMIN_V2.customers.removeWizardVehicle(${idx})" style="color:#dc2626;">
                <span class="material-symbols-outlined" style="font-size:14px;">delete</span>
                <span>Remove</span>
              </button>
            ` : ''}
          </div>
          <div class="cwp-v2-form-grid">
            <div class="cwp-v2-field">
              <label class="${isPending ? '' : 'is-required'}">Registration Number</label>
              <input type="text" class="cwp-v2-input wiz-veh-reg" value="${isPending ? '' : escapeHtml(v.registrationNo)}" placeholder="${isPending ? 'Will be saved as Plate Pending' : 'UP32 AB 1234'}" ${isPending ? 'disabled' : 'required'} />
              <label class="cwp-v2-pending-plate-toggle">
                <input type="checkbox" class="wiz-veh-pending-chk" ${isPending ? 'checked' : ''} onchange="window.CWP_ADMIN_V2.customers.toggleWizardVehiclePending(${idx}, this.checked)" />
                <span>Car number not available yet</span>
              </label>
            </div>
            <div class="cwp-v2-field">
              <label>Make &amp; Model</label>
              <input type="text" class="cwp-v2-input wiz-veh-make" value="${escapeHtml(v.carMake)}" placeholder="Hyundai Creta" />
            </div>
            <div class="cwp-v2-field">
              <label>Vehicle Colour</label>
              <select class="cwp-v2-select wiz-veh-color">
                ${renderColorOptionsHtml(v.carColor || v.car_color || v.color)}
              </select>
            </div>
            <div class="cwp-v2-field">
              <label>Seater Type</label>
              <select class="cwp-v2-select wiz-veh-seater">
                <option value="5_seater" ${v.seaterType === '5_seater' ? 'selected' : ''}>5 Seater</option>
                <option value="5_plus_seater" ${v.seaterType === '5_plus_seater' ? 'selected' : ''}>5+ Seater</option>
              </select>
            </div>
            <div class="cwp-v2-field cwp-v2-form-col-full" style="margin-top:2px;">
              <label>Vehicle Photo (Optional)</label>
              <div class="wiz-veh-photo-zone" style="display:flex; align-items:center; gap:10px; border:1px dashed #cbd5e1; border-radius:6px; padding:6px 10px; background:#f8fafc;">
                <input type="file" class="wiz-veh-photo-file" accept="image/*" capture="environment" style="display:none;" onchange="window.CWP_ADMIN_V2.customers.handleWizardVehiclePhoto(event, ${idx})" />
                ${vehPhoto ? `
                  <img src="${escapeHtml(vehPhoto)}" alt="Vehicle" style="width:44px; height:44px; object-fit:cover; border-radius:4px; border:1px solid #cbd5e1;" />
                  <div style="flex:1; font-size:12px; color:#334155;">Photo selected</div>
                  <button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-xs" onclick="window.CWP_ADMIN_V2.customers.removeWizardVehiclePhoto(${idx})" style="color:#dc2626;">
                    <span class="material-symbols-outlined" style="font-size:14px;">delete</span>
                    <span>Remove</span>
                  </button>
                ` : `
                  <button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-xs" onclick="this.previousElementSibling.click()">
                    <span class="material-symbols-outlined" style="font-size:14px;">add_a_photo</span>
                    <span>Upload / Take Photo</span>
                  </button>
                  <span style="font-size:11px; color:#64748b;">Optional photo for cleaner &amp; staff</span>
                `}
              </div>
            </div>
          </div>
        </div>
      `;
    });

    container.innerHTML = html;
  }

  async function handleWizardVehiclePhoto(event, idx) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    try {
      syncWizardVehiclesFromInputs();
      const compressed = await readAndCompressImage(file);
      if (state.addWizard.vehicles[idx]) {
        state.addWizard.vehicles[idx].photo = compressed;
        state.addWizard.vehicles[idx].photoUrl = compressed;
        state.addWizard.vehicles[idx].photo_url = compressed;
      }
      renderWizardVehicles();
    } catch (err) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.error('Could not process photo: ' + err.message);
    }
  }

  function removeWizardVehiclePhoto(idx) {
    syncWizardVehiclesFromInputs();
    if (state.addWizard.vehicles[idx]) {
      delete state.addWizard.vehicles[idx].photo;
      delete state.addWizard.vehicles[idx].photoUrl;
      delete state.addWizard.vehicles[idx].photo_url;
    }
    renderWizardVehicles();
  }

  function addWizardVehicle() {
    syncWizardVehiclesFromInputs();
    state.addWizard.vehicles.push({
      registrationNo: '',
      carMake: '',
      carColor: 'White',
      seaterType: '5_seater',
      isPrimary: false
    });
    renderWizardVehicles();
  }

  function removeWizardVehicle(idx) {
    syncWizardVehiclesFromInputs();
    if (state.addWizard.vehicles.length <= 1) return;
    state.addWizard.vehicles.splice(idx, 1);
    renderWizardVehicles();
  }

  function syncWizardVehiclesFromInputs() {
    const cards = document.querySelectorAll('#v2WizardVehiclesContainer .cwp-v2-cust-rich-vehicle-card');
    cards.forEach((card, idx) => {
      const reg = card.querySelector('.wiz-veh-reg')?.value || '';
      const isPending = Boolean(card.querySelector('.wiz-veh-pending-chk')?.checked);
      const make = card.querySelector('.wiz-veh-make')?.value || '';
      const color = card.querySelector('.wiz-veh-color')?.value || 'White';
      const seater = card.querySelector('.wiz-veh-seater')?.value || '5_seater';

      if (state.addWizard.vehicles[idx]) {
        state.addWizard.vehicles[idx].platePending = isPending;
        state.addWizard.vehicles[idx].registrationNo = isPending
          ? (isPendingPlate(state.addWizard.vehicles[idx].registrationNo) ? state.addWizard.vehicles[idx].registrationNo : `PENDING-${idx + 1}`)
          : reg.trim().toUpperCase();
        state.addWizard.vehicles[idx].carMake = make.trim();
        state.addWizard.vehicles[idx].carColor = color;
        state.addWizard.vehicles[idx].seaterType = seater;
      }
    });
  }

  function toggleWizardVehiclePending(idx, checked) {
    syncWizardVehiclesFromInputs();
    if (!state.addWizard.vehicles[idx]) return;
    state.addWizard.vehicles[idx].platePending = Boolean(checked);
    state.addWizard.vehicles[idx].registrationNo = checked ? `PENDING-${idx + 1}` : '';
    renderWizardVehicles();
  }

  function renderWizardSolars() {
    const container = document.getElementById('v2WizardSolarContainer');
    if (!container) return;

    let html = '';
    state.addWizard.solars.forEach((s, idx) => {
      html += `
        <div class="cwp-v2-cust-rich-vehicle-card wiz-solar-card" data-wiz-solar-idx="${idx}" style="padding:10px; border-left:3px solid #f59e0b;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
            <strong style="font-size:12px;">Solar Array #${idx + 1}</strong>
            ${state.addWizard.solars.length > 1 ? `
              <button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-xs" onclick="window.CWP_ADMIN_V2.customers.removeWizardSolar(${idx})" style="color:#dc2626;">
                <span class="material-symbols-outlined" style="font-size:14px;">delete</span>
                <span>Remove</span>
              </button>
            ` : ''}
          </div>
          <div class="cwp-v2-form-grid">
            <div class="cwp-v2-field">
              <label class="is-required">Number of Panels</label>
              <input type="number" class="cwp-v2-input wiz-solar-panels" min="1" step="1" value="${escapeHtml(s.panelCount || '')}" placeholder="e.g. 20" required />
            </div>
            <div class="cwp-v2-field">
              <label>Capacity (kW Load, Optional)</label>
              <input type="number" class="cwp-v2-input wiz-solar-kw" min="0.1" step="0.1" value="${escapeHtml(s.kwLoad || '')}" placeholder="e.g. 10.0" />
            </div>
            <div class="cwp-v2-field cwp-v2-form-col-full">
              <label>Roof / Installation Notes (Optional)</label>
              <input type="text" class="cwp-v2-input wiz-solar-notes" value="${escapeHtml(s.notes || '')}" placeholder="e.g. RCC Roof, 3rd Floor, Water tap available" />
            </div>
          </div>
        </div>
      `;
    });

    container.innerHTML = html;
  }

  function addWizardSolar() {
    syncWizardSolarsFromInputs();
    state.addWizard.solars.push({ panelCount: '', kwLoad: '', notes: '' });
    renderWizardSolars();
  }

  function removeWizardSolar(idx) {
    syncWizardSolarsFromInputs();
    if (state.addWizard.solars.length <= 1) return;
    state.addWizard.solars.splice(idx, 1);
    renderWizardSolars();
  }

  function syncWizardSolarsFromInputs() {
    const cards = document.querySelectorAll('#v2WizardSolarContainer .wiz-solar-card');
    cards.forEach((card, idx) => {
      const panels = card.querySelector('.wiz-solar-panels')?.value || '';
      const kw = card.querySelector('.wiz-solar-kw')?.value || '';
      const notes = card.querySelector('.wiz-solar-notes')?.value || '';
      if (state.addWizard.solars[idx]) {
        state.addWizard.solars[idx].panelCount = panels.trim();
        state.addWizard.solars[idx].kwLoad = kw.trim();
        state.addWizard.solars[idx].notes = notes.trim();
      }
    });
  }

  function populateReviewStep() {
    syncWizardVehiclesFromInputs();
    syncWizardSolarsFromInputs();

    const name = document.getElementById('v2AddCustName')?.value.trim() || '—';
    const phone = document.getElementById('v2AddCustPhone')?.value.trim() || '—';
    const altPhone = document.getElementById('v2AddCustAltPhone')?.value.trim() || 'None';
    const address = document.getElementById('v2AddCustAddress')?.value.trim() || '—';
    const category = document.getElementById('v2AddCustCategory')?.value || 'dcc';
    const pkgSelect = document.getElementById('v2AddCustPackage');
    const pkgVal = pkgSelect?.value || '';
    const pkgText = pkgSelect?.selectedOptions?.[0]?.text || '';
    const hasInitialPkg = Boolean(pkgVal && pkgVal !== 'none' && pkgVal !== 'None' && category !== 'none');
    const pkg = hasInitialPkg ? (pkgText || pkgVal) : 'No Initial Package';
    const catMap = {
      'dcc': 'Daily Car Cleaning (DCC)',
      'car_wash': 'Car Washing',
      'solar': 'Solar Panel Cleaning',
      'detailing': 'Detailing',
      'none': 'Profile Only'
    };
    const categoryLabel = catMap[category] || category;
    const startDate = hasInitialPkg ? (document.getElementById('v2AddCustStartDate')?.value || 'Today') : '—';
    const rawPrice = document.getElementById('v2AddCustPrice')?.value;
    const agreedPrice = hasInitialPkg ? (rawPrice ? `₹${Number(rawPrice).toLocaleString('en-IN')}` : 'As per plan') : '—';
    const billingCycle = hasInitialPkg ? (document.getElementById('v2AddCustBillingCycle')?.selectedOptions[0]?.text || 'Monthly Pre-paid') : '—';
    const paymentStatus = hasInitialPkg ? (document.getElementById('v2AddCustPaymentStatus')?.selectedOptions[0]?.text || 'Pending / Unpaid') : '—';
    const staff = document.getElementById('v2AddCustStaff')?.selectedOptions[0]?.text || 'Unassigned';
    const route = document.getElementById('v2AddCustRoute')?.value || 'Auto-Route';
    const scheduledDate = document.getElementById('v2AddCustScheduledDate')?.value || 'On-Demand / Unscheduled';
    const isDccCat = category === 'dcc';

    const revContainer = document.getElementById('v2WizardReviewContainer');
    if (!revContainer) return;

    const mode = state.addWizard.assetMode || 'vehicle';
    const hasVeh = mode === 'vehicle' || mode === 'both';
    const hasSolar = mode === 'solar' || mode === 'both';

    let vehSummary = hasVeh ? state.addWizard.vehicles.map((v) => {
      const seaterLabel = v.seaterType === '5_plus_seater' ? '5+ Seater' : '5 Seater';
      return `• ${v.registrationNo || 'No Plate'} (${v.carMake || 'Car'}, ${v.carColor}, ${seaterLabel})`;
    }).join('<br/>') : '';

    let solarSummary = hasSolar ? state.addWizard.solars.map((s, i) => {
      const kwTxt = s.kwLoad ? ` · ${s.kwLoad} kW` : '';
      const notesTxt = s.notes ? ` (${s.notes})` : '';
      return `• Array #${i + 1}: ${s.panelCount || '0'} Panels${kwTxt}${notesTxt}`;
    }).join('<br/>') : '';

    revContainer.innerHTML = `
      <div class="cwp-v2-cust-summary-grid" style="padding:12px;">
        <div class="cwp-v2-cust-summary-item">
          <span class="cwp-v2-cust-summary-label">Customer Name</span>
          <span class="cwp-v2-cust-summary-val">${escapeHtml(name)}</span>
        </div>
        <div class="cwp-v2-cust-summary-item">
          <span class="cwp-v2-cust-summary-label">Primary Mobile</span>
          <span class="cwp-v2-cust-summary-val">${formatPhoneDisplay(phone)}</span>
        </div>
        <div class="cwp-v2-cust-summary-item">
          <span class="cwp-v2-cust-summary-label">Alternate Contact</span>
          <span class="cwp-v2-cust-summary-val">${escapeHtml(altPhone)}</span>
        </div>
        <div class="cwp-v2-cust-summary-item">
          <span class="cwp-v2-cust-summary-label">Selected Plan</span>
          <span class="cwp-v2-cust-summary-val">${escapeHtml(pkg)} (${escapeHtml(categoryLabel)})</span>
        </div>
        <div class="cwp-v2-cust-summary-item">
          <span class="cwp-v2-cust-summary-label">Plan Start &amp; Terms</span>
          <span class="cwp-v2-cust-summary-val">${escapeHtml(startDate)} &bull; ${escapeHtml(billingCycle)}</span>
        </div>
        <div class="cwp-v2-cust-summary-item">
          <span class="cwp-v2-cust-summary-label">Agreed Amount &amp; Payment</span>
          <span class="cwp-v2-cust-summary-val">${escapeHtml(agreedPrice)} &bull; ${escapeHtml(paymentStatus)}</span>
        </div>
        <div class="cwp-v2-cust-summary-item" style="grid-column:1 / -1;">
          <span class="cwp-v2-cust-summary-label">Service Address</span>
          <span class="cwp-v2-cust-summary-val">${escapeHtml(address)}</span>
        </div>
        <div class="cwp-v2-cust-summary-item">
          <span class="cwp-v2-cust-summary-label">${isDccCat ? 'Route / Zone' : 'Preferred Visit Date'}</span>
          <span class="cwp-v2-cust-summary-val">${escapeHtml(isDccCat ? route : scheduledDate)}</span>
        </div>
        <div class="cwp-v2-cust-summary-item">
          <span class="cwp-v2-cust-summary-label">Assigned Staff</span>
          <span class="cwp-v2-cust-summary-val">${escapeHtml(staff)}</span>
        </div>
        ${hasVeh ? `
          <div class="cwp-v2-cust-summary-item" style="grid-column:1 / -1;">
            <span class="cwp-v2-cust-summary-label">Vehicles (${state.addWizard.vehicles.length})</span>
            <span class="cwp-v2-cust-summary-val" style="font-weight:400; line-height:1.5;">${vehSummary}</span>
          </div>
        ` : ''}
        ${hasSolar ? `
          <div class="cwp-v2-cust-summary-item" style="grid-column:1 / -1;">
            <span class="cwp-v2-cust-summary-label">Solar Installations (${state.addWizard.solars.length})</span>
            <span class="cwp-v2-cust-summary-val" style="font-weight:400; line-height:1.5;">${solarSummary}</span>
          </div>
        ` : ''}
        ${!hasVeh && !hasSolar ? `
          <div class="cwp-v2-cust-summary-item" style="grid-column:1 / -1;">
            <span class="cwp-v2-cust-summary-label">Assets</span>
            <span class="cwp-v2-cust-summary-val" style="font-weight:400; color:#64748b;">None added during onboarding (can be added later)</span>
          </div>
        ` : ''}
      </div>
    `;
  }

  async function submitAddCustomer(opts = {}) {
    syncWizardVehiclesFromInputs();
    syncWizardSolarsFromInputs();

    const name = document.getElementById('v2AddCustName')?.value.trim();
    const phone = document.getElementById('v2AddCustPhone')?.value.trim();
    const altPhone = document.getElementById('v2AddCustAltPhone')?.value.trim();
    const email = document.getElementById('v2AddCustEmail')?.value.trim();
    const addrLabel = resolveAddressLabel('v2AddCustAddrType', 'v2AddCustAddrLabel');
    const addrType = document.getElementById('v2AddCustAddrType')?.value || 'primary';
    const address = document.getElementById('v2AddCustAddress')?.value.trim();
    const mapsUrl = document.getElementById('v2AddCustMapsUrl')?.value.trim();
    const parking = document.getElementById('v2AddCustParking')?.value.trim();
    const category = document.getElementById('v2AddCustCategory')?.value || 'dcc';
    const pkgSelect = document.getElementById('v2AddCustPackage');
    const pkg = pkgSelect?.value || 'DCC ONLY';
    const selectedPkgOption = pkgSelect ? pkgSelect.options[pkgSelect.selectedIndex] : null;
    const packageId = selectedPkgOption ? selectedPkgOption.getAttribute('data-pkg-id') : null;
    const startDate = document.getElementById('v2AddCustStartDate')?.value || new Date().toISOString().split('T')[0];
    const rawPrice = parseFloat(document.getElementById('v2AddCustPrice')?.value);
    const agreedPrice = !isNaN(rawPrice) && rawPrice >= 0 ? rawPrice : null;
    const billingCycle = document.getElementById('v2AddCustBillingCycle')?.value || 'monthly';
    const rawPaymentStatus = document.getElementById('v2AddCustPaymentStatus')?.value || 'unpaid';
    const paymentStatus = ['paid', 'partial', 'unpaid'].includes(rawPaymentStatus) ? rawPaymentStatus : (['cash', 'upi', 'package_covered'].includes(rawPaymentStatus) ? 'paid' : 'unpaid');
    const staffId = document.getElementById('v2AddCustStaff')?.value || '';
    const route = document.getElementById('v2AddCustRoute')?.value || '';
    const scheduledDate = document.getElementById('v2AddCustScheduledDate')?.value || '';
    const notes = document.getElementById('v2AddCustNotes')?.value.trim();

    if (!name || !isValidIndianPhone(phone) || !address) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.error('Please complete required fields.');
      goToAddCustomerStep(1);
      return;
    }

    const mode = state.addWizard.assetMode || 'vehicle';
    const includeVeh = mode === 'vehicle' || mode === 'both';
    const includeSolar = mode === 'solar' || mode === 'both';

    const activeVehicles = includeVeh
      ? state.addWizard.vehicles.filter(v => (v.registrationNo || '').trim())
      : [];
    const activeSolars = includeSolar
      ? state.addWizard.solars
          .map(s => ({
            panelCount: parseInt(s.panelCount, 10),
            kwLoad: (s.kwLoad !== '' && s.kwLoad !== null && s.kwLoad !== undefined) ? Number(s.kwLoad) : null,
            notes: s.notes || ''
          }))
          .filter(s => Number.isInteger(s.panelCount) && s.panelCount > 0)
      : [];

    const firstVeh = activeVehicles[0] || {};
    const vehSummaryParts = activeVehicles.map(v => `${v.registrationNo} ${v.carMake}`.trim()).filter(Boolean);
    const vehicleString = vehSummaryParts.join(' / ');

    const customerData = {
      customerName: name,
      customerNumber: getCleanPhone10(phone),
      altPhone: altPhone || '',
      email: email || '',
      address: address,
      addressLabel: addrLabel,
      label: addrLabel,
      locationName: addrLabel,
      addressType: addrType,
      googleMapsUrl: mapsUrl || null,
      parkingDetails: parking || null,
      serviceCategory: category,
      packageId: packageId || null,
      packageType: pkg,
      packageName: pkg,
      startDate: startDate,
      agreedPrice: agreedPrice,
      billingCycle: billingCycle,
      paymentStatus: paymentStatus,
      staffId: staffId || null,
      route: category === 'dcc' ? (route || '') : '',
      scheduledDate: category !== 'dcc' ? (scheduledDate || null) : null,
      notes: notes || '',
      carMake: firstVeh.carMake || '',
      carColor: firstVeh.carColor || 'White',
      seaterType: includeVeh ? (firstVeh.seaterType || '5_seater') : null,
      vehicle: vehicleString,
      vehicles: activeVehicles.map(v => ({
        registration_no: v.registrationNo,
        brand_or_model: v.carMake,
        car_make: v.carMake,
        car_color: v.carColor,
        seater_type: v.seaterType,
        photo: v.photo || v.photoUrl || null,
        photoUrl: v.photoUrl || v.photo || null
      })),
      panelCount: activeSolars[0]?.panelCount || null,
      kwLoad: activeSolars[0]?.kwLoad || null,
      solarInstallations: activeSolars
    };

    const submitBtn = opts && opts.openBookingAfter
      ? document.getElementById('v2WizardBtnSubmitAndBook')
      : document.getElementById('v2WizardBtnSubmit');

    try {
      await window.CWP_ADMIN_V2.api.withLoadingButton(submitBtn, async () => {
        const res = await window.CWP_ADMIN_V2.api.request('saveCustomer', { customerData });
        if (res && (res.success !== false)) {
          if (window.CWP_ADMIN_V2.toast) {
            window.CWP_ADMIN_V2.toast.success('Customer added successfully!');
          }
          if (window.CWP_ADMIN_V2.overlay) {
            window.CWP_ADMIN_V2.overlay.close('v2ModalAddCustomer');
          }
          await loadData(true);
          // If server returned created customer, select it
          const createdId = res.customer?.id || res.id || res.customerId;
          if (createdId) {
            selectCustomer(createdId);
          }
          if (opts && opts.openBookingAfter && createdId && window.CWP_ADMIN_V2.bookings && typeof window.CWP_ADMIN_V2.bookings.openCreateForCustomer === 'function') {
            window.CWP_ADMIN_V2.bookings.openCreateForCustomer(createdId);
          }
        } else {
          throw new Error((res && res.error) || 'Failed to create customer');
        }
      });
    } catch (err) {
      console.error('[AddCustomer] Submission failed:', err);
      if (err && err.data && err.data.duplicateType && err.data.match) {
        goToAddCustomerStep(1);
        renderAddCustPhoneMatchBanner(err.data.duplicateType, err.data.match);
      }
      if (err && (err.status === 409 || /already exists/i.test(err.message || ''))) {
        loadData(true);
      }
      if (window.CWP_ADMIN_V2.toast) {
        window.CWP_ADMIN_V2.toast.error(err.message || 'Submission failed');
      }
    }
  }

  // -------------------------------------------------------------------------
  // 12. EDIT CUSTOMER DIRECT TABBED FORM (4 TABS)
  // -------------------------------------------------------------------------
  function setCustomerEditIdentityDisplayOnly(id, rawValue, fallback) {
    const select = document.getElementById(id);
    if (!select) return;
    Array.from(select.querySelectorAll('option[data-legacy-dynamic="true"]')).forEach(opt => opt.remove());
    const value = String(rawValue || fallback || '').trim();
    let option = Array.from(select.options).find(item =>
      item.value.toLowerCase() === value.toLowerCase() || item.textContent.trim().toLowerCase() === value.toLowerCase()
    );
    if (!option && value) {
      option = new Option(value, value);
      option.dataset.legacyDynamic = 'true';
      select.add(option);
    }
    if (option) select.value = option.value;
    select.disabled = true;
    select.setAttribute('aria-disabled', 'true');
    select.setAttribute('aria-describedby', 'v2EditCustPackageNote');
  }

  function openEditCustomerModal(cust = null) {
    const target = cust || state.selectedCustomer;
    if (!target) return;

    state.editForm.customer = target;
    state.editForm.currentTab = 'info';

    // Pre-populate fields
    document.getElementById('v2EditCustId').value = target.id;
    document.getElementById('v2EditCustName').value = target.customerName || target.name || '';
    document.getElementById('v2EditCustPhone').value = target.phone || target.customerNumber || '';
    document.getElementById('v2EditCustAltPhone').value = target.altPhone || '';
    document.getElementById('v2EditCustEmail').value = target.email || '';
    setCustomerEditIdentityDisplayOnly('v2EditCustCategory', target.serviceCategory || target.interestedService, 'None');
    setCustomerEditIdentityDisplayOnly('v2EditCustPackage', target.activePackageName || target.packageName || target.packageType, 'No Active Plan');
    document.getElementById('v2EditCustStatus').value = (target.active === 'No' || target.isStopped) ? 'inactive' : 'active';
    document.getElementById('v2EditCustNotes').value = target.notes || '';

    // Vehicles
    state.editForm.vehicles = (Array.isArray(target.vehicles) && target.vehicles.length > 0)
      ? target.vehicles.map(v => ({
          id: v.id || null,
          registrationNo: v.registration_no || v.plateNumber || '',
          carMake: v.car_model || v.brand_or_model || v.car_make || '',
          carColor: v.car_color || target.carColor || 'White',
          seaterType: v.seater_type || target.seaterType || '5_seater',
          photoUrl: v.photo_url || v.photoUrl || v.photo || '',
          photo: v.photo_url || v.photoUrl || v.photo || ''
        }))
      : parseVehicleStringToArray(target.vehicle, target).map(v => ({
          registrationNo: v.registration_no,
          carMake: v.car_make,
          carColor: v.car_color,
          seaterType: v.seater_type,
          photoUrl: v.photo_url || target.photoUrl || '',
          photo: v.photo_url || target.photoUrl || ''
        }));

    if (state.editForm.vehicles.length === 0) {
      const hasSolarOrNonVeh = (Array.isArray(target.solarInstallations) && target.solarInstallations.length > 0) || /solar/i.test(target.serviceCategory || target.interestedService || '');
      if (!hasSolarOrNonVeh) {
        state.editForm.vehicles = [{ registrationNo: '', carMake: '', carColor: 'White', seaterType: '5_seater', photoUrl: '', photo: '' }];
      }
    }

    renderEditVehicles();
    const addrForm = document.getElementById('v2EditAddrForm');
    if (addrForm) addrForm.style.display = 'none';
    resetAddrForm();
    const solarForm = document.getElementById('v2EditSolarForm');
    if (solarForm) solarForm.style.display = 'none';
    resetSolarForm();
    switchEditCustomerTab('info');

    if (window.CWP_ADMIN_V2.overlay) {
      window.CWP_ADMIN_V2.overlay.open('v2ModalEditCustomer');
    }
  }

  function syncEditCustomerFooterVisibility() {
    const modal = document.getElementById('v2ModalEditCustomer');
    if (!modal) return;
    const footer = modal.querySelector('.cwp-v2-modal-footer');
    const submitBtn = document.getElementById('v2EditBtnSubmit');
    const closeBtn = footer ? footer.querySelector('[data-overlay-close]') : null;
    const addrForm = document.getElementById('v2EditAddrForm');
    const solarForm = document.getElementById('v2EditSolarForm');
    const isAddressesTab = state.editForm.currentTab === 'addresses';
    const isSolarTab = state.editForm.currentTab === 'solar';
    const isSubFormOpen = Boolean(
      (isAddressesTab && addrForm && addrForm.style.display !== 'none') ||
      (isSolarTab && solarForm && solarForm.style.display !== 'none')
    );

    if (footer) footer.style.display = isSubFormOpen ? 'none' : '';
    if (submitBtn) submitBtn.style.display = (isAddressesTab || isSolarTab) ? 'none' : '';
    if (closeBtn) closeBtn.textContent = (isAddressesTab || isSolarTab) ? 'Close' : 'Cancel';
  }

  function switchEditCustomerTab(tabName) {
    state.editForm.currentTab = tabName;

    const btns = document.querySelectorAll('.cwp-v2-edit-tab-btn');
    btns.forEach(b => {
      b.classList.toggle('is-active', b.getAttribute('data-edit-tab') === tabName);
    });

    const panes = document.querySelectorAll('.cwp-v2-edit-tab-pane');
    panes.forEach(p => {
      p.classList.toggle('is-active', p.getAttribute('data-edit-pane') === tabName);
    });

    syncEditCustomerFooterVisibility();
  }

  function renderEditVehicles() {
    const container = document.getElementById('v2EditVehiclesContainer');
    if (!container) return;

    let html = '';
    state.editForm.vehicles.forEach((v, idx) => {
      const vehPhoto = v.photoUrl || v.photo || '';
      const isPending = Boolean(v.platePending) || isPendingPlate(v.registrationNo || '');
      html += `
        <div class="cwp-v2-cust-rich-vehicle-card" data-edit-veh-idx="${idx}" style="padding:10px;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:8px;">
            <strong style="font-size:12px;">Vehicle #${idx + 1} ${isPending ? '<span class="cwp-v2-plate-pending-badge" style="margin-left:6px;">Plate Pending</span>' : ''}</strong>
            ${state.editForm.vehicles.length > 1 ? `
              <button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-xs" onclick="window.CWP_ADMIN_V2.customers.removeEditVehicle(${idx})" style="color:#dc2626;">
                <span class="material-symbols-outlined" style="font-size:14px;">delete</span>
                <span>Remove</span>
              </button>
            ` : ''}
          </div>
          <div class="cwp-v2-form-grid">
            <div class="cwp-v2-field">
              <label class="${isPending ? '' : 'is-required'}">Registration Number</label>
              <input type="text" class="cwp-v2-input edit-veh-reg" value="${isPending ? '' : escapeHtml(v.registrationNo)}" placeholder="${isPending ? 'Enter real plate number when available' : 'UP65 AB 1234'}" ${isPending ? 'disabled' : 'required'} />
              <label class="cwp-v2-pending-plate-toggle">
                <input type="checkbox" class="edit-veh-pending-chk" ${isPending ? 'checked' : ''} onchange="window.CWP_ADMIN_V2.customers.toggleEditVehiclePending(${idx}, this.checked)" />
                <span>Car number not available yet</span>
              </label>
            </div>
            <div class="cwp-v2-field">
              <label>Make &amp; Model</label>
              <input type="text" class="cwp-v2-input edit-veh-make" value="${escapeHtml(v.carMake)}" />
            </div>
            <div class="cwp-v2-field">
              <label>Vehicle Colour</label>
              <select class="cwp-v2-select edit-veh-color">
                ${renderColorOptionsHtml(v.carColor || v.car_color || v.color)}
              </select>
            </div>
            <div class="cwp-v2-field">
              <label>Seater Type</label>
              <select class="cwp-v2-select edit-veh-seater">
                <option value="5_seater" ${v.seaterType === '5_seater' ? 'selected' : ''}>5 Seater</option>
                <option value="5_plus_seater" ${v.seaterType === '5_plus_seater' ? 'selected' : ''}>5+ Seater</option>
              </select>
            </div>
            <div class="cwp-v2-field cwp-v2-form-col-full" style="margin-top:2px;">
              <label>Vehicle Photo (Optional)</label>
              <div class="edit-veh-photo-zone" style="display:flex; align-items:center; gap:10px; border:1px dashed #cbd5e1; border-radius:6px; padding:6px 10px; background:#f8fafc;">
                <input type="file" class="edit-veh-photo-file" accept="image/*" capture="environment" style="display:none;" onchange="window.CWP_ADMIN_V2.customers.handleEditVehiclePhoto(event, ${idx})" />
                ${vehPhoto ? `
                  <img src="${escapeHtml(vehPhoto)}" alt="Vehicle" style="width:44px; height:44px; object-fit:cover; border-radius:4px; border:1px solid #cbd5e1;" />
                  <div style="flex:1; font-size:12px; color:#334155;">Photo attached</div>
                  <button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-xs" onclick="window.CWP_ADMIN_V2.customers.removeEditVehiclePhoto(${idx})" style="color:#dc2626;">
                    <span class="material-symbols-outlined" style="font-size:14px;">delete</span>
                    <span>Remove</span>
                  </button>
                ` : `
                  <button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-xs" onclick="this.previousElementSibling.click()">
                    <span class="material-symbols-outlined" style="font-size:14px;">add_a_photo</span>
                    <span>Upload / Take Photo</span>
                  </button>
                  <span style="font-size:11px; color:#64748b;">Optional photo for cleaner &amp; staff</span>
                `}
              </div>
            </div>
          </div>
        </div>
      `;
    });

    container.innerHTML = html;
  }

  async function handleEditVehiclePhoto(event, idx) {
    const file = event.target.files && event.target.files[0];
    if (!file) return;
    try {
      syncEditVehiclesFromInputs();
      const compressed = await readAndCompressImage(file);
      if (state.editForm.vehicles[idx]) {
        state.editForm.vehicles[idx].photo = compressed;
        state.editForm.vehicles[idx].photoUrl = compressed;
        state.editForm.vehicles[idx].photo_url = compressed;
      }
      renderEditVehicles();
    } catch (err) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.error('Could not process photo: ' + err.message);
    }
  }

  function removeEditVehiclePhoto(idx) {
    syncEditVehiclesFromInputs();
    if (state.editForm.vehicles[idx]) {
      state.editForm.vehicles[idx].photo = null;
      state.editForm.vehicles[idx].photoUrl = null;
      state.editForm.vehicles[idx].photo_url = null;
    }
    renderEditVehicles();
  }

  function addEditVehicle() {
    syncEditVehiclesFromInputs();
    state.editForm.vehicles.push({
      registrationNo: '',
      carMake: '',
      carColor: 'White',
      seaterType: '5_seater'
    });
    renderEditVehicles();
  }

  function removeEditVehicle(idx) {
    syncEditVehiclesFromInputs();
    if (state.editForm.vehicles.length <= 1) return;
    state.editForm.vehicles.splice(idx, 1);
    renderEditVehicles();
  }

  function syncEditVehiclesFromInputs() {
    const cards = document.querySelectorAll('#v2EditVehiclesContainer .cwp-v2-cust-rich-vehicle-card');
    cards.forEach((card, idx) => {
      const reg = card.querySelector('.edit-veh-reg')?.value || '';
      const isPending = Boolean(card.querySelector('.edit-veh-pending-chk')?.checked);
      const make = card.querySelector('.edit-veh-make')?.value || '';
      const color = card.querySelector('.edit-veh-color')?.value || 'White';
      const seater = card.querySelector('.edit-veh-seater')?.value || '5_seater';

      if (state.editForm.vehicles[idx]) {
        state.editForm.vehicles[idx].platePending = isPending;
        state.editForm.vehicles[idx].registrationNo = isPending
          ? (isPendingPlate(state.editForm.vehicles[idx].registrationNo) ? state.editForm.vehicles[idx].registrationNo : `PENDING-${idx + 1}`)
          : reg.trim().toUpperCase();
        state.editForm.vehicles[idx].carMake = make.trim();
        state.editForm.vehicles[idx].carColor = color;
        state.editForm.vehicles[idx].seaterType = seater;
      }
    });
  }

  function toggleEditVehiclePending(idx, checked) {
    syncEditVehiclesFromInputs();
    if (!state.editForm.vehicles[idx]) return;
    state.editForm.vehicles[idx].platePending = Boolean(checked);
    state.editForm.vehicles[idx].registrationNo = checked ? `PENDING-${idx + 1}` : '';
    renderEditVehicles();
  }

  async function submitEditCustomer() {
    syncEditVehiclesFromInputs();

    const id = document.getElementById('v2EditCustId')?.value;
    const name = document.getElementById('v2EditCustName')?.value.trim();
    const phone = document.getElementById('v2EditCustPhone')?.value.trim();
    const altPhone = document.getElementById('v2EditCustAltPhone')?.value.trim();
    const email = document.getElementById('v2EditCustEmail')?.value.trim();
    const statusVal = document.getElementById('v2EditCustStatus')?.value;
    const notes = document.getElementById('v2EditCustNotes')?.value.trim();

    if (!name || !isValidIndianPhone(phone)) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.error('Please verify required fields: Name and Phone are required.');
      switchEditCustomerTab('info');
      return;
    }

    const nonEmptyVehicles = state.editForm.vehicles.filter(v => (v.registrationNo || '').trim() || (v.carMake || '').trim());
    if (nonEmptyVehicles.length > 0) {
      const check = validateVehicleListPlates(nonEmptyVehicles);
      if (!check.valid) {
        if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.warning(check.error);
        switchEditCustomerTab('vehicles');
        return;
      }
      renderEditVehicles();
    }

    const firstVeh = nonEmptyVehicles[0] || {};
    const vehSummaryParts = nonEmptyVehicles.map(v => `${v.registrationNo} ${v.carMake}`.trim()).filter(Boolean);
    const vehicleString = vehSummaryParts.join(' / ');

    const updatedData = {
      id: id,
      customerName: name,
      customerNumber: getCleanPhone10(phone),
      altPhone: altPhone || '',
      email: email || '',
      profileOnly: true,
      active: statusVal === 'active' ? 'Yes' : 'No',
      notes: notes || '',
      carMake: firstVeh.carMake || '',
      carColor: firstVeh.carColor || 'White',
      seaterType: firstVeh.seaterType || '5_seater',
      vehicle: vehicleString,
      vehicles: nonEmptyVehicles.map(v => ({
        id: v.id || null,
        registration_no: v.registrationNo,
        brand_or_model: v.carMake,
        car_make: v.carMake,
        car_color: v.carColor,
        seater_type: v.seaterType,
        photo: v.photo || v.photoUrl || null,
        photoUrl: v.photoUrl || v.photo || null
      }))
    };

    const submitBtn = document.getElementById('v2EditBtnSubmit');

    try {
      await window.CWP_ADMIN_V2.api.withLoadingButton(submitBtn, async () => {
        const res = await window.CWP_ADMIN_V2.api.request('updateCustomer', { customerData: updatedData });
        if (res && res.success !== false) {
          if (window.CWP_ADMIN_V2.toast) {
            window.CWP_ADMIN_V2.toast.success('Customer updated successfully!');
          }
          if (window.CWP_ADMIN_V2.overlay) {
            window.CWP_ADMIN_V2.overlay.close('v2ModalEditCustomer');
          }
          await loadData(true);
          selectCustomer(id);
        } else {
          throw new Error((res && res.error) || 'Failed to update customer');
        }
      });
    } catch (err) {
      console.error('[EditCustomer] Update failed:', err);
      if (window.CWP_ADMIN_V2.toast) {
        window.CWP_ADMIN_V2.toast.error(err.message || 'Update failed');
      }
    }
  }

  // -------------------------------------------------------------------------
  // OPERATIONAL ACTION MODALS & WORKFLOWS
  // -------------------------------------------------------------------------
  // Add Vehicle Direct
  function openAddVehicleModal(cust = null) {
    const target = cust || state.selectedCustomer;
    if (!target) return;

    document.getElementById('v2AddVehDirectCustName').textContent = target.customerName || target.name;
    document.getElementById('v2AddVehDirectCustId').value = target.id;
    document.getElementById('v2AddVehDirectReg').value = '';
    document.getElementById('v2AddVehDirectMake').value = '';
    const colorEl = document.getElementById('v2AddVehDirectColor');
    if (colorEl) colorEl.value = 'White';
    const seaterEl = document.getElementById('v2AddVehDirectSeater');
    if (seaterEl) seaterEl.value = '5_seater';

    state.directAddVehiclePhoto = null;
    const photoInput = document.getElementById('v2AddVehDirectPhoto');
    if (photoInput) photoInput.value = '';
    const placeholder = document.getElementById('v2AddVehDirectPhotoPlaceholder');
    if (placeholder) placeholder.style.display = 'flex';
    const previewWrap = document.getElementById('v2AddVehDirectPhotoPreviewWrap');
    if (previewWrap) previewWrap.style.display = 'none';
    const previewImg = document.getElementById('v2AddVehDirectPhotoPreview');
    if (previewImg) previewImg.src = '';

    if (window.CWP_ADMIN_V2.overlay) {
      window.CWP_ADMIN_V2.overlay.open('v2ModalAddVehicle');
    }
  }

  function openCustomerVehiclesDialog(cust) {
    if (!cust) return;
    const titleEl = document.getElementById('v2CustVehModalTitle');
    const subEl = document.getElementById('v2CustVehModalSubtitle');
    const bodyEl = document.getElementById('v2CustVehModalBody');

    const vehList = (Array.isArray(cust.vehicles) && cust.vehicles.length > 0)
      ? cust.vehicles
      : (cust.vehicle ? parseVehicleStringToArray(cust.vehicle, cust) : []);

    if (titleEl) {
      titleEl.textContent = `${cust.customerName || cust.name || 'Customer'} • Vehicles (${vehList.length})`;
    }
    if (subEl) {
      subEl.textContent = formatPhoneDisplay(cust.customerNumber || cust.phone || '');
    }
    if (bodyEl) {
      if (vehList.length === 0) {
        bodyEl.innerHTML = '<div style="font-size:12.5px; color:#64748b; text-align:center; padding:16px;">No vehicles registered.</div>';
      } else {
        bodyEl.innerHTML = vehList.map((v, idx) => {
          const plate = escapeHtml(formatPlateDisplay(v.registration_no || v.plateNumber || '') || 'NO PLATE');
          const make = escapeHtml(v.car_model || v.car_make || v.brand_or_model || cust.carMake || 'Model not specified');
          const color = escapeHtml(v.car_color || cust.carColor || 'Standard');
          const rawSeater = v.seater_type || v.seaterType || cust.seaterType || '5_seater';
          const seaterLabel = (rawSeater === '5_plus_seater' || rawSeater === '7_seater') ? '5+ Seater (SUV/MPV)' : '5 Seater';
          const photoUrl = v.photo_url || v.photoUrl || v.photo || '';
          const thumbHtml = photoUrl
            ? `<img src="${escapeHtml(photoUrl)}" alt="${plate}" style="width:44px; height:44px; object-fit:cover; border-radius:6px; border:1px solid #cbd5e1; flex-shrink:0;" />`
            : `<div style="width:44px; height:44px; border-radius:6px; background:#eff6ff; color:#1d4ed8; display:flex; align-items:center; justify-content:center; flex-shrink:0;"><span class="material-symbols-outlined" style="font-size:20px;">directions_car</span></div>`;

          return `
            <div style="display:flex; align-items:center; gap:12px; padding:10px 12px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px;">
              ${thumbHtml}
              <div style="flex:1; min-width:0;">
                <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                  <strong style="font-size:13.5px; color:#0f172a; letter-spacing:0.3px;">${plate}</strong>
                  ${idx === 0 ? '<span style="font-size:10px; font-weight:600; padding:1px 6px; border-radius:4px; background:#dbeafe; color:#1e40af;">Primary</span>' : ''}
                </div>
                <div style="font-size:12px; color:#475569; margin-top:2px;">
                  ${make} &bull; ${color} &bull; ${seaterLabel}
                </div>
              </div>
            </div>
          `;
        }).join('');
      }
    }

    if (window.CWP_ADMIN_V2.overlay) {
      window.CWP_ADMIN_V2.overlay.open('v2ModalCustomerVehicles');
    }
  }

  async function submitAddVehicleDirect() {
    const custId = document.getElementById('v2AddVehDirectCustId')?.value;
    const reg = document.getElementById('v2AddVehDirectReg')?.value.trim().toUpperCase();
    const make = document.getElementById('v2AddVehDirectMake')?.value.trim();
    const color = document.getElementById('v2AddVehDirectColor')?.value || 'White';
    const seater = document.getElementById('v2AddVehDirectSeater')?.value || '5_seater';

    if (!reg) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.warning('Registration number is required.');
      return;
    }

    const parsedPlate = parseGovtPlate(reg);
    if (!parsedPlate) {
      if (window.CWP_ADMIN_V2.toast) {
        window.CWP_ADMIN_V2.toast.warning(`Invalid car number "${reg}". Must follow Indian Govt. norms (e.g. UP 65 AP 5055 or 22 BH 1234 AA).`);
      }
      return;
    }

    const cust = state.allCustomers.find(c => c.id === custId);
    if (!cust) return;

    // Existing vehicles + new one
    const existingVehs = Array.isArray(cust.vehicles) ? [...cust.vehicles] : parseVehicleStringToArray(cust.vehicle, cust);
    const alreadyExists = existingVehs.some(v => normalizePlateCompact(v.registration_no || v.plateNumber || '') === parsedPlate.compact);
    if (alreadyExists) {
      if (window.CWP_ADMIN_V2.toast) {
        window.CWP_ADMIN_V2.toast.warning(`Duplicate car registration number "${parsedPlate.formatted}" is not allowed for this customer.`);
      }
      return;
    }

    const newVeh = {
      registration_no: parsedPlate.formatted,
      brand_or_model: make,
      car_make: make,
      car_color: color,
      seater_type: seater
    };
    if (state.directAddVehiclePhoto) {
      newVeh.photo = state.directAddVehiclePhoto;
      newVeh.photoUrl = state.directAddVehiclePhoto;
      newVeh.photo_url = state.directAddVehiclePhoto;
    }
    existingVehs.push(newVeh);

    const summaryStr = existingVehs.map(v => `${v.registration_no} ${v.car_model || v.brand_or_model || v.car_make || ''}`.trim()).join(' / ');

    const btn = document.getElementById('v2BtnSubmitAddVehDirect');
    try {
      await window.CWP_ADMIN_V2.api.withLoadingButton(btn, async () => {
        const res = await window.CWP_ADMIN_V2.api.request('updateCustomer', {
          customerData: {
            id: custId,
            customerName: cust.customerName || cust.name,
            customerNumber: cust.customerNumber || cust.phone,
            phone: cust.phone || cust.customerNumber,
            vehicle: summaryStr,
            vehicles: existingVehs
          }
        });

        if (window.CWP_ADMIN_V2.toast) {
          window.CWP_ADMIN_V2.toast.success('Vehicle added to customer profile!');
        }
        if (window.CWP_ADMIN_V2.overlay) {
          window.CWP_ADMIN_V2.overlay.close('v2ModalAddVehicle');
        }
        state.directAddVehiclePhoto = null;
        await loadData(true);
        selectCustomer(custId);
      });
    } catch (err) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.error(err.message || 'Failed to add vehicle');
    }
  }

  // 5. Toggle Status (Active / Suspended)
  async function toggleCustomerStatus(cust = null) {
    const target = cust || state.selectedCustomer;
    if (!target) return;

    const currentlyActive = target.active !== 'No' && target.active !== false && !target.isStopped;
    const nextActive = !currentlyActive;
    const actionLabel = nextActive ? 'activate' : 'suspend';

    if (!confirm(`Are you sure you want to ${actionLabel} service for ${target.customerName || target.name}?`)) {
      return;
    }

    try {
      if (!nextActive) {
        // Call stopCustomerService
        await window.CWP_ADMIN_V2.api.request('stopCustomerService', {
          customerId: target.id,
          reason: 'Suspended by admin'
        });
      } else {
        // Call updateCustomer with active = Yes
        await window.CWP_ADMIN_V2.api.request('updateCustomer', {
          customerData: {
            id: target.id,
            active: 'Yes',
            isStopped: false,
            profileOnly: true
          }
        });
      }

      if (window.CWP_ADMIN_V2.toast) {
        window.CWP_ADMIN_V2.toast.success(`Customer ${nextActive ? 'activated' : 'suspended'} successfully.`);
      }
      await loadData(true);
      selectCustomer(target.id);
    } catch (err) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.error(err.message || 'Status toggle failed');
    }
  }

  // 6. Delete Customer
  async function deleteCustomerConfirm(cust = null) {
    const target = cust || state.selectedCustomer;
    if (!target) return;

    const name = target.customerName || target.name;
    const promptMsg = `Type "DELETE" to confirm administrative deletion of ${name} and all related service records:`;
    const input = window.prompt(promptMsg);
    if (!input || input.trim().toUpperCase() !== 'DELETE') {
      return;
    }

    try {
      const res = await window.CWP_ADMIN_V2.api.request('deleteCustomer', {
        id: target.id,
        reason: 'Administrative deletion via Admin V2'
      });

      if (res && res.success !== false) {
        if (window.CWP_ADMIN_V2.toast) {
          window.CWP_ADMIN_V2.toast.success(`Customer ${name} deleted successfully.`);
        }
        state.selectedCustomer = null;
        closeDetailPanel();
        await loadData(true);
      } else {
        throw new Error((res && res.error) || 'Failed to delete customer');
      }
    } catch (err) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.error(err.message || 'Deletion failed');
    }
  }

  // -------------------------------------------------------------------------
  // EVENT BINDINGS
  // -------------------------------------------------------------------------
  function bindToolbarEvents() {
    // Add customer primary button
    const btnAdd = document.getElementById('v2BtnAddCustomer');
    if (btnAdd) btnAdd.addEventListener('click', openAddCustomerModal);

    // Refresh button
    const btnRefresh = document.getElementById('v2CustBtnRefresh');
    if (btnRefresh) btnRefresh.addEventListener('click', () => loadData(true));

    // KPI Cards
    const kpiCards = document.querySelectorAll('.cwp-v2-cust-kpi-card');
    kpiCards.forEach(card => {
      card.addEventListener('click', () => {
        const filterType = card.getAttribute('data-kpi');
        handleKpiClick(filterType);
      });
    });

    // Search input (debounced 250ms)
    const searchInput = document.getElementById('v2CustSearchInput');
    const clearBtn = document.getElementById('v2CustSearchClear');
    let searchTimer = null;

    if (searchInput) {
      searchInput.addEventListener('input', () => {
        const val = searchInput.value;
        if (clearBtn) clearBtn.classList.toggle('is-visible', val.length > 0);
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          state.searchQuery = val;
          applyFiltersAndSearch();
        }, 250);
      });
    }

    if (clearBtn) {
      clearBtn.addEventListener('click', () => {
        if (searchInput) searchInput.value = '';
        clearBtn.classList.remove('is-visible');
        state.searchQuery = '';
        applyFiltersAndSearch();
      });
    }

    // Primary filter selects
    const filterStatus = document.getElementById('v2CustFilterStatus');
    const filterCategory = document.getElementById('v2CustFilterCategory');
    const filterRoute = document.getElementById('v2CustFilterRoute');

    if (filterStatus) {
      filterStatus.addEventListener('change', () => {
        state.filters.status = filterStatus.value;
        applyFiltersAndSearch();
      });
    }

    if (filterCategory) {
      filterCategory.addEventListener('change', () => {
        state.filters.category = filterCategory.value;
        applyFiltersAndSearch();
      });
    }

    if (filterRoute) {
      filterRoute.addEventListener('change', () => {
        state.filters.route = filterRoute.value;
        applyFiltersAndSearch();
      });
    }

    // Secondary filters toggle & controls
    const toggleSecondary = document.getElementById('v2CustToggleSecondaryFilters');
    const secondaryBox = document.getElementById('v2CustSecondaryFilters');
    if (toggleSecondary && secondaryBox) {
      toggleSecondary.addEventListener('click', () => {
        secondaryBox.classList.toggle('is-open');
        toggleSecondary.classList.toggle('is-active');
      });
    }

    const filterStaff = document.getElementById('v2CustFilterStaff');
    const filterSeater = document.getElementById('v2CustFilterSeater');
    const resetFiltersBtn = document.getElementById('v2CustResetFilters');

    if (filterStaff) {
      filterStaff.addEventListener('change', () => {
        state.filters.staff = filterStaff.value;
        applyFiltersAndSearch();
      });
    }

    if (filterSeater) {
      filterSeater.addEventListener('change', () => {
        state.filters.seater = filterSeater.value;
        applyFiltersAndSearch();
      });
    }

    if (resetFiltersBtn) {
      resetFiltersBtn.addEventListener('click', () => {
        state.searchQuery = '';
        state.kpiFilter = null;
        state.filters = { status: 'all', category: 'all', route: 'all', staff: 'all', seater: 'all' };

        if (searchInput) searchInput.value = '';
        if (clearBtn) clearBtn.classList.remove('is-visible');
        if (filterStatus) filterStatus.value = 'all';
        if (filterCategory) filterCategory.value = 'all';
        if (filterRoute) filterRoute.value = 'all';
        if (filterStaff) filterStaff.value = 'all';
        if (filterSeater) filterSeater.value = 'all';

        const kpis = document.querySelectorAll('.cwp-v2-cust-kpi-card');
        kpis.forEach(c => c.classList.remove('is-active'));

        applyFiltersAndSearch();
      });
    }
  }

  function bindTableEvents() {
    // Sortable headers
    const headers = document.querySelectorAll('.cwp-v2-cust-table th.is-sortable');
    headers.forEach(th => {
      th.addEventListener('click', () => {
        const col = th.getAttribute('data-sort-col');
        if (col) handleSort(col);
      });
    });

    // Table body click delegation (selection + quick actions)
    const tbody = document.getElementById('v2CustTableBody');
    if (tbody) {
      tbody.addEventListener('click', (e) => {
        const actionBtn = e.target.closest('[data-action]');
        if (actionBtn) {
          e.stopPropagation();
          const action = actionBtn.getAttribute('data-action');
          const id = actionBtn.getAttribute('data-id');
          const cust = state.allCustomers.find(c => c.id === id);
          if (!cust) return;

          switch (action) {
            case 'view':
              selectCustomer(id);
              break;
            case 'edit':
              openEditCustomerModal(cust);
              break;
            case 'vehicles':
              openCustomerVehiclesDialog(cust);
              break;
          }
          return;
        }

        const row = e.target.closest('tr[data-customer-id]');
        if (row) {
          const id = row.getAttribute('data-customer-id');
          selectCustomer(id);
        }
      });

      // Keyboard arrow navigation
      tbody.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
          e.preventDefault();
          const currentTr = document.querySelector('#v2CustTableBody tr.is-selected') || document.querySelector('#v2CustTableBody tr');
          if (!currentTr) return;

          const targetTr = e.key === 'ArrowDown' ? currentTr.nextElementSibling : currentTr.previousElementSibling;
          if (targetTr && targetTr.hasAttribute('data-customer-id')) {
            const id = targetTr.getAttribute('data-customer-id');
            selectCustomer(id);
            targetTr.focus();
          }
        }
      });
    }

    // Pagination buttons
    const prevBtn = document.getElementById('v2CustPagePrev');
    const nextBtn = document.getElementById('v2CustPageNext');
    const sizeSelect = document.getElementById('v2CustPageSize');

    if (prevBtn) {
      prevBtn.addEventListener('click', () => {
        if (state.pagination.currentPage > 1) {
          state.pagination.currentPage--;
          renderTable();
          renderPagination();
        }
      });
    }

    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        const maxPage = Math.ceil(state.pagination.totalRecords / state.pagination.pageSize);
        if (state.pagination.currentPage < maxPage) {
          state.pagination.currentPage++;
          renderTable();
          renderPagination();
        }
      });
    }

    if (sizeSelect) {
      sizeSelect.addEventListener('change', () => {
        state.pagination.pageSize = parseInt(sizeSelect.value, 10);
        state.pagination.currentPage = 1;
        renderTable();
        renderPagination();
      });
    }

    const numbersContainer = document.getElementById('v2CustPageNumbers');
    if (numbersContainer) {
      numbersContainer.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-page]');
        if (btn) {
          state.pagination.currentPage = parseInt(btn.getAttribute('data-page'), 10);
          renderTable();
          renderPagination();
        }
      });
    }
  }

  function bindDetailPanelEvents(cust) {
    const detailScroll = document.getElementById('v2CustDetailScroll');
    if (detailScroll) detailScroll.onclick = (event) => {
      const editPlanBtn = event.target.closest('[data-customer-edit-plan-id]');
      if (editPlanBtn) {
        const planId = editPlanBtn.getAttribute('data-customer-edit-plan-id');
        if (planId && window.CWP_ADMIN_V2.bookings && typeof window.CWP_ADMIN_V2.bookings.openEditBookingModal === 'function') {
          window.CWP_ADMIN_V2.bookings.openEditBookingModal(planId, {
            customer: cust,
            customerId: cust.id,
            onSaved: async () => {
              await loadData(true);
              selectCustomer(cust.id);
            }
          });
        }
        return;
      }
      const bookingButton = event.target.closest('[data-customer-booking-id]');
      if (bookingButton) {
        window.CWP_ADMIN_V2.bookings?.navigateToBooking(bookingButton.getAttribute('data-customer-booking-id'));
        return;
      }
      const completeJobBtn = event.target.closest('[data-customer-complete-job-id]');
      if (completeJobBtn) {
        const jid = completeJobBtn.getAttribute('data-customer-complete-job-id');
        if (jid && window.CWP_ADMIN_V2.specialJobs && typeof window.CWP_ADMIN_V2.specialJobs.openStatusModal === 'function') {
          window.CWP_ADMIN_V2.specialJobs.openStatusModal(jid, 'admin_complete', async () => {
            await loadData(true);
            selectCustomer(cust.id);
          });
        }
        return;
      }
    };

    // Close / dismiss detail panel
    const closeBtn = document.getElementById('v2BtnCloseDetailPanel');
    if (closeBtn) closeBtn.addEventListener('click', closeDetailPanel);

    // Edit customer button in header
    const editBtn = document.getElementById('v2BtnEditCustomer');
    if (editBtn) editBtn.addEventListener('click', () => openEditCustomerModal(cust));

    // Overflow menu toggle
    const ofBtn = document.getElementById('v2BtnCustOverflow');
    const ofMenu = document.getElementById('v2CustOverflowMenu');
    if (ofBtn && ofMenu) {
      ofBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        ofMenu.style.display = ofMenu.style.display === 'none' ? 'block' : 'none';
      });

      document.addEventListener('click', () => {
        ofMenu.style.display = 'none';
      });
    }

    // Overflow item: Toggle Active
    const ofToggle = document.getElementById('v2OverflowToggleActive');
    if (ofToggle) ofToggle.addEventListener('click', () => toggleCustomerStatus(cust));

    // Overflow item: Delete
    const ofDelete = document.getElementById('v2OverflowDelete');
    if (ofDelete) ofDelete.addEventListener('click', () => deleteCustomerConfirm(cust));

    // Add Vehicle direct button
    const addVehBtn = document.getElementById('v2BtnAddVehicleDirect');
    if (addVehBtn) addVehBtn.addEventListener('click', () => openAddVehicleModal(cust));

    // Manage Solar direct button
    const manageSolarBtn = document.getElementById('v2BtnManageSolarDirect');
    if (manageSolarBtn) {
      manageSolarBtn.addEventListener('click', () => {
        openEditCustomerModal(cust);
        renderEditSolars();
        switchEditCustomerTab('solar');
      });
    }

    // Customer Profile quick actions: jump directly to Create Booking or Edit Profile
    const qaNewBooking = document.getElementById('v2CustQaNewBooking');
    if (qaNewBooking) {
      qaNewBooking.onclick = () => {
        if (window.CWP_ADMIN_V2.bookings && typeof window.CWP_ADMIN_V2.bookings.openCreateForCustomer === 'function') {
          window.CWP_ADMIN_V2.bookings.openCreateForCustomer(cust.id);
        }
      };
    }
    const qaEdit = document.getElementById('v2CustQaEdit');
    if (qaEdit) qaEdit.onclick = () => openEditCustomerModal(cust);
  }

  function bindWizardEvents() {
    const steps = document.querySelectorAll('.cwp-v2-wizard-step');
    steps.forEach(s => {
      s.addEventListener('click', () => {
        const num = parseInt(s.getAttribute('data-step'), 10);
        goToAddCustomerStep(num);
      });
    });

    const prevBtn = document.getElementById('v2WizardBtnPrev');
    const nextBtn = document.getElementById('v2WizardBtnNext');
    const submitBtn = document.getElementById('v2WizardBtnSubmit');
    const submitBookBtn = document.getElementById('v2WizardBtnSubmitAndBook');
    const addVehBtn = document.getElementById('v2WizardBtnAddVeh');
    const addSolarBtn = document.getElementById('v2WizardBtnAddSolar');
    const assetModeEl = document.getElementById('v2AddCustAssetMode');

    if (assetModeEl) {
      assetModeEl.addEventListener('change', syncWizardAssetMode);
    }

    if (addSolarBtn) {
      addSolarBtn.addEventListener('click', addWizardSolar);
    }

    if (prevBtn) {
      prevBtn.addEventListener('click', () => {
        goToAddCustomerStep(state.addWizard.currentStep - 1);
      });
    }

    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        goToAddCustomerStep(state.addWizard.currentStep + 1);
      });
    }

    if (submitBtn) {
      submitBtn.addEventListener('click', () => submitAddCustomer({ openBookingAfter: false }));
    }

    if (submitBookBtn) {
      submitBookBtn.addEventListener('click', () => submitAddCustomer({ openBookingAfter: true }));
    }

    if (addVehBtn) {
      addVehBtn.addEventListener('click', addWizardVehicle);
    }

    const addCustPhoneEl = document.getElementById('v2AddCustPhone');
    if (addCustPhoneEl) {
      addCustPhoneEl.addEventListener('input', () => {
        clearTimeout(custPhoneCheckTimer);
        custPhoneCheckTimer = setTimeout(() => checkAddCustPhoneMatch(addCustPhoneEl.value), 300);
      });
      addCustPhoneEl.addEventListener('blur', () => checkAddCustPhoneMatch(addCustPhoneEl.value));
    }

    const catSelect = document.getElementById('v2AddCustCategory');
    if (catSelect) {
      catSelect.addEventListener('change', () => {
        populatePackagesDropdowns();
        syncWizardOperationsStep();
      });
    }

    const addCustAddrType = document.getElementById('v2AddCustAddrType');
    if (addCustAddrType) {
      addCustAddrType.addEventListener('change', () => {
        syncAddressLabelField('v2AddCustAddrType', 'v2AddCustAddrLabelField', 'v2AddCustAddrLabel');
      });
    }

    const pkgSelect = document.getElementById('v2AddCustPackage');
    if (pkgSelect) {
      pkgSelect.addEventListener('change', () => {
        updatePackageSummary();
      });
    }

    const priceInput = document.getElementById('v2AddCustPrice');
    if (priceInput) {
      priceInput.addEventListener('input', () => {
        delete priceInput.dataset.autoFilled;
      });
    }
  }

  function bindEditEvents() {
    const tabBtns = document.querySelectorAll('.cwp-v2-edit-tab-btn');
    tabBtns.forEach(btn => {
      btn.addEventListener('click', () => {
        const tab = btn.getAttribute('data-edit-tab');
        if (tab === 'addresses') renderEditAddresses();
        if (tab === 'solar') renderEditSolars();
        switchEditCustomerTab(tab);
      });
    });

    const addVehBtn = document.getElementById('v2EditBtnAddVeh');
    if (addVehBtn) addVehBtn.addEventListener('click', addEditVehicle);

    // Solar tab events
    const addSolarBtn = document.getElementById('v2EditBtnAddSolar');
    if (addSolarBtn) addSolarBtn.addEventListener('click', () => {
      resetSolarForm();
      const form = document.getElementById('v2EditSolarForm');
      if (form) form.style.display = '';
      syncEditCustomerFooterVisibility();
    });
    const cancelSolarBtn = document.getElementById('v2EditSolarCancelBtn');
    if (cancelSolarBtn) cancelSolarBtn.addEventListener('click', () => {
      const form = document.getElementById('v2EditSolarForm');
      if (form) { form.style.display = 'none'; resetSolarForm(); }
      syncEditCustomerFooterVisibility();
    });
    const saveSolarBtn = document.getElementById('v2EditSolarSaveBtn');
    if (saveSolarBtn) saveSolarBtn.addEventListener('click', submitSaveSolarInstallation);

    // Addresses tab events
    const addAddrBtn = document.getElementById('v2EditBtnAddAddr');
    if (addAddrBtn) addAddrBtn.addEventListener('click', () => {
      resetAddrForm();
      const form = document.getElementById('v2EditAddrForm');
      if (form) form.style.display = '';
      syncEditCustomerFooterVisibility();
    });
    const cancelAddrBtn = document.getElementById('v2EditAddrCancelBtn');
    if (cancelAddrBtn) cancelAddrBtn.addEventListener('click', () => {
      const form = document.getElementById('v2EditAddrForm');
      if (form) { form.style.display = 'none'; resetAddrForm(); }
      syncEditCustomerFooterVisibility();
    });
    const saveAddrBtn = document.getElementById('v2EditAddrSaveBtn');
    if (saveAddrBtn) saveAddrBtn.addEventListener('click', submitAddServiceLocation);
    const editAddrType = document.getElementById('v2EditAddrType');
    if (editAddrType) {
      editAddrType.addEventListener('change', () => {
        syncAddressLabelField('v2EditAddrType', 'v2EditAddrLabelField', 'v2EditAddrLabel');
      });
    }

    const submitBtn = document.getElementById('v2EditBtnSubmit');
    if (submitBtn) submitBtn.addEventListener('click', submitEditCustomer);
  }

  // -------------------------------------------------------------------------
  // SOLAR INSTALLATIONS TAB — Multiple Solar Arrays
  // -------------------------------------------------------------------------
  function resetSolarForm() {
    ['v2EditSolarId', 'v2EditSolarPanelCount', 'v2EditSolarKwLoad', 'v2EditSolarNotes'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.value = '';
    });
    const titleEl = document.getElementById('v2EditSolarFormTitle');
    if (titleEl) titleEl.textContent = 'New Solar Installation';
  }

  async function renderEditSolars() {
    const custId = document.getElementById('v2EditCustId')?.value;
    const container = document.getElementById('v2EditSolarContainer');
    const locSelect = document.getElementById('v2EditSolarLocationId');
    if (!container || !custId) return;

    container.innerHTML = '<div style="color:#64748b; font-size:12px; padding:8px;">Loading solar installations…</div>';
    try {
      const res = await window.CWP_ADMIN_V2.api.request('getCustomerProfile', { customerId: custId });
      const profile = (res && res.profile) ? res.profile : (res || {});
      const locations = Array.isArray(profile.addresses)
        ? profile.addresses
        : (Array.isArray(res && res.serviceLocations) ? res.serviceLocations : []);
      const solars = Array.isArray(profile.solarInstallations) ? profile.solarInstallations : [];

      if (locSelect) {
        if (locations.length === 0) {
          locSelect.innerHTML = '<option value="">No service address found — add one in Addresses tab first</option>';
        } else {
          locSelect.innerHTML = locations.map(l => {
            const lbl = l.label || l.location_name || (l.is_primary ? 'Home' : 'Address');
            const addr = l.address_text || '';
            return `<option value="${escapeHtml(l.id)}">${escapeHtml(lbl)} — ${escapeHtml(addr)}</option>`;
          }).join('');
        }
      }

      if (solars.length === 0) {
        container.innerHTML = '<div style="color:#94a3b8; font-size:12px; padding:8px;">No solar installations added yet. Click "Add Solar Installation" to add one.</div>';
        return;
      }

      container.innerHTML = solars.map((s, idx) => `
        <div style="border:1px solid var(--cwp-v2-sys-outline-variant); border-left:3px solid #f59e0b; border-radius:8px; padding:12px; background:var(--cwp-v2-sys-surface-container-low);">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
            <div style="font-weight:600; font-size:13px;">Solar Array #${idx + 1} · ${escapeHtml(s.panel_count)} Panels${s.kw_load ? ` (${escapeHtml(s.kw_load)} kW)` : ''}</div>
            <div style="display:flex; align-items:center; gap:4px;">
              <button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-xs" data-edit-solar="${escapeHtml(s.id)}" title="Edit solar installation">
                <span class="material-symbols-outlined" style="font-size:14px;">edit</span>
              </button>
              <button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-xs" data-del-solar="${escapeHtml(s.id)}" title="Remove solar installation" style="color:#ef4444;">
                <span class="material-symbols-outlined" style="font-size:14px;">delete</span>
              </button>
            </div>
          </div>
          ${s.address_text ? `<div style="font-size:12px; color:var(--cwp-v2-sys-on-surface-variant);">${escapeHtml(s.location_label || 'Location')}: ${escapeHtml(s.address_text)}</div>` : ''}
          ${s.notes ? `<div style="font-size:11.5px; color:#64748b; margin-top:2px;">Notes: ${escapeHtml(s.notes)}</div>` : ''}
        </div>
      `).join('');

      container.querySelectorAll('[data-edit-solar]').forEach(btn => {
        btn.addEventListener('click', () => {
          const solarId = btn.getAttribute('data-edit-solar');
          const s = solars.find(item => String(item.id) === String(solarId));
          if (!s) return;
          const idEl = document.getElementById('v2EditSolarId');
          const locEl = document.getElementById('v2EditSolarLocationId');
          const panelsEl = document.getElementById('v2EditSolarPanelCount');
          const kwEl = document.getElementById('v2EditSolarKwLoad');
          const notesEl = document.getElementById('v2EditSolarNotes');
          const titleEl = document.getElementById('v2EditSolarFormTitle');
          const form = document.getElementById('v2EditSolarForm');
          if (idEl) idEl.value = s.id;
          if (locEl && s.location_id) locEl.value = s.location_id;
          if (panelsEl) panelsEl.value = s.panel_count || '';
          if (kwEl) kwEl.value = s.kw_load != null ? s.kw_load : '';
          if (notesEl) notesEl.value = s.notes || '';
          if (titleEl) titleEl.textContent = 'Edit Solar Installation';
          if (form) {
            form.style.display = '';
            syncEditCustomerFooterVisibility();
          }
        });
      });

      container.querySelectorAll('[data-del-solar]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const solarId = btn.getAttribute('data-del-solar');
          if (!confirm('Remove this solar installation?')) return;
          try {
            await window.CWP_ADMIN_V2.api.request('deleteSolarInstallation', { solarId });
            if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.success('Solar installation removed.');
            await renderEditSolars();
            await loadData(true);
            selectCustomer(custId);
          } catch (err) {
            if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.error(err.message || 'Could not remove solar installation');
          }
        });
      });
    } catch (err) {
      container.innerHTML = `<div style="color:#ef4444; font-size:12px; padding:8px;">Failed to load solar installations: ${escapeHtml(err.message)}</div>`;
    }
  }

  async function submitSaveSolarInstallation() {
    const custId = document.getElementById('v2EditCustId')?.value;
    const solarId = document.getElementById('v2EditSolarId')?.value;
    const locationId = document.getElementById('v2EditSolarLocationId')?.value;
    const panelCount = parseInt(document.getElementById('v2EditSolarPanelCount')?.value, 10);
    const kwRaw = document.getElementById('v2EditSolarKwLoad')?.value;
    const kwLoad = (kwRaw !== '' && kwRaw !== null && kwRaw !== undefined) ? Number(kwRaw) : null;
    const notes = document.getElementById('v2EditSolarNotes')?.value.trim() || null;

    if (!locationId) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.warning('Please select a service location.');
      return;
    }
    if (!Number.isInteger(panelCount) || panelCount <= 0) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.warning('Panel count must be a positive integer (> 0).');
      return;
    }
    if (kwLoad !== null && (!Number.isFinite(kwLoad) || kwLoad <= 0)) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.warning('Capacity (kW Load) must be greater than 0.');
      return;
    }

    try {
      await window.CWP_ADMIN_V2.api.request('saveSolarInstallation', {
        solarInstallation: {
          solarId: solarId || undefined,
          customerId: custId,
          locationId,
          panelCount,
          kwLoad,
          notes
        }
      });
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.success(solarId ? 'Solar installation updated!' : 'Solar installation added!');
      const form = document.getElementById('v2EditSolarForm');
      if (form) form.style.display = 'none';
      resetSolarForm();
      syncEditCustomerFooterVisibility();
      await renderEditSolars();
      await loadData(true);
      selectCustomer(custId);
    } catch (err) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.error(err.message || 'Failed to save solar installation');
    }
  }

  // -------------------------------------------------------------------------
  // ADDRESSES TAB — Multiple Service Locations
  // -------------------------------------------------------------------------
  function resetAddrForm() {
    const ids = ['v2EditAddrId', 'v2EditAddrLabel', 'v2EditAddrText', 'v2EditAddrMapsUrl', 'v2EditAddrParking'];
    ids.forEach(id => { const el = document.getElementById(id); if (el) el.value = ''; });
    const typeEl = document.getElementById('v2EditAddrType');
    if (typeEl) typeEl.value = 'primary';
    syncAddressLabelField('v2EditAddrType', 'v2EditAddrLabelField', 'v2EditAddrLabel');
    const titleEl = document.getElementById('v2EditAddrFormTitle');
    if (titleEl) titleEl.textContent = 'New Address';
  }

  async function renderEditAddresses() {
    const custId = document.getElementById('v2EditCustId')?.value;
    const container = document.getElementById('v2EditAddressesContainer');
    if (!container || !custId) return;

    container.innerHTML = '<div style="color:#64748b; font-size:12px; padding:8px;">Loading addresses…</div>';
    try {
      const res = await window.CWP_ADMIN_V2.api.request('getCustomerProfile', { customerId: custId });
      const profile = (res && res.profile) ? res.profile : (res || {});
      const locations = Array.isArray(profile.addresses)
        ? profile.addresses
        : (Array.isArray(res && res.serviceLocations) ? res.serviceLocations : []);
      if (locations.length === 0) {
        container.innerHTML = '<div style="color:#94a3b8; font-size:12px; padding:8px;">No addresses added yet. Click "Add Address" to add one.</div>';
        return;
      }
      container.innerHTML = locations.map(loc => {
        const isPrimary = loc.is_primary || loc.isPrimary;
        const label = loc.label || loc.location_name || loc.locationName || (isPrimary ? 'Home' : 'Address');
        const addressText = loc.address_text || loc.addressText || '';
        const mapsUrl = loc.google_maps_url || loc.googleMapsUrl || '';
        const parking = loc.parking_details || loc.parkingDetails || '';
        return `<div style="border:1px solid var(--cwp-v2-sys-outline-variant); border-radius:8px; padding:12px; background:var(--cwp-v2-sys-surface-container-low); position:relative;">
          <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:4px;">
            <div style="font-weight:600; font-size:13px;">${escapeHtml(label)}${isPrimary ? ' <span style="font-size:10px; background:#0ea5e9; color:#fff; padding:1px 6px; border-radius:9px; margin-left:4px;">Primary</span>' : ''}</div>
            <div style="display:flex; align-items:center; gap:4px;">
              <button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-xs" data-edit-loc="${escapeHtml(loc.id)}" title="Edit address">
                <span class="material-symbols-outlined" style="font-size:14px;">edit</span>
              </button>
              <button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-xs" data-del-loc="${escapeHtml(loc.id)}" title="${isPrimary ? 'Cannot remove primary address' : 'Remove address'}" style="color:#ef4444;" ${isPrimary ? 'disabled' : ''}>
                <span class="material-symbols-outlined" style="font-size:14px;">delete</span>
              </button>
            </div>
          </div>
          <div style="font-size:12px; color:var(--cwp-v2-sys-on-surface-variant);">${escapeHtml(addressText)}</div>
          ${parking ? `<div style="font-size:11.5px; color:#64748b; margin-top:2px;">🅿 ${escapeHtml(parking)}</div>` : ''}
          ${mapsUrl ? `<a href="${escapeHtml(mapsUrl)}" target="_blank" rel="noopener noreferrer" style="font-size:11.5px; color:var(--cwp-v2-sys-primary); display:inline-flex; align-items:center; gap:3px; margin-top:4px;"><span class="material-symbols-outlined" style="font-size:13px;">map</span>View on Maps</a>` : ''}
        </div>`;
      }).join('');

      // Bind edit buttons
      container.querySelectorAll('[data-edit-loc]').forEach(btn => {
        btn.addEventListener('click', () => {
          const locId = btn.getAttribute('data-edit-loc');
          const loc = locations.find(l => String(l.id) === String(locId));
          if (!loc) return;
          const isPrimary = Boolean(loc.is_primary || loc.isPrimary);
          const locLabel = loc.label || loc.location_name || loc.locationName || (isPrimary ? 'Home' : '');
          const idEl = document.getElementById('v2EditAddrId');
          const labelEl = document.getElementById('v2EditAddrLabel');
          const typeEl = document.getElementById('v2EditAddrType');
          const textEl = document.getElementById('v2EditAddrText');
          const mapsEl = document.getElementById('v2EditAddrMapsUrl');
          const parkEl = document.getElementById('v2EditAddrParking');
          const titleEl = document.getElementById('v2EditAddrFormTitle');
          const form = document.getElementById('v2EditAddrForm');

          if (idEl) idEl.value = loc.id;
          if (labelEl) labelEl.value = locLabel;
          if (typeEl) {
            typeEl.value = isPrimary ? 'primary' : (locLabel.toLowerCase() === 'office' ? 'office' : 'other');
          }
          syncAddressLabelField('v2EditAddrType', 'v2EditAddrLabelField', 'v2EditAddrLabel');
          if (labelEl && typeEl && typeEl.value === 'other') labelEl.value = locLabel;
          if (textEl) textEl.value = loc.address_text || loc.addressText || '';
          if (mapsEl) mapsEl.value = loc.google_maps_url || loc.googleMapsUrl || '';
          if (parkEl) parkEl.value = loc.parking_details || loc.parkingDetails || '';
          if (titleEl) titleEl.textContent = 'Edit Address';
          if (form) {
            form.style.display = '';
            syncEditCustomerFooterVisibility();
            form.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
          }
        });
      });

      // Bind delete buttons
      container.querySelectorAll('[data-del-loc]').forEach(btn => {
        btn.addEventListener('click', async () => {
          const locId = btn.getAttribute('data-del-loc');
          if (!locId) return;
          if (!confirm('Remove this address?')) return;
          try {
            await window.CWP_ADMIN_V2.api.request('deleteCustomerLocation', { locationId: locId, customerId: custId });
            await renderEditAddresses();
            await loadData(true);
            selectCustomer(custId);
            const refreshed = (state.allCustomers || []).find(c => String(c.id) === String(custId));
            if (refreshed) {
              state.editForm.customer = refreshed;
            }
            if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.success('Address removed.');
          } catch (e) {
            if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.error(e.message || 'Failed to remove address.');
          }
        });
      });
    } catch (e) {
      container.innerHTML = '<div style="color:#ef4444; font-size:12px; padding:8px;">Failed to load addresses.</div>';
    }
  }

  async function submitAddServiceLocation() {
    const custId = document.getElementById('v2EditCustId')?.value;
    const locationId = (document.getElementById('v2EditAddrId')?.value || '').trim();
    const label = resolveAddressLabel('v2EditAddrType', 'v2EditAddrLabel');
    const addrType = document.getElementById('v2EditAddrType')?.value || 'primary';
    const addrText = (document.getElementById('v2EditAddrText')?.value || '').trim();
    const mapsUrl = (document.getElementById('v2EditAddrMapsUrl')?.value || '').trim();
    const parking = (document.getElementById('v2EditAddrParking')?.value || '').trim();

    if (!addrText) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.warning('Address text is required.');
      return;
    }
    if (!custId) return;

    const saveBtn = document.getElementById('v2EditAddrSaveBtn');
    if (saveBtn) saveBtn.disabled = true;
    try {
      const payload = {
        customerId: custId,
        label,
        addressText: addrText,
        googleMapsUrl: mapsUrl || null,
        parkingDetails: parking || null,
        isPrimary: addrType === 'primary'
      };
      if (locationId) payload.locationId = locationId;
      await window.CWP_ADMIN_V2.api.request('saveCustomerLocation', payload);
      const form = document.getElementById('v2EditAddrForm');
      if (form) form.style.display = 'none';
      resetAddrForm();
      syncEditCustomerFooterVisibility();
      await renderEditAddresses();
      await loadData(true);
      selectCustomer(custId);
      const refreshed = (state.allCustomers || []).find(c => String(c.id) === String(custId));
      if (refreshed) {
        state.editForm.customer = refreshed;
      }
      if (window.CWP_ADMIN_V2.toast) {
        window.CWP_ADMIN_V2.toast.success(locationId ? 'Address updated successfully.' : 'Address added successfully.');
      }
    } catch (e) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.error(e.message || 'Failed to save address.');
    } finally {
      if (saveBtn) saveBtn.disabled = false;
    }
  }

  function bindActionModalEvents() {
    // Add Vehicle Direct
    const addVehBtn = document.getElementById('v2BtnSubmitAddVehDirect');
    if (addVehBtn) addVehBtn.addEventListener('click', submitAddVehicleDirect);

    const photoInput = document.getElementById('v2AddVehDirectPhoto');
    if (photoInput) {
      photoInput.addEventListener('change', async (e) => {
        const file = e.target.files && e.target.files[0];
        if (!file) return;
        try {
          const compressed = await readAndCompressImage(file);
          state.directAddVehiclePhoto = compressed;
          const placeholder = document.getElementById('v2AddVehDirectPhotoPlaceholder');
          const previewWrap = document.getElementById('v2AddVehDirectPhotoPreviewWrap');
          const previewImg = document.getElementById('v2AddVehDirectPhotoPreview');
          const photoName = document.getElementById('v2AddVehDirectPhotoName');
          if (placeholder) placeholder.style.display = 'none';
          if (previewWrap) previewWrap.style.display = 'flex';
          if (previewImg) previewImg.src = compressed;
          if (photoName) photoName.textContent = file.name || 'Photo selected';
        } catch (err) {
          if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.error('Could not load photo: ' + err.message);
        }
      });
    }

    const removeBtn = document.getElementById('v2AddVehDirectPhotoRemove');
    if (removeBtn) {
      removeBtn.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        state.directAddVehiclePhoto = null;
        const photoInput = document.getElementById('v2AddVehDirectPhoto');
        if (photoInput) photoInput.value = '';
        const placeholder = document.getElementById('v2AddVehDirectPhotoPlaceholder');
        const previewWrap = document.getElementById('v2AddVehDirectPhotoPreviewWrap');
        const previewImg = document.getElementById('v2AddVehDirectPhotoPreview');
        if (placeholder) placeholder.style.display = 'flex';
        if (previewWrap) previewWrap.style.display = 'none';
        if (previewImg) previewImg.src = '';
      });
    }
  }

  function viewVehiclePhoto(url, title = 'Vehicle Photo') {
    if (!url) return;
    if (window.CWP_ADMIN_V2.ui && typeof window.CWP_ADMIN_V2.ui.openPhotoLightbox === 'function') {
      window.CWP_ADMIN_V2.ui.openPhotoLightbox({
        title,
        meta: 'Registered Vehicle Photo',
        photoUrl: url
      });
    }
  }

  function syncWizardOperationsStep() {
    const category = document.getElementById('v2AddCustCategory')?.value || 'dcc';
    const isDcc = category === 'dcc';
    const isSolar = category === 'solar';

    const routeField = document.getElementById('v2AddCustRouteField');
    if (routeField) routeField.style.display = isDcc ? '' : 'none';

    const schedField = document.getElementById('v2AddCustScheduledDateField');
    if (schedField) schedField.style.display = isDcc ? 'none' : '';

    const staffLabel = document.getElementById('v2AddCustStaffLabel');
    if (staffLabel) {
      staffLabel.textContent = isSolar ? 'Assigned Solar Technician' : 'Assigned Cleaner / Staff';
    }

    const notesLabel = document.getElementById('v2AddCustNotesLabel');
    const notesInput = document.getElementById('v2AddCustNotes');
    if (notesLabel) {
      notesLabel.textContent = isSolar ? 'Roof Access / Site Instructions' : 'Operational Instructions / Parking Details';
    }
    if (notesInput) {
      notesInput.placeholder = isSolar
        ? 'e.g. Terrace key with guard, water tap on 3rd floor, ladder needed...'
        : 'e.g. Basement -2, Pillar B4, key with security...';
    }

    populateAddWizardStaffDropdown(category);
  }

  function populateAddWizardStaffDropdown(category) {
    const sel = document.getElementById('v2AddCustStaff');
    if (!sel) return;
    const prevVal = sel.value;
    const capField = category === 'solar'
      ? 'can_solar'
      : (category === 'car_wash' ? 'can_car_wash' : (category === 'detailing' ? 'can_detailing' : 'can_dcc'));

    const eligible = (state.staffList || []).filter(s => {
      if (s.is_active === false || s.active === 'No') return false;
      if (typeof s[capField] === 'boolean') return s[capField] === true;
      return true;
    });

    let html = '<option value="">Unassigned (Assign Later)</option>';
    if (eligible.length === 0) {
      html += '<option value="" disabled>No eligible staff for this service</option>';
    } else {
      eligible.forEach(s => {
        const name = escapeHtml(s.name || s.staffName);
        const code = escapeHtml(s.staff_code || s.staffCode || s.id);
        html += `<option value="${code}">${name} (${code})</option>`;
      });
    }
    sel.innerHTML = html;
    if (prevVal && Array.from(sel.options).some(o => o.value === prevVal)) {
      sel.value = prevVal;
    }
  }

  function populateStaffDropdowns() {
    populateAddWizardStaffDropdown(document.getElementById('v2AddCustCategory')?.value || 'dcc');
    const selects = [
      document.getElementById('v2EditCustStaff'),
      document.getElementById('v2CustFilterStaff')
    ];

    selects.forEach(sel => {
      if (!sel) return;
      const isFilter = sel.id === 'v2CustFilterStaff';
      let html = isFilter ? '<option value="all">All Staff</option><option value="assigned">Assigned</option><option value="unassigned">Unassigned</option>' : '<option value="">Select Staff Member</option>';

      state.staffList.forEach(s => {
        const name = escapeHtml(s.name || s.staffName);
        const code = escapeHtml(s.staff_code || s.staffCode || s.id);
        html += `<option value="${code}">${name} (${code})</option>`;
      });

      sel.innerHTML = html;
    });
  }

  function populateRoutesDropdowns() {
    const selects = [
      document.getElementById('v2AddCustRoute'),
      document.getElementById('v2CustFilterRoute')
    ];

    selects.forEach(sel => {
      if (!sel) return;
      const isFilter = sel.id === 'v2CustFilterRoute';
      let html = isFilter ? '<option value="all">All Routes / Areas</option>' : '<option value="">Auto Route</option>';

      if (state.routesList.length > 0) {
        state.routesList.forEach(r => {
          const name = escapeHtml(r.name || r.routeName || r);
          html += `<option value="${name}">${name}</option>`;
        });
      } else {
        html += `<option value="" disabled>No routes configured</option>`;
      }

      sel.innerHTML = html;
    });
  }

  async function ensurePackagesLoaded(force = false) {
    if (!force && Array.isArray(state.packagesList) && state.packagesList.length > 0) {
      return state.packagesList;
    }
    try {
      const api = window.CWP_ADMIN_V2.api;
      if (!api || typeof api.request !== 'function') return [];
      const pkgRes = await api.request('getPackages');
      const pkgs = Array.isArray(pkgRes) ? pkgRes : (pkgRes.packages || pkgRes.catalog || []);
      if (Array.isArray(pkgs) && pkgs.length > 0) {
        state.packagesList = pkgs;
        populatePackagesDropdowns();
      }
      return state.packagesList || [];
    } catch (e) {
      console.warn('[CustomerModule] Failed to ensure packages loaded:', e.message);
      return [];
    }
  }

  function populatePackagesDropdowns() {
    const pkgSelect = document.getElementById('v2AddCustPackage');
    if (!pkgSelect) return;
    const catSelect = document.getElementById('v2AddCustCategory');
    const selectedCat = (catSelect ? catSelect.value : 'dcc').toLowerCase();

    if (!Array.isArray(state.packagesList) || state.packagesList.length === 0) {
      pkgSelect.innerHTML = '<option value="">Loading packages…</option>';
      ensurePackagesLoaded().then(() => populatePackagesDropdowns());
      updatePackageSummary();
      return;
    }

    const filtered = state.packagesList.filter(p => {
      if (!p || p.is_active === false) return false;
      const pName = String(p.name || '');
      // Exclude automated test packages
      if (/pkg-mx0|p-mx0|TEST|test_pkg/i.test(pName)) return false;

      const items = Array.isArray(p.items) ? p.items : [];
      if (selectedCat === 'dcc') {
        return p.includes_dcc || items.some(i => i.service_category === 'dcc' || i.service_category === 'daily_car_cleaning') || /dcc|daily/i.test(pName);
      } else if (selectedCat === 'car_wash') {
        return (!p.includes_dcc && !p.includes_solar && items.some(i => i.service_category === 'car_wash' || i.service_category === 'car_washing')) || (/wash|cws/i.test(pName) && !/dcc|daily/i.test(pName));
      } else if (selectedCat === 'solar') {
        return p.includes_solar || items.some(i => i.service_category === 'solar' || i.service_category === 'solar_cleaning') || /solar/i.test(pName);
      } else if (selectedCat === 'detailing') {
        return items.some(i => i.service_category === 'detailing') || /detail|ceramic/i.test(pName);
      }
      return true;
    });

    const cleanList = filtered.filter(p => !/pkg-mx0|p-mx0|TEST/i.test(p.name || ''));
    const listToRender = cleanList;
    let html = '<option value="">No Initial Package (Pay Per Service / On-Demand)</option>';
    if (listToRender.length === 0) {
      html = '<option value="">No packages for this category (Pay Per Service / On-Demand)</option>';
    } else {
      const firstVeh = (state.addWizard && Array.isArray(state.addWizard.vehicles) && state.addWizard.vehicles[0]) ? state.addWizard.vehicles[0] : null;
      const hasSeater = Boolean(firstVeh && firstVeh.seaterType);
      const is5Plus = hasSeater && firstVeh.seaterType === '5_plus_seater';
      listToRender.forEach(p => {
        const pName = escapeHtml(p.name || p.title || 'Package');
        const pId = escapeHtml(p.id);
        let priceText = '';
        if (hasSeater) {
          const applicablePrice = is5Plus ? (p.price_5_plus_seater ?? p.price_5_seater) : (p.price_5_seater ?? p.price_5_plus_seater);
          if (applicablePrice != null) {
            priceText = ` — ₹${Number(applicablePrice).toLocaleString('en-IN')} (${is5Plus ? '5+ Seater' : '5 Seater'})`;
          }
        } else {
          const price5 = p.price_5_seater != null ? `₹${Number(p.price_5_seater).toLocaleString('en-IN')}` : '';
          const price5Plus = p.price_5_plus_seater != null ? ` / ₹${Number(p.price_5_plus_seater).toLocaleString('en-IN')}` : '';
          priceText = price5 ? ` — ${price5}${price5Plus}` : '';
        }
        const validity = p.validity_days ? ` (${p.validity_days}d)` : '';
        html += `<option value="${pName}" data-pkg-id="${pId}">${pName}${validity}${priceText}</option>`;
      });
    }
    pkgSelect.innerHTML = html;
    updatePackageSummary();
  }

  function updatePackageSummary() {
    const summaryEl = document.getElementById('v2AddCustPackageSummary');
    if (!summaryEl) return;
    const pkgSelect = document.getElementById('v2AddCustPackage');
    const selectedOption = pkgSelect ? pkgSelect.options[pkgSelect.selectedIndex] : null;
    const pkgId = selectedOption ? selectedOption.getAttribute('data-pkg-id') : null;
    const priceInput = document.getElementById('v2AddCustPrice');

    if (!pkgId) {
      summaryEl.innerHTML = '<span style="color:#64748b;">No initial package selected. Customer will be enrolled for On-Demand / Pay-per-service booking.</span>';
      if (priceInput && priceInput.dataset.autoFilled === 'true') {
        priceInput.value = '';
      }
      return;
    }

    const pkg = (state.packagesList || []).find(p => String(p.id) === String(pkgId));
    if (!pkg) {
      summaryEl.innerHTML = '<span style="color:#64748b;">Package details loaded from catalogue.</span>';
      return;
    }

    const firstVeh = (state.addWizard && Array.isArray(state.addWizard.vehicles) && state.addWizard.vehicles[0]) ? state.addWizard.vehicles[0] : null;
    const is5Plus = firstVeh && firstVeh.seaterType === '5_plus_seater';
    const applicablePrice = is5Plus ? (pkg.price_5_plus_seater ?? pkg.price_5_seater) : (pkg.price_5_seater ?? pkg.price_5_plus_seater);

    if (priceInput && (priceInput.value === '' || priceInput.dataset.autoFilled === 'true')) {
      if (applicablePrice != null) {
        priceInput.value = applicablePrice;
        priceInput.dataset.autoFilled = 'true';
      }
    }

    const p5 = pkg.price_5_seater != null ? `₹${Number(pkg.price_5_seater).toLocaleString('en-IN')}` : 'Custom';
    const p5p = pkg.price_5_plus_seater != null ? `₹${Number(pkg.price_5_plus_seater).toLocaleString('en-IN')}` : 'Custom';
    const val = pkg.validity_days ? `${pkg.validity_days} Days Validity` : 'Ongoing';
    const items = (Array.isArray(pkg.items) && pkg.items.length)
      ? pkg.items.map(i => `<span style="display:inline-block; margin:2px 4px 2px 0; padding:2px 8px; border-radius:12px; background:#e2e8f0; font-size:11px; font-weight:500; color:#334155;">${escapeHtml(i.service_name || 'Service')} (${escapeHtml(i.frequency || 'incl.')} ×${i.quantity || 1})</span>`).join('')
      : '<span style="color:#64748b;">Standard inclusions</span>';

    const vehBadge = firstVeh && (firstVeh.registrationNo || firstVeh.carMake)
      ? `<div style="margin-top:6px; font-size:11.5px; color:#1e40af; font-weight:600;">Enrolling: ${escapeHtml(firstVeh.registrationNo || 'Vehicle 1')} (${is5Plus ? '5+ Seater' : '5 Seater'}) &rarr; Applicable Rate: ₹${Number(applicablePrice || 0).toLocaleString('en-IN')}</div>`
      : '';

    const pricingLine = (firstVeh && firstVeh.seaterType)
      ? `<strong>Rate (${is5Plus ? '5+ Seater' : '5-Seater'}):</strong> <strong>${applicablePrice != null ? `₹${Number(applicablePrice).toLocaleString('en-IN')}` : 'Custom'}</strong>`
      : `<strong>Standard Pricing:</strong> 5-Seater: <strong>${p5}</strong> &nbsp;|&nbsp; 5+ Seater: <strong>${p5p}</strong>`;

    summaryEl.innerHTML = `
      <div style="display:flex; justify-content:space-between; align-items:center; flex-wrap:wrap; gap:8px;">
        <strong style="font-size:13.5px; color:#0f172a;">${escapeHtml(pkg.name)}</strong>
        <span class="cwp-v2-cust-vehicle-count" style="font-size:11px; background:#dbeafe; color:#1e40af; font-weight:600; padding:2px 8px; border-radius:12px;">${val}</span>
      </div>
      <div style="margin-top:5px; font-size:12px; color:#475569;">
        ${pricingLine}
      </div>
      ${vehBadge}
      <div style="margin-top:6px; font-size:11px; color:#475569;">
        <div style="font-weight:600; margin-bottom:3px;">Included Services:</div>
        <div style="display:flex; flex-wrap:wrap;">${items}</div>
      </div>
    `;
  }

  // Export module interface
  window.CWP_ADMIN_V2.customers = {
    init,
    loadData,
    selectCustomer,
    focusCustomer,
    closeDetailPanel,
    openAddCustomerModal,
    openEditCustomerModal,
    toggleVehicleExtra,
    addWizardVehicle,
    removeWizardVehicle,
    toggleWizardVehiclePending,
    toggleEditVehiclePending,
    isPendingPlate,
    removeWizardSolar,
    handleWizardVehiclePhoto,
    removeWizardVehiclePhoto,
    addEditVehicle,
    removeEditVehicle,
    handleEditVehiclePhoto,
    removeEditVehiclePhoto,
    viewVehiclePhoto,
    switchEditCustomerTab,
    getState: () => state
  };

  // Auto-init on load if DOM ready
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }

})(window);

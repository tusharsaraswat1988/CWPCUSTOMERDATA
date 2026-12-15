/**
 * =========================================================================
 * CWP ADMIN V2 — STAFF MANAGEMENT MODULE
 * =========================================================================
 * Strictly scoped to window.CWP_ADMIN_V2.staff.
 * English-only Admin UI, Material Symbols only, zero mocks, zero emojis.
 *
 * Capabilities:
 * - Live data from getStaffList, getDesignationsList, getAllRoutes,
 *   getAllCustomers, getDailyCleanReports, getSpecialJobs
 * - Split-view directory (36px compact rows) + dismissible Detail Panel
 * - 5 Detail Tabs: Overview, Assignments, Performance, Leave, Activity
 * - 5-Step Add Staff wizard & 4-Tab Edit Staff form with dirty-state guard
 * - Credential security: masked PIN, explicit revealStaffPin, resetStaffPin,
 *   unlockStaff, zero accidental PIN reset on edit
 */

(function (window) {
  'use strict';

  window.CWP_ADMIN_V2 = window.CWP_ADMIN_V2 || {};

  const state = {
    allStaff: [],
    filteredStaff: [],
    selectedStaff: null,
    activeDetailTab: 'overview',
    designations: [],
    routes: [],
    customers: [],
    dailyAssignments: [],
    dailyAssignmentsLoaded: false,
    cleanReports: [],
    specialJobs: [],
    seeJobs: [],
    seeJobsLoadError: null,
    kpiFilter: null,
    searchQuery: '',
    filters: {
      status: 'all',
      designation: 'all',
      route: 'all'
    },
    sort: {
      column: 'id',
      direction: 'asc'
    },
    pagination: {
      currentPage: 1,
      pageSize: 25,
      totalRecords: 0
    },
    addWizard: {
      currentStep: 1
    },
    editForm: {
      currentTab: 'basic',
      staff: null,
      activeLocks: null,
      isDirty: false
    },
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

  function getCleanPhone10(phone) {
    if (!phone) return '';
    const clean = String(phone).replace(/\D/g, '');
    return clean.length > 10 ? clean.slice(-10) : clean;
  }

  function formatPhoneDisplay(phone) {
    if (!phone) return '—';
    const num10 = getCleanPhone10(phone);
    if (num10.length === 10) return `+91 ${num10.slice(0, 5)} ${num10.slice(5)}`;
    return phone;
  }

  function escapeHtml(val) {
    if (window.CWP_ADMIN_V2.ui && typeof window.CWP_ADMIN_V2.ui.escapeHtml === 'function') {
      return window.CWP_ADMIN_V2.ui.escapeHtml(val);
    }
    return String(val === null || val === undefined ? '' : val)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function getInitials(name) {
    if (!name) return 'ST';
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return name.slice(0, 2).toUpperCase();
  }

  function getStaffDisplayCode(s) {
    if (!s) return '';
    return String(s.staffCode || s.staff_code || s.id || '').trim();
  }

  function isSupervisoryStaff(s) {
    if (!s) return false;
    if (s.isSupervisory === true) return true;
    const dId = String(s.designationId || s.designation_id || '').trim().toLowerCase();
    if (dId === 'supervisor' || dId === 'team_leader' || dId === 'zone_manager' || dId === 'operations_manager') {
      return true;
    }
    const dObj = (state.designations || []).find(d => String(d.id || '').toLowerCase() === dId);
    return Boolean(dObj && dObj.isSupervisory);
  }

  function getSupervisorOptionsHtml(excludeStaffId = null) {
    const excl = excludeStaffId ? String(excludeStaffId).trim().toLowerCase() : '';
    const supervisors = state.allStaff.filter(s => {
      const isAct = s.isActive !== false && s.active !== 'No';
      if (!isAct || !isSupervisoryStaff(s)) return false;
      const sId = String(s.dbId || s.id || '').trim().toLowerCase();
      return !excl || sId !== excl;
    });
    const defaultLabel = supervisors.length > 0
      ? 'None (Direct)'
      : 'None (Direct — Create a Supervisor first)';
    return `<option value="">${defaultLabel}</option>` + supervisors.map(s =>
      `<option value="${escapeHtml(s.dbId || s.id)}">${escapeHtml(s.name)} (${escapeHtml(getStaffDisplayCode(s))})</option>`
    ).join('');
  }

  function getIstTodayIso() {
    try {
      const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Kolkata',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).formatToParts(new Date());
      const y = parts.find(p => p.type === 'year')?.value;
      const m = parts.find(p => p.type === 'month')?.value;
      const d = parts.find(p => p.type === 'day')?.value;
      if (y && m && d) return `${y}-${m}-${d}`;
    } catch (_) {}
    return new Date().toISOString().split('T')[0];
  }

  function matchesStaffRecord(s, candId, candCode) {
    if (!s) return false;
    const dbIdLower = String(s.dbId || s.id || '').trim().toLowerCase();
    const codeUpper = getStaffDisplayCode(s).toUpperCase();
    const idLower = candId ? String(candId).trim().toLowerCase() : '';
    const idUpper = candId ? String(candId).trim().toUpperCase() : '';
    const cUpper = candCode ? String(candCode).trim().toUpperCase() : '';
    return Boolean(
      (dbIdLower && idLower && dbIdLower === idLower) ||
      (codeUpper && cUpper && codeUpper === cUpper) ||
      (codeUpper && idUpper && codeUpper === idUpper)
    );
  }

  function getStaffActiveWorkloadLocks(s) {
    const locks = { can_dcc: null, can_car_wash: null, can_solar: null, can_detailing: null };
    const reasons = [];
    if (!s) return { locks, hasAny: false, reasons };

    const routes = Array.isArray(s._assignedRoutes) ? s._assignedRoutes : [];
    const dccStops = Array.isArray(s._assignedCustomers) ? s._assignedCustomers : [];
    const pendingDcc = Array.isArray(s._todayReports)
      ? s._todayReports.filter(r => String(r.status || '').toLowerCase() === 'auto_generated')
      : [];

    if (routes.length > 0) {
      const rNames = routes.map(r => r.route_name || r.name).filter(Boolean).join(', ');
      locks.can_dcc = rNames ? `Route: ${rNames}` : `${routes.length} active route(s)`;
      reasons.push(locks.can_dcc);
    } else if (dccStops.length > 0) {
      locks.can_dcc = `${dccStops.length} assigned DCC stop(s)`;
      reasons.push(locks.can_dcc);
    } else if (pendingDcc.length > 0) {
      locks.can_dcc = `${pendingDcc.length} pending DCC job(s)`;
      reasons.push(locks.can_dcc);
    }

    const openStatuses = new Set(['scheduled', 'assigned', 'enrolled', 'in_progress']);
    const counts = { can_car_wash: 0, can_solar: 0, can_detailing: 0 };
    (s._specialJobs || []).forEach(j => {
      const st = String(j.status || '').toLowerCase();
      if (!openStatuses.has(st)) return;
      const cat = String(j.serviceCategory || j.service_category || j.service_category_id || '').toLowerCase();
      if (cat === 'car_wash' || cat === 'car_washing') counts.can_car_wash += 1;
      else if (cat === 'solar' || cat === 'solar_cleaning') counts.can_solar += 1;
      else if (cat === 'detailing' || cat === 'interior_detailing' || cat === 'exterior_detailing') counts.can_detailing += 1;
    });

    if (counts.can_car_wash > 0) {
      locks.can_car_wash = `${counts.can_car_wash} active Car Wash job(s)`;
      reasons.push(locks.can_car_wash);
    }
    if (counts.can_solar > 0) {
      locks.can_solar = `${counts.can_solar} active Solar job(s)`;
      reasons.push(locks.can_solar);
    }
    if (counts.can_detailing > 0) {
      locks.can_detailing = `${counts.can_detailing} active Detailing job(s)`;
      reasons.push(locks.can_detailing);
    }

    return { locks, hasAny: reasons.length > 0, reasons };
  }

  function hasAuthToken() {
    const gate = document.getElementById('v2LoginGate');
    if (gate && !gate.hidden && gate.style.display !== 'none') return false;
    const token = (window.CWP_ADMIN_V2.auth && typeof window.CWP_ADMIN_V2.auth.getToken === 'function')
      ? window.CWP_ADMIN_V2.auth.getToken()
      : (sessionStorage.getItem('cwp_admin_token') || localStorage.getItem('cwp_admin_token') || '');
    return Boolean(token && token.trim());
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

    window.addEventListener('cwp-v2:tab-changed', (e) => {
      if (e && e.detail) {
        if (e.detail.tab === 'staff') {
          if (hasAuthToken()) {
            loadData();
          }
        } else {
          if (window.CWP_ADMIN_V2.overlay) {
            ['v2ModalAddStaff', 'v2ModalEditStaff', 'v2ModalStaffAssignJob', 'v2ModalStaffChangeRoute', 'v2ModalStaffResetPin'].forEach(id => {
              window.CWP_ADMIN_V2.overlay.close(id, { pushHistory: false });
            });
          }
        }
      }
    });

    const viewEl = document.getElementById('v2View_staff');
    if (viewEl && viewEl.classList.contains('is-active') && hasAuthToken()) {
      loadData();
    }
  }

  // -------------------------------------------------------------------------
  // LIVE DATA LOADING & METRIC COMPUTATION
  // -------------------------------------------------------------------------
  async function loadData(forceRefresh = false) {
    if (state.isLoading || !hasAuthToken()) return;
    state.isLoading = true;

    const tbody = document.getElementById('v2StaffTableBody');
    if (tbody && state.allStaff.length === 0 && window.CWP_ADMIN_V2.ui) {
      window.CWP_ADMIN_V2.ui.renderSkeletonRows(tbody, 6, 8);
    }

    try {
      const api = window.CWP_ADMIN_V2.api;
      const todayIso = getIstTodayIso();

      const [staffRes, desigRes, routesRes, custRes, reportsRes, jobsRes, assignRes] = await Promise.allSettled([
        api.request('getStaffList'),
        api.request('getDesignationsList'),
        api.request('getAllRoutes'),
        api.request('getAllCustomers', { forceRefresh }),
        api.request('getDailyCleanReports', { date: todayIso }),
        api.request('getSpecialJobs'),
        api.request('getDailyCleanAssignments', {})
      ]);

      const staffVal = staffRes.status === 'fulfilled' ? staffRes.value : null;
      const staffArr = Array.isArray(staffVal) ? staffVal : (Array.isArray(staffVal && staffVal.staff) ? staffVal.staff : (Array.isArray(staffVal && staffVal.staffList) ? staffVal.staffList : null));
      if (staffArr) {
        state.allStaff = staffArr;
      } else {
        throw new Error((staffRes.reason && staffRes.reason.message) || 'Failed to load staff roster');
      }

      if (desigRes.status === 'fulfilled' && desigRes.value && Array.isArray(desigRes.value.designations || desigRes.value)) {
        state.designations = Array.isArray(desigRes.value) ? desigRes.value : desigRes.value.designations;
      }

      if (routesRes.status === 'fulfilled' && routesRes.value) {
        const rv = routesRes.value;
        state.routes = Array.isArray(rv) ? rv : (Array.isArray(rv.routes) ? rv.routes : []);
      }

      if (custRes.status === 'fulfilled' && Array.isArray(custRes.value)) {
        state.customers = custRes.value.filter(c => !c.isLead && c.tag !== 'lead');
      }

      if (reportsRes.status === 'fulfilled' && reportsRes.value) {
        const rep = reportsRes.value;
        state.cleanReports = Array.isArray(rep)
          ? rep
          : (Array.isArray(rep.records) ? rep.records : (Array.isArray(rep.reports) ? rep.reports : []));
      }

      if (jobsRes.status === 'fulfilled' && jobsRes.value) {
        const jb = jobsRes.value;
        state.specialJobs = Array.isArray(jb) ? jb : (Array.isArray(jb.jobs) ? jb.jobs : []);
      }

      if (assignRes.status === 'fulfilled' && assignRes.value && assignRes.value.success !== false) {
        const av = assignRes.value;
        state.dailyAssignments = Array.isArray(av.assignments) ? av.assignments : (Array.isArray(av.data) ? av.data : []);
        state.dailyAssignmentsLoaded = true;
      } else {
        state.dailyAssignments = [];
        state.dailyAssignmentsLoaded = false;
      }

      state.seeJobs = [];
      state.seeJobsLoadError = null;

      enrichStaffMetrics();
      populateFilterDropdowns();
      populateFormDropdowns();
      updateKpis();
      applyFiltersAndSearch();

      if (state.selectedStaff) {
        const found = state.allStaff.find(s => s.id === state.selectedStaff.id);
        if (found) selectStaff(found.id);
        else closeDetailPanel();
      } else {
        closeDetailPanel();
      }
    } catch (err) {
      console.error('[StaffModule] Error loading staff data:', err);
      if (tbody) {
        tbody.innerHTML = `
          <tr>
            <td colspan="8" style="text-align:center; padding: 36px 16px;">
              <div class="cwp-v2-empty-state-panel" role="alert">
                <span class="material-symbols-outlined cwp-v2-empty-state-icon" style="color:var(--cwp-v2-status-danger);">error_outline</span>
                <div class="cwp-v2-empty-state-title">Failed to load staff roster</div>
                <div class="cwp-v2-empty-state-desc">${escapeHtml(err.message || 'Please check your connection.')}</div>
                <button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-sm" onclick="window.CWP_ADMIN_V2.staff.loadData(true)" style="margin-top:8px;">
                  <span class="material-symbols-outlined" style="font-size:16px;">refresh</span>
                  <span>Retry</span>
                </button>
              </div>
            </td>
          </tr>
        `;
      }
      if (window.CWP_ADMIN_V2.toast) {
        window.CWP_ADMIN_V2.toast.error('Failed to load staff: ' + (err.message || 'Error'));
      }
    } finally {
      state.isLoading = false;
    }
  }

  function enrichStaffMetrics() {
    const NON_COMPLETED_REPORT_STATUSES = new Set([
      'auto_generated', 'pending', 'missed', 'car_not_available',
      'car_not_present', 'customer_absent', 'vehicle_not_available',
      'skipped', 'unable_to_complete', 'rejected'
    ]);

    state.allStaff.forEach(s => {
      const myDbIdLower = String(s.dbId || s.id || '').trim().toLowerCase();
      s._subordinates = state.allStaff.filter(other => {
        const repId = String(other.reportsToId || other.reports_to_id || '').trim().toLowerCase();
        return Boolean(myDbIdLower && repId && repId === myDbIdLower);
      });

      // Assigned routes (from public.routes SSOT; canonical staff_id/staff_code takes precedence over legacy assigned_staff_id)
      const myRoutes = state.routes.filter(r =>
        matchesStaffRecord(s, r.staff_id || r.assigned_staff_id, r.staff_code || r.assigned_staff_code)
      );
      s._assignedRoutes = myRoutes;
      if (myRoutes.length > 0) {
        s._routeDisplay = myRoutes.map(r => r.route_name || r.name).join(', ');
      } else if (isSupervisoryStaff(s)) {
        const subCount = s._subordinates.length;
        s._routeDisplay = subCount > 0
          ? `Supervisor (${subCount} ${subCount === 1 ? 'cleaner' : 'cleaners'})`
          : 'Supervisor (0 cleaners)';
      } else {
        s._routeDisplay = s.teamName || 'Unassigned';
      }

      // Assigned active DCC stops/customers (Daily Target — route_stops SSOT via getDailyCleanAssignments)
      const myAssignments = (state.dailyAssignments || []).filter(a =>
        a.isAssigned && matchesStaffRecord(s, a.staffId, a.staffCode)
      );
      const routeStopSum = myRoutes.reduce((sum, r) => sum + (Number(r.stop_count) || 0), 0);
      const useLegacyCustomerFallback = !state.dailyAssignmentsLoaded && state.routes.length === 0;
      const myLegacyCustomers = useLegacyCustomerFallback
        ? state.customers.filter(c =>
            matchesStaffRecord(s, c.staffDbId, c.staffId) &&
            c.active !== 'No' && c.active !== false && !c.isStopped
          )
        : [];

      s._assignedCustomers = state.dailyAssignmentsLoaded ? myAssignments : (myAssignments.length > 0 ? myAssignments : myLegacyCustomers);
      s._dailyTarget = myAssignments.length > 0
        ? myAssignments.length
        : (routeStopSum > 0 ? routeStopSum : (useLegacyCustomerFallback ? myLegacyCustomers.length : 0));

      // Today's Clean Reports (Today's Progress — exclude auto_generated pending & non-completed rows)
      const myReports = state.cleanReports.filter(r =>
        matchesStaffRecord(
          s,
          r.staffDbId || r.actual_staff_id || r.assigned_staff_id || r.staff_id || r.staffId,
          r.actual_staff_code || r.staff_code || r.staffCode
        )
      );
      s._todayReports = myReports;
      s._completedToday = myReports.filter(r => {
        const st = String(r.status || '').trim().toLowerCase();
        return st ? !NON_COMPLETED_REPORT_STATUSES.has(st) : false;
      }).length;

      // Special jobs
      const myJobs = state.specialJobs.filter(j =>
        matchesStaffRecord(s, j.staff_id || j.assigned_staff_id, j.staffId || j.staff_code || j.staffCode)
      );
      s._specialJobs = myJobs;

      // Canonical SEE assignments/executions are a separate source from legacy
      // special jobs and DCC reports. Keep them separate to avoid double count.
      s._seeJobs = state.seeJobs.filter(j =>
        matchesStaffRecord(s, j.staff_id, j.assigned_staff_code || j.staff_code)
      );
    });
  }

  function updateKpis() {
    const list = state.allStaff;
    const total = list.length;
    const active = list.filter(s => s.isActive !== false && s.active !== 'No').length;
    const inactive = list.filter(s => s.isActive === false || s.active === 'No').length;
    const locked = list.filter(s => s.isLocked === true).length;

    const elTotal = document.getElementById('v2StaffKpiTotal');
    const elActive = document.getElementById('v2StaffKpiActive');
    const elInactive = document.getElementById('v2StaffKpiInactive');
    const elLocked = document.getElementById('v2StaffKpiLocked');

    if (elTotal) elTotal.textContent = total;
    if (elActive) elActive.textContent = active;
    if (elInactive) elInactive.textContent = inactive;
    if (elLocked) elLocked.textContent = locked;
  }

  function handleKpiClick(filterType) {
    document.querySelectorAll('.cwp-v2-staff-kpi-card').forEach(c => c.classList.remove('is-active'));
    if (state.kpiFilter === filterType) {
      state.kpiFilter = null;
    } else {
      state.kpiFilter = filterType;
      const card = document.querySelector(`.cwp-v2-staff-kpi-card[data-kpi="${filterType}"]`);
      if (card) card.classList.add('is-active');
    }
    applyFiltersAndSearch();
  }

  // -------------------------------------------------------------------------
  // SEARCH, FILTERING, SORTING & PAGINATION
  // -------------------------------------------------------------------------
  function applyFiltersAndSearch() {
    let result = [...state.allStaff];

    if (state.kpiFilter === 'active') {
      result = result.filter(s => s.isActive !== false && s.active !== 'No');
    } else if (state.kpiFilter === 'inactive') {
      result = result.filter(s => s.isActive === false || s.active === 'No');
    } else if (state.kpiFilter === 'locked') {
      result = result.filter(s => s.isLocked === true);
    }

    const q = (state.searchQuery || '').trim().toLowerCase();
    if (q) {
      result = result.filter(s => {
        const name = (s.name || '').toLowerCase();
        const code = getStaffDisplayCode(s).toLowerCase();
        const id = (s.id || '').toLowerCase();
        const phone = (s.phone || '').toLowerCase();
        const desig = (s.designationName || s.designationId || '').toLowerCase();
        const route = (s._routeDisplay || '').toLowerCase();
        return name.includes(q) || code.includes(q) || id.includes(q) || phone.includes(q) || desig.includes(q) || route.includes(q);
      });
    }

    if (state.filters.status === 'active') {
      result = result.filter(s => s.isActive !== false && s.active !== 'No');
    } else if (state.filters.status === 'inactive') {
      result = result.filter(s => s.isActive === false || s.active === 'No');
    } else if (state.filters.status === 'locked') {
      result = result.filter(s => s.isLocked === true);
    }

    if (state.filters.designation !== 'all') {
      result = result.filter(s => String(s.designationId || 'cleaner').toLowerCase() === state.filters.designation.toLowerCase());
    }

    if (state.filters.route !== 'all') {
      result = result.filter(s => (s._routeDisplay || '').toLowerCase().includes(state.filters.route.toLowerCase()));
    }

    const { column, direction } = state.sort;
    result.sort((a, b) => {
      let valA = '';
      let valB = '';
      switch (column) {
        case 'name':
          valA = (a.name || '').toLowerCase();
          valB = (b.name || '').toLowerCase();
          break;
        case 'id':
          valA = getStaffDisplayCode(a).toLowerCase();
          valB = getStaffDisplayCode(b).toLowerCase();
          break;
        case 'phone':
          valA = (a.phone || '').toLowerCase();
          valB = (b.phone || '').toLowerCase();
          break;
        case 'route':
          valA = (a._routeDisplay || '').toLowerCase();
          valB = (b._routeDisplay || '').toLowerCase();
          break;
        case 'target':
          valA = a._dailyTarget || 0;
          valB = b._dailyTarget || 0;
          break;
        case 'status':
          valA = a.isActive === false || a.active === 'No' ? 'inactive' : 'active';
          valB = b.isActive === false || b.active === 'No' ? 'inactive' : 'active';
          break;
        default:
          valA = getStaffDisplayCode(a).toLowerCase();
          valB = getStaffDisplayCode(b).toLowerCase();
      }
      if (valA < valB) return direction === 'asc' ? -1 : 1;
      if (valA > valB) return direction === 'asc' ? 1 : -1;
      return 0;
    });

    state.filteredStaff = result;
    state.pagination.totalRecords = result.length;

    const maxPage = Math.max(1, Math.ceil(result.length / state.pagination.pageSize));
    if (state.pagination.currentPage > maxPage) state.pagination.currentPage = 1;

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

    document.querySelectorAll('.cwp-v2-staff-table th.is-sortable').forEach(th => {
      const col = th.getAttribute('data-sort-col');
      const icon = th.querySelector('.cwp-v2-sort-icon');
      if (col === colName) {
        th.classList.add('is-sorted');
        th.setAttribute('aria-sort', state.sort.direction === 'asc' ? 'ascending' : 'descending');
        if (icon) icon.textContent = state.sort.direction === 'asc' ? 'arrow_upward' : 'arrow_downward';
      } else {
        th.classList.remove('is-sorted');
        th.removeAttribute('aria-sort');
        if (icon) icon.textContent = 'unfold_more';
      }
    });

    applyFiltersAndSearch();
  }

  // -------------------------------------------------------------------------
  // DIRECTORY TABLE RENDERING
  // -------------------------------------------------------------------------
  function renderTable() {
    const tbody = document.getElementById('v2StaffTableBody');
    if (!tbody) return;

    const { currentPage, pageSize, totalRecords } = state.pagination;
    const startIndex = (currentPage - 1) * pageSize;
    const pageRecords = state.filteredStaff.slice(startIndex, startIndex + pageSize);

    if (totalRecords === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="8" style="text-align:center; padding: 36px 16px;">
            <div class="cwp-v2-empty-state-panel">
              <span class="material-symbols-outlined cwp-v2-empty-state-icon" style="font-size:32px;">badge</span>
              <div class="cwp-v2-empty-state-title" style="font-weight:600; margin-top:8px;">No matching staff members</div>
              <div class="cwp-v2-empty-state-desc" style="color:#64748b; font-size:12px;">Try adjusting your search or filter criteria.</div>
            </div>
          </td>
        </tr>
      `;
      return;
    }

    let html = '';
    pageRecords.forEach(s => {
      const isSelected = state.selectedStaff && state.selectedStaff.id === s.id;
      const selectedClass = isSelected ? 'is-selected' : '';
      const name = escapeHtml(s.name || 'Unnamed');
      const desig = escapeHtml(s.designationName || 'Cleaner');
      const staffCode = escapeHtml(s.id || '—');
      const displayCode = escapeHtml(getStaffDisplayCode(s) || '—');
      const phoneDisplay = formatPhoneDisplay(s.phone);
      const cleanPhone = getCleanPhone10(s.phone);
      const routeDisplay = escapeHtml(s._routeDisplay || 'Unassigned');
      const target = s._dailyTarget || 0;
      const completed = s._completedToday || 0;
      const pct = target > 0 ? Math.min(100, Math.round((completed / target) * 100)) : 0;

      const isActive = s.isActive !== false && s.active !== 'No';
      const rowStatusClass = s.isLocked ? 'is-locked' : (!isActive ? 'is-inactive' : '');
      let statusBadge = '';
      if (s.isLocked) {
        statusBadge = `<span class="cwp-v2-badge is-warning" style="font-size:10px; font-weight:600;"><span class="cwp-v2-status-dot dot-warning" aria-hidden="true"></span>Locked</span>`;
      } else if (isActive) {
        statusBadge = `<span class="cwp-v2-badge is-success" style="font-size:10px; font-weight:600;"><span class="cwp-v2-status-dot dot-success" aria-hidden="true"></span>Active</span>`;
      } else {
        statusBadge = `<span class="cwp-v2-badge is-danger" style="font-size:10px; font-weight:600;"><span class="cwp-v2-status-dot dot-danger" aria-hidden="true"></span>Inactive</span>`;
      }

      const isSup = isSupervisoryStaff(s);
      const supTag = isSup ? '<span class="cwp-v2-badge is-primary" style="font-size:10px; border:1px solid #bfdbfe; margin-left:6px;">Supervisor</span>' : '';
      const subDesig = !isSup ? `<span class="cwp-v2-staff-name-sub">• ${desig}</span>` : '';

      html += `
        <tr class="${selectedClass} ${rowStatusClass}" data-staff-id="${staffCode}" tabindex="0">
          <td>
            <div class="cwp-v2-staff-cell-name">
              <span class="cwp-v2-staff-name-main">${name}${supTag}</span>
              ${subDesig}
            </div>
          </td>
          <td><span class="cwp-v2-staff-code-pill">${displayCode}</span></td>
          <td><span style="font-family:monospace; font-weight:500;">${phoneDisplay}</span></td>
          <td><span style="font-size:11.5px; color:#475569;">${routeDisplay}</span></td>
          <td><span style="font-weight:600;">${target} stops</span></td>
          <td>
            <div class="cwp-v2-staff-mini-progress">
              <span>${completed}/${target}</span>
              <div class="cwp-v2-staff-mini-bar">
                <div class="cwp-v2-staff-mini-fill" style="width:${pct}%;"></div>
              </div>
            </div>
          </td>
          <td>${statusBadge}</td>
          <td>
            <div class="cwp-v2-staff-row-actions">
              <button type="button" class="cwp-v2-staff-action-btn" data-action="view" data-id="${staffCode}" title="View Details">
                <span class="material-symbols-outlined">visibility</span>
              </button>
              <button type="button" class="cwp-v2-staff-action-btn" data-action="edit" data-id="${staffCode}" title="Edit Staff">
                <span class="material-symbols-outlined">edit</span>
              </button>
              ${cleanPhone ? `
                <a href="tel:${cleanPhone}" class="cwp-v2-staff-action-btn" title="Call ${phoneDisplay}">
                  <span class="material-symbols-outlined">call</span>
                </a>
                <a href="https://wa.me/91${cleanPhone}" target="_blank" rel="noopener" class="cwp-v2-staff-action-btn" title="WhatsApp">
                  <span class="material-symbols-outlined" style="color:#16a34a;">chat</span>
                </a>
              ` : ''}
              <button type="button" class="cwp-v2-staff-action-btn" data-action="assignJob" data-id="${staffCode}" title="Assign DCC Schedule">
                <span class="material-symbols-outlined">assignment_ind</span>
              </button>
              <button type="button" class="cwp-v2-staff-action-btn" data-action="resetPin" data-id="${staffCode}" title="Reset PIN">
                <span class="material-symbols-outlined">pin</span>
              </button>
            </div>
          </td>
        </tr>
      `;
    });

    tbody.innerHTML = html;
  }

  function renderPagination() {
    const { currentPage, pageSize, totalRecords } = state.pagination;
    const totalPages = Math.max(1, Math.ceil(totalRecords / pageSize));
    const startRecord = totalRecords === 0 ? 0 : (currentPage - 1) * pageSize + 1;
    const endRecord = Math.min(totalRecords, currentPage * pageSize);

    const infoEl = document.getElementById('v2StaffPageInfo');
    if (infoEl) infoEl.textContent = `Showing ${startRecord}–${endRecord} of ${totalRecords} staff members`;

    const prevBtn = document.getElementById('v2StaffPagePrev');
    const nextBtn = document.getElementById('v2StaffPageNext');
    if (prevBtn) prevBtn.disabled = currentPage <= 1;
    if (nextBtn) nextBtn.disabled = currentPage >= totalPages;

    const btnsContainer = document.getElementById('v2StaffPageNumbers');
    if (btnsContainer) {
      let btnsHtml = '';
      const startP = Math.max(1, currentPage - 2);
      const endP = Math.min(totalPages, currentPage + 2);
      for (let p = startP; p <= endP; p++) {
        btnsHtml += `<button type="button" class="cwp-v2-staff-page-btn ${p === currentPage ? 'is-active' : ''}" data-page="${p}">${p}</button>`;
      }
      btnsContainer.innerHTML = btnsHtml;
    }
  }

  // -------------------------------------------------------------------------
  // DISMISSIBLE STAFF DETAIL PANEL & 5 DETAIL TABS
  // -------------------------------------------------------------------------
  function closeDetailPanel() {
    state.selectedStaff = null;
    const splitView = document.getElementById('v2StaffSplitView');
    if (splitView) splitView.classList.add('is-detail-closed');
    document.querySelectorAll('#v2StaffTableBody tr.is-selected').forEach(tr => tr.classList.remove('is-selected'));
  }

  function selectStaff(staffId) {
    const targetUpper = String(staffId || '').toUpperCase();
    const found = state.allStaff.find(s =>
      String(s.id || '').toUpperCase() === targetUpper ||
      getStaffDisplayCode(s).toUpperCase() === targetUpper
    );
    if (!found) return;

    state.selectedStaff = found;
    const splitView = document.getElementById('v2StaffSplitView');
    if (splitView) splitView.classList.remove('is-detail-closed');

    document.querySelectorAll('#v2StaffTableBody tr').forEach(tr => {
      if (String(tr.getAttribute('data-staff-id')).toUpperCase() === String(staffId).toUpperCase()) {
        tr.classList.add('is-selected');
        tr.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      } else {
        tr.classList.remove('is-selected');
      }
    });

    renderDetailHeader(found);
    renderDetailTabContent(found, state.activeDetailTab);
  }

  function switchDetailTab(tabName) {
    const normalizedTab = (tabName === 'performance' || tabName === 'leave') ? 'overview' : tabName;
    state.activeDetailTab = normalizedTab;
    document.querySelectorAll('.cwp-v2-staff-detail-tab-btn').forEach(btn => {
      btn.classList.toggle('is-active', btn.getAttribute('data-staff-detail-tab') === normalizedTab);
    });
    if (state.selectedStaff) {
      renderDetailTabContent(state.selectedStaff, normalizedTab);
    }
  }

  function renderDetailHeader(s) {
    const hdr = document.getElementById('v2StaffDetailHeader');
    if (!hdr) return;

    const name = escapeHtml(s.name || 'Unnamed');
    const desig = escapeHtml(s.designationName || 'Cleaner');
    const code = escapeHtml(getStaffDisplayCode(s) || '—');
    const cleanPhone = getCleanPhone10(s.phone);
    const isActive = s.isActive !== false && s.active !== 'No';
    const isSup = isSupervisoryStaff(s);
    const statusBadge = s.isLocked
      ? `<span class="cwp-v2-badge is-warning" style="font-size:10px;">Locked</span>`
      : (isActive
          ? `<span class="cwp-v2-badge is-success" style="font-size:10px;">Active</span>`
          : `<span class="cwp-v2-badge is-danger" style="font-size:10px;">Inactive</span>`);

    hdr.innerHTML = `
      <div class="cwp-v2-staff-detail-title-box">
        <div class="cwp-v2-staff-avatar">${getInitials(s.name)}</div>
        <div>
          <h2 class="cwp-v2-staff-detail-name">${name}</h2>
          <div class="cwp-v2-staff-detail-sub">
            <span class="cwp-v2-staff-code-pill">${code}</span>
            <span>${desig}</span>
            ${statusBadge}
          </div>
        </div>
      </div>
      <div style="display:flex; align-items:center; gap:2px; flex-shrink:0;">
        ${cleanPhone ? `
          <a href="tel:${cleanPhone}" class="cwp-v2-staff-action-btn" title="Call ${formatPhoneDisplay(s.phone)}">
            <span class="material-symbols-outlined">call</span>
          </a>
          <a href="https://wa.me/91${cleanPhone}" target="_blank" rel="noopener" class="cwp-v2-staff-action-btn" title="WhatsApp">
            <span class="material-symbols-outlined" style="color:#16a34a;">chat</span>
          </a>
        ` : ''}
        <button type="button" class="cwp-v2-staff-action-btn" id="v2StaffBtnEdit" title="Edit Staff">
          <span class="material-symbols-outlined">edit</span>
        </button>
        <div style="position:relative; display:inline-block;">
          <button type="button" class="cwp-v2-staff-action-btn" id="v2StaffBtnOverflow" title="More Actions">
            <span class="material-symbols-outlined">more_vert</span>
          </button>
          <div id="v2StaffOverflowMenu" style="display:none; position:absolute; right:0; top:100%; background:#fff; border:1px solid #e2e8f0; border-radius:6px; box-shadow:0 4px 12px rgba(15,23,42,0.14); z-index:20; min-width:170px; padding:4px 0;">
            <button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-sm" style="width:100%; justify-content:flex-start; border-radius:0;" id="v2StaffOfResetPin">
              <span class="material-symbols-outlined" style="font-size:16px;">pin</span>
              <span>Reset 6-Digit PIN</span>
            </button>
            ${s.isLocked ? `
              <button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-sm" style="width:100%; justify-content:flex-start; border-radius:0; color:#d97706;" id="v2StaffOfUnlock">
                <span class="material-symbols-outlined" style="font-size:16px;">lock_open</span>
                <span>Unlock Account</span>
              </button>
            ` : ''}
            <button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-sm" style="width:100%; justify-content:flex-start; border-radius:0;" id="v2StaffOfToggleActive">
              <span class="material-symbols-outlined" style="font-size:16px;">${isActive ? 'pause_circle' : 'play_circle'}</span>
              <span>${isActive ? 'Deactivate Staff' : 'Activate Staff'}</span>
            </button>
            <button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-sm" style="width:100%; justify-content:flex-start; border-radius:0; color:#dc2626;" id="v2StaffOfDelete">
              <span class="material-symbols-outlined" style="font-size:16px;">delete</span>
              <span>Delete Staff</span>
            </button>
          </div>
        </div>
        <button type="button" class="cwp-v2-staff-action-btn" id="v2StaffBtnCloseDetail" title="Close details" aria-label="Close staff details">
          <span class="material-symbols-outlined">close</span>
        </button>
      </div>
    `;

    // Bind header events
    document.getElementById('v2StaffBtnCloseDetail')?.addEventListener('click', closeDetailPanel);
    document.getElementById('v2StaffBtnEdit')?.addEventListener('click', () => openEditStaffModal(s));

    const ofBtn = document.getElementById('v2StaffBtnOverflow');
    const ofMenu = document.getElementById('v2StaffOverflowMenu');
    if (ofBtn && ofMenu) {
      ofBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        ofMenu.style.display = ofMenu.style.display === 'none' ? 'block' : 'none';
      });
    }

    document.getElementById('v2StaffOfResetPin')?.addEventListener('click', () => openResetPinModal(s));
    document.getElementById('v2StaffOfUnlock')?.addEventListener('click', () => unlockStaffAccount(s));
    document.getElementById('v2StaffOfToggleActive')?.addEventListener('click', () => toggleStaffStatus(s));
    document.getElementById('v2StaffOfDelete')?.addEventListener('click', () => deleteStaffConfirm(s));

    // Role- and capability-aware footer quick actions
    const qaBookings = document.getElementById('v2StaffQaViewBookings');
    const qaRoute = document.getElementById('v2StaffQaChangeRoute');
    const qaEditProfile = document.getElementById('v2StaffQaEditProfile');
    const qaLeave = document.getElementById('v2StaffQaMarkLeave');

    const hasOnDemandCap = Boolean(s.can_car_wash || s.can_solar || s.can_detailing || (s._specialJobs && s._specialJobs.length > 0) || (s._seeJobs && s._seeJobs.length > 0));
    const hasDccWork = Boolean(s.can_dcc || (s._assignedRoutes && s._assignedRoutes.length > 0) || (s._assignedCustomers && s._assignedCustomers.length > 0));

    if (qaBookings) {
      qaBookings.style.display = (!isSup && hasOnDemandCap) ? 'inline-flex' : 'none';
      qaBookings.onclick = () => window.CWP_ADMIN_V2.bookings?.navigateToStaffBookings(s.staffCode || s.id);
    }
    if (qaRoute) {
      qaRoute.style.display = (!isSup && hasDccWork) ? 'inline-flex' : 'none';
      qaRoute.onclick = () => openChangeRouteModal(s);
    }
    if (qaEditProfile) {
      qaEditProfile.style.display = isSup ? 'inline-flex' : 'none';
      qaEditProfile.onclick = () => openEditStaffModal(s);
    }
    if (qaLeave) {
      qaLeave.style.display = 'inline-flex';
      qaLeave.innerHTML = `
        <span class="material-symbols-outlined">${isActive ? 'pause_circle' : 'play_circle'}</span>
        <span>${isActive ? 'Mark Inactive' : 'Activate Staff'}</span>
      `;
      qaLeave.onclick = () => toggleStaffStatus(s);
    }
  }

  function renderDetailTabContent(s, tab) {
    const body = document.getElementById('v2StaffDetailScroll');
    if (!body) return;

    const target = s._dailyTarget || 0;
    const completed = s._completedToday || 0;
    const remaining = Math.max(0, target - completed);
    const pct = target > 0 ? Math.min(100, Math.round((completed / target) * 100)) : 0;
    const isSup = isSupervisoryStaff(s);
    const subsList = Array.isArray(s._subordinates) ? s._subordinates : [];
    const activeTab = (tab === 'performance' || tab === 'leave') ? 'overview' : tab;

    if (activeTab === 'overview') {
      const capLabels = CAPABILITY_DEFS
        .filter(def => {
          if (s[def.key] !== undefined) return Boolean(s[def.key]);
          const arr = Array.isArray(s.serviceCapabilities) ? s.serviceCapabilities : [];
          return (def.key === 'can_dcc' && arr.includes('daily_car_cleaning')) ||
                 (def.key === 'can_car_wash' && arr.includes('car_washing')) ||
                 (def.key === 'can_solar' && arr.includes('solar_cleaning')) ||
                 (def.key === 'can_detailing' && arr.includes('detailing'));
        })
        .map(def => `<span class="cwp-v2-staff-cap-pill"><span class="material-symbols-outlined" style="font-size:13px;" aria-hidden="true">${escapeHtml(def.icon)}</span>${escapeHtml(def.label)}</span>`);
      const supDisplay = s.reportsToName
        ? `${s.reportsToName}${s.reportsToCode ? ` (${s.reportsToCode})` : ''}`
        : 'Direct / Operations';
      const showSecNotice = Boolean(s.isLocked || s.hasActiveSession || Number(s.failedAttempts || 0) > 0);

      body.innerHTML = `
        <div class="cwp-v2-staff-summary-grid">
          <div class="cwp-v2-staff-summary-item">
            <span class="cwp-v2-staff-summary-label">Phone</span>
            <span class="cwp-v2-staff-summary-val" style="font-family:monospace;">${escapeHtml(formatPhoneDisplay(s.phone) || 'Not set')}</span>
          </div>
          <div class="cwp-v2-staff-summary-item">
            <span class="cwp-v2-staff-summary-label">Weekly Off</span>
            <span class="cwp-v2-staff-summary-val">${escapeHtml(s.weeklyOff || 'Not set')}</span>
          </div>
          ${!isSup ? `
            <div class="cwp-v2-staff-summary-item">
              <span class="cwp-v2-staff-summary-label">Supervisor</span>
              <span class="cwp-v2-staff-summary-val">${escapeHtml(supDisplay)}</span>
            </div>
            <div class="cwp-v2-staff-summary-item">
              <span class="cwp-v2-staff-summary-label">Zone / Route</span>
              <span class="cwp-v2-staff-summary-val">${escapeHtml(s._routeDisplay || 'Unassigned')}</span>
            </div>
          ` : `
            <div class="cwp-v2-staff-summary-item">
              <span class="cwp-v2-staff-summary-label">Team</span>
              <span class="cwp-v2-staff-summary-val">${escapeHtml(s.teamName || 'General')}</span>
            </div>
            <div class="cwp-v2-staff-summary-item">
              <span class="cwp-v2-staff-summary-label">Team Size</span>
              <span class="cwp-v2-staff-summary-val">${subsList.length} ${subsList.length === 1 ? 'cleaner' : 'cleaners'}</span>
            </div>
          `}
          <div class="cwp-v2-staff-summary-item">
            <span class="cwp-v2-staff-summary-label">Joining Date</span>
            <span class="cwp-v2-staff-summary-val">${escapeHtml(s.dateOfJoining || 'Not recorded')}</span>
          </div>
          ${!isSup && s.teamName ? `
            <div class="cwp-v2-staff-summary-item">
              <span class="cwp-v2-staff-summary-label">Team Name</span>
              <span class="cwp-v2-staff-summary-val">${escapeHtml(s.teamName)}</span>
            </div>
          ` : ''}
          ${!isSup ? `
            <div class="cwp-v2-staff-summary-item" style="grid-column:1 / -1;">
              <span class="cwp-v2-staff-summary-label">Work Capabilities</span>
              <div class="cwp-v2-staff-cap-pills">
                ${capLabels.length > 0 ? capLabels.join('') : '<span style="font-size:12px; color:#64748b;">No service capabilities enabled</span>'}
              </div>
            </div>
          ` : ''}
        </div>

        ${isSup ? `
          <div>
            <div class="cwp-v2-staff-section-title">
              <span>Assigned Cleaners (${subsList.length})</span>
            </div>
            ${subsList.length > 0 ? subsList.map(sub => `
              <div style="padding:9px 12px; border:1px solid #e2e8f0; border-radius:8px; font-size:12.5px; margin-bottom:6px; display:flex; justify-content:space-between; align-items:center; background:#fff;">
                <span><strong>${escapeHtml(sub.name)}</strong> <span style="color:#64748b;">(${escapeHtml(getStaffDisplayCode(sub))})</span></span>
                <span style="color:#475569; font-size:11.5px;">${escapeHtml(sub._routeDisplay || 'Unassigned')}</span>
              </div>
            `).join('') : '<div style="font-size:12.5px; color:#64748b; padding:10px; background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px;">No cleaners assigned to this supervisor yet.</div>'}
          </div>
        ` : `
          <div>
            <div class="cwp-v2-staff-section-title">
              <span>Today's Work Progress</span>
              <span>${pct}%</span>
            </div>
            <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:12px 14px;">
              <div style="display:flex; justify-content:space-between; font-size:12.5px; margin-bottom:8px;">
                <span>Completed: <strong>${completed}</strong> / ${target}</span>
                <span style="color:#64748b;">Remaining: ${remaining}</span>
              </div>
              <div class="cwp-v2-staff-mini-bar" style="width:100%; height:8px;">
                <div class="cwp-v2-staff-mini-fill" style="width:${pct}%;"></div>
              </div>
            </div>
          </div>
        `}

        <div>
          <div class="cwp-v2-staff-section-title">
            <span>Login &amp; Access</span>
          </div>
          <div style="background:#f8fafc; border:1px solid #e2e8f0; border-radius:8px; padding:10px 14px; display:flex; flex-direction:column; gap:6px; font-size:12.5px;">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <span>Login PIN: <strong id="v2StaffMaskedPin" style="font-family:monospace;">••••••</strong></span>
              <div style="display:flex; gap:6px; flex-wrap:wrap;">
                <button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-xs" id="v2StaffBtnRevealPin">Reveal PIN</button>
                <button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-xs" id="v2StaffBtnQuickResetPin">Reset PIN</button>
                <button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-xs" id="v2StaffBtnResetSession" title="Revoke active device lock so staff can log in on a new device">Reset Session</button>
              </div>
            </div>
            ${showSecNotice ? `
              <div style="display:flex; justify-content:space-between; color:#64748b; font-size:11.5px; border-top:1px solid #e2e8f0; padding-top:6px;">
                <span>${s.hasActiveSession ? 'Active on ' + escapeHtml(s.activeDeviceId || 'mobile') : 'No active session'}</span>
                <span style="${s.isLocked || Number(s.failedAttempts || 0) > 0 ? 'color:#b45309; font-weight:600;' : ''}">${s.isLocked ? 'Account Locked' : `Failed attempts: ${s.failedAttempts || 0}`}</span>
              </div>
            ` : ''}
          </div>
        </div>
      `;

      document.getElementById('v2StaffBtnRevealPin')?.addEventListener('click', () => revealStaffPin(s));
      document.getElementById('v2StaffBtnQuickResetPin')?.addEventListener('click', () => openResetPinModal(s));
      document.getElementById('v2StaffBtnResetSession')?.addEventListener('click', () => unlockStaffAccount(s));

    } else if (activeTab === 'assignments') {
      const custList = s._assignedCustomers || [];
      const routeList = s._assignedRoutes || [];
      const reports = s._todayReports || [];
      const withPhoto = reports.filter(r => Boolean(r.photoUrl || r.photo_url)).length;
      const seeJobs = s._seeJobs || [];
      const legacyJobs = s._specialJobs || [];
      const allJobs = seeJobs.length > 0 ? seeJobs : legacyJobs;
      const doneJobsCount = allJobs.filter(j => String(j.status || '').toLowerCase() === 'completed').length;
      const openJobsCount = Math.max(0, allJobs.length - doneJobsCount);
      const proofJobsCount = seeJobs.filter(j => {
        const proof = j.latest_proof_photos || {};
        return (Array.isArray(proof.before) && proof.before.length) || (Array.isArray(proof.after) && proof.after.length);
      }).length;

      body.innerHTML = `
        <div class="cwp-v2-staff-metric-strip">
          <div class="cwp-v2-staff-metric-box">
            <span class="cwp-v2-staff-summary-label">${isSup ? 'Team Size' : "Today's DCC"}</span>
            <span class="cwp-v2-staff-summary-val">${isSup ? `${subsList.length} cleaners` : `${completed} / ${target}`}</span>
          </div>
          <div class="cwp-v2-staff-metric-box">
            <span class="cwp-v2-staff-summary-label">Photo Proofs</span>
            <span class="cwp-v2-staff-summary-val">${withPhoto + proofJobsCount}</span>
          </div>
          <div class="cwp-v2-staff-metric-box">
            <span class="cwp-v2-staff-summary-label">On-Demand Jobs</span>
            <span class="cwp-v2-staff-summary-val">${openJobsCount} open · ${doneJobsCount} done</span>
          </div>
        </div>

        <div>
          <div class="cwp-v2-staff-section-title">
            <span>Assigned Routes (${routeList.length})</span>
          </div>
          ${routeList.length > 0 ? routeList.map(r => {
            const rName = r.route_name || r.name || 'Route';
            const stopCount = r.stop_count != null ? `${r.stop_count} stops` : '';
            const area = (r.zone_name || r.area || '').trim();
            const rightLabel = (area && area.toLowerCase() !== String(rName).toLowerCase()) ? `${area}${stopCount ? ` · ${stopCount}` : ''}` : (stopCount || `${custList.length} stops`);
            return `
              <div style="padding:9px 12px; border:1px solid #e2e8f0; border-radius:8px; font-size:12.5px; display:flex; justify-content:space-between; align-items:center; margin-bottom:6px; background:#fff;">
                <strong>${escapeHtml(rName)}</strong>
                <span style="color:#64748b; font-size:11.5px;">${escapeHtml(rightLabel)}</span>
              </div>
            `;
          }).join('') : '<div style="font-size:12px; color:#64748b;">No dedicated route assigned.</div>'}
        </div>

        <div>
          <div class="cwp-v2-staff-section-title">
            <span>Daily Car Clean Stops (${custList.length})</span>
          </div>
          ${custList.length > 0 ? custList.slice(0, 25).map(c => `
            <div style="padding:8px 12px; border:1px solid #e2e8f0; border-radius:8px; font-size:12.5px; margin-bottom:6px; background:#fff;">
              <div style="font-weight:600; color:#0f172a;">${c.sequenceOrder != null ? `#${escapeHtml(c.sequenceOrder)} · ` : ''}${escapeHtml(c.customerName || c.name || 'Customer')}</div>
              <div style="font-size:11.5px; color:#64748b; margin-top:2px;">${escapeHtml(c.vehicleNumber || c.vehicle || 'No vehicle')} • ${escapeHtml(c.address || c.locality || 'No address')}</div>
            </div>
          `).join('') + (custList.length > 25 ? `<div style="font-size:11.5px; color:#64748b; padding-top:4px;">Showing first 25 of ${custList.length} stops. View full sequence in DCC Route Plan.</div>` : '') : '<div style="font-size:12px; color:#64748b;">No active DCC customers assigned.</div>'}
        </div>

        <div>
          <div class="cwp-v2-staff-section-title">
            <span>On-Demand Service Jobs (${allJobs.length})</span>
          </div>
          ${allJobs.length > 0 ? allJobs.slice(0, 20).map(job => {
            const jobId = job.id || job.jobId || job.job_id || '';
            const svcTitle = job.service_name_snapshot || job.service_type || job.service || 'Service Job';
            const custName = job.customer_name || job.customerName || 'Customer';
            const sched = job.scheduled_date || job.scheduledDate || 'Unscheduled';
            const statusText = String(job.status || 'scheduled').replace(/_/g, ' ');
            return `
              <div style="padding:9px 12px; border:1px solid #e2e8f0; border-radius:8px; font-size:12.5px; margin-bottom:6px; display:flex; justify-content:space-between; align-items:center; gap:8px; background:#fff;">
                <div style="min-width:0;">
                  <div style="font-weight:600; color:#0f172a;">${escapeHtml(svcTitle)} · <span style="text-transform:capitalize; color:#475569; font-weight:500;">${escapeHtml(statusText)}</span></div>
                  <div style="font-size:11.5px; color:#64748b; margin-top:2px;">${escapeHtml(custName)} · ${escapeHtml(sched)}</div>
                </div>
                ${jobId ? `<button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-xs" data-staff-booking-id="${escapeHtml(jobId)}">View</button>` : ''}
              </div>
            `;
          }).join('') : '<div style="font-size:12px; color:#64748b;">No on-demand service jobs assigned.</div>'}
        </div>
      `;

      body.onclick = (event) => {
        const bookingButton = event.target.closest('[data-staff-booking-id]');
        if (bookingButton) window.CWP_ADMIN_V2.bookings?.navigateToBooking(bookingButton.getAttribute('data-staff-booking-id'));
      };

    } else if (activeTab === 'activity') {
      const events = [];
      const custByVehicleOrId = new Map();
      (s._assignedCustomers || []).forEach(c => {
        const label = c.customerName || c.name;
        if (label) {
          if (c.customerId || c.id) custByVehicleOrId.set(String(c.customerId || c.id), label);
          if (c.vehicleNumber || c.vehicle) custByVehicleOrId.set(String(c.vehicleNumber || c.vehicle).toUpperCase(), label);
        }
      });

      if (s.hasActiveSession) {
        events.push({ icon: 'devices', color: '#16a34a', title: `Active Staff Portal Session (${escapeHtml(s.activeDeviceId || 'mobile')})`, time: 'Currently active' });
      }

      const reports = s._todayReports || [];
      const pendingReports = [];
      const actionedReports = [];
      reports.forEach(r => {
        const st = String(r.status || '').trim().toLowerCase();
        if (!st || st === 'auto_generated') pendingReports.push(r);
        else actionedReports.push(r);
      });

      actionedReports.slice(0, 12).forEach(r => {
        const st = String(r.status || 'completed').trim().toLowerCase();
        const isDone = !NON_COMPLETED_REPORT_STATUSES.has(st);
        const veh = r.vehicleNumber || r.vehicle_number || r.vehicle || '';
        const resolvedCust = r.customerName || r.customer_name || (veh && custByVehicleOrId.get(String(veh).toUpperCase())) || (r.customer_id && custByVehicleOrId.get(String(r.customer_id))) || 'Vehicle Stop';
        const statusLabel = st.replace(/_/g, ' ');
        events.push({
          icon: isDone ? 'check_circle' : 'info',
          color: isDone ? '#16a34a' : '#d97706',
          title: `${escapeHtml(resolvedCust)}${veh ? ` (${escapeHtml(veh)})` : ''} — ${escapeHtml(statusLabel)}`,
          time: r.cleanedAt || r.cleaned_at || r.createdAt || 'Today'
        });
      });

      const actJobs = (s._seeJobs && s._seeJobs.length) ? s._seeJobs : (s._specialJobs || []);
      actJobs.slice(0, 12).forEach(job => {
        const svcTitle = job.service_name_snapshot || job.service_type || job.service || 'Service Job';
        const custName = job.customer_name || job.customerName || 'Customer';
        const statusText = String(job.status || 'scheduled').replace(/_/g, ' ');
        const proof = job.latest_proof_photos || {};
        const beforeCount = Array.isArray(proof.before) ? proof.before.length : 0;
        const afterCount = Array.isArray(proof.after) ? proof.after.length : 0;
        const proofMeta = (beforeCount > 0 || afterCount > 0) ? ` · ${beforeCount} before / ${afterCount} after photos` : '';
        events.push({
          icon: String(job.status || '').toLowerCase() === 'completed' ? 'check_circle' : 'event_note',
          color: String(job.status || '').toLowerCase() === 'completed' ? '#16a34a' : '#2563eb',
          title: `${escapeHtml(svcTitle)} — ${escapeHtml(statusText)} (${escapeHtml(custName)})`,
          time: `${escapeHtml(job.scheduled_date || job.scheduledDate || 'Unscheduled')}${proofMeta}`
        });
      });

      if (pendingReports.length > 0 && actionedReports.length === 0) {
        events.push({
          icon: 'schedule',
          color: '#64748b',
          title: `${pendingReports.length} scheduled DCC ${pendingReports.length === 1 ? 'stop' : 'stops'} pending for today`,
          time: 'Awaiting cleaner punch'
        });
      }

      if (s.createdAt) {
        events.push({ icon: 'person_add', color: '#2563eb', title: 'Staff Profile Created', time: new Date(s.createdAt).toLocaleString('en-IN') });
      }

      body.innerHTML = events.length > 0 ? events.map(ev => `
        <div style="display:flex; align-items:flex-start; gap:10px; padding:8px 0; border-bottom:1px dotted #e2e8f0; font-size:12.5px;">
          <span class="material-symbols-outlined" style="font-size:18px; color:${ev.color}; margin-top:1px;">${ev.icon}</span>
          <div>
            <div style="font-weight:500; color:#1e293b;">${ev.title}</div>
            <div style="font-size:11.5px; color:#64748b; margin-top:1px;">${escapeHtml(ev.time)}</div>
          </div>
        </div>
      `).join('') : '<div style="font-size:12.5px; color:#64748b;">No recent activity recorded for this staff member.</div>';
    }
  }

  // -------------------------------------------------------------------------
  // CREDENTIAL SECURITY ACTIONS
  // -------------------------------------------------------------------------
  async function revealStaffPin(s) {
    const el = document.getElementById('v2StaffMaskedPin');
    if (!el) return;
    if (el.dataset.revealed === '1') {
      el.textContent = '••••••';
      el.dataset.revealed = '0';
      return;
    }
    try {
      const res = await window.CWP_ADMIN_V2.api.request('revealStaffPin', {
        staffId: s.id,
        staffCode: s.staffCode || s.staff_code,
        id: s.id
      });
      const pin = (res && (res.pin || res.displayPin)) || s.displayPin || 'Protected';
      el.textContent = pin;
      el.dataset.revealed = '1';
    } catch (err) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.error(err.message || 'Unable to reveal PIN');
    }
  }

  function openResetPinModal(s) {
    document.getElementById('v2StaffResetPinId').value = s.id;
    document.getElementById('v2StaffResetPinName').textContent = `${s.name} (${getStaffDisplayCode(s)})`;
    document.getElementById('v2StaffNewPinInput').value = '';
    if (window.CWP_ADMIN_V2.overlay) window.CWP_ADMIN_V2.overlay.open('v2ModalStaffResetPin');
  }

  async function submitResetPin() {
    const staffId = document.getElementById('v2StaffResetPinId').value;
    const newPin = document.getElementById('v2StaffNewPinInput').value.trim();
    if (!/^\d{6}$/.test(newPin)) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.warning('PIN must be exactly 6 numeric digits.');
      return;
    }
    const btn = document.getElementById('v2BtnSubmitStaffResetPin');
    try {
      await window.CWP_ADMIN_V2.api.withLoadingButton(btn, async () => {
        await window.CWP_ADMIN_V2.api.request('resetStaffPin', { staffId, newPin });
        if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.success(`6-digit PIN updated for ${staffId}.`);
        if (window.CWP_ADMIN_V2.overlay) window.CWP_ADMIN_V2.overlay.close('v2ModalStaffResetPin');
        await loadData(true);
      });
    } catch (err) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.error(err.message || 'PIN reset failed');
    }
  }

  async function unlockStaffAccount(s) {
    if (!confirm(`Unlock login access and clear rate limits for ${s.name} (${s.id})?`)) return;
    try {
      await window.CWP_ADMIN_V2.api.request('unlockStaff', { staffId: s.id });
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.success(`${s.name} unlocked.`);
      await loadData(true);
    } catch (err) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.error(err.message || 'Unlock failed');
    }
  }

  // -------------------------------------------------------------------------
  // OPERATIONAL ACTIONS (Assign Job, Change Route, Toggle Status, Delete)
  // -------------------------------------------------------------------------
  function openAssignJobModal(s) {
    document.getElementById('v2StaffAssignJobId').value = s.id;
    document.getElementById('v2StaffAssignJobName').textContent = `${s.name} (${s.id})`;
    const custSel = document.getElementById('v2StaffAssignCustomerSelect');
    if (custSel) {
      custSel.innerHTML = '<option value="">Select Customer</option>' + state.customers.map(c =>
        `<option value="${escapeHtml(c.id)}">${escapeHtml(c.customerName || c.name)} (${escapeHtml(c.phone || '')})</option>`
      ).join('');
    }
    if (window.CWP_ADMIN_V2.overlay) window.CWP_ADMIN_V2.overlay.open('v2ModalStaffAssignJob', { nested: true });
  }

  async function submitStaffAssignJob() {
    const staffId = document.getElementById('v2StaffAssignJobId').value;
    const customerId = document.getElementById('v2StaffAssignCustomerSelect').value;
    if (!customerId) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.warning('Please select a customer.');
      return;
    }
    const btn = document.getElementById('v2BtnSubmitStaffAssignJob');
    try {
      await window.CWP_ADMIN_V2.api.withLoadingButton(btn, async () => {
        await window.CWP_ADMIN_V2.api.request('assignDailyCleanCustomer', { customerId, staffId });
        if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.success('Customer assigned to staff schedule.');
        if (window.CWP_ADMIN_V2.overlay) window.CWP_ADMIN_V2.overlay.close('v2ModalStaffAssignJob');
        await loadData(true);
      });
    } catch (err) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.error(err.message || 'Assignment failed');
    }
  }

  function openChangeRouteModal(s) {
    document.getElementById('v2StaffChangeRouteStaffId').value = s.dbId || s.id;
    document.getElementById('v2StaffChangeRouteStaffName').textContent = `${s.name} (${getStaffDisplayCode(s)})`;
    const rSel = document.getElementById('v2StaffChangeRouteSelect');
    if (rSel) {
      rSel.innerHTML = '<option value="">Select Route</option>' + state.routes.map(r =>
        `<option value="${escapeHtml(r.id)}">${escapeHtml(r.route_name || r.name)}</option>`
      ).join('');
    }
    if (window.CWP_ADMIN_V2.overlay) window.CWP_ADMIN_V2.overlay.open('v2ModalStaffChangeRoute', { nested: true });
  }

  async function submitChangeRoute() {
    const staffId = document.getElementById('v2StaffChangeRouteStaffId').value;
    const routeId = document.getElementById('v2StaffChangeRouteSelect').value;
    if (!routeId) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.warning('Please select a route.');
      return;
    }
    const btn = document.getElementById('v2BtnSubmitStaffChangeRoute');
    try {
      await window.CWP_ADMIN_V2.api.withLoadingButton(btn, async () => {
        await window.CWP_ADMIN_V2.api.request('assignStaffToRoute', { routeId, staffId });
        if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.success('Staff assigned to route.');
        if (window.CWP_ADMIN_V2.overlay) window.CWP_ADMIN_V2.overlay.close('v2ModalStaffChangeRoute');
        await loadData(true);
      });
    } catch (err) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.error(err.message || 'Route assignment failed');
    }
  }

  async function toggleStaffStatus(s) {
    const isActive = s.isActive !== false && s.active !== 'No';
    const nextActive = !isActive;
    if (!confirm(`Are you sure you want to ${nextActive ? 'activate' : 'mark inactive / on leave'} for ${s.name} (${s.id})?`)) return;
    try {
      await window.CWP_ADMIN_V2.api.request('toggleStaffActive', { staffId: s.id, active: nextActive });
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.success(`${s.name} marked ${nextActive ? 'Active' : 'Inactive'}.`);
      await loadData(true);
    } catch (err) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.error(err.message || 'Status update failed');
    }
  }

  async function deleteStaffConfirm(s) {
    const check = window.prompt(`Type "DELETE" to confirm removing staff member ${s.name} (${s.id}):`);
    if (!check || check.trim().toUpperCase() !== 'DELETE') return;
    try {
      await window.CWP_ADMIN_V2.api.request('deleteStaffMember', { id: s.id });
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.success(`Staff ${s.name} deleted.`);
      closeDetailPanel();
      await loadData(true);
    } catch (err) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.error(err.message || 'Delete failed');
    }
  }

  // -------------------------------------------------------------------------
  // ADD STAFF — 5-STEP GUIDED WIZARD
  // -------------------------------------------------------------------------
  function openAddStaffModal() {
    state.addWizard.currentStep = 1;
    const form = document.getElementById('v2AddStaffForm');
    if (form) form.reset();
    const desigSel = document.getElementById('v2AddStaffDesig');
    if (desigSel && Array.from(desigSel.options).some(o => o.value === 'cleaner')) {
      desigSel.value = 'cleaner';
    }
    const repSel = document.getElementById('v2AddStaffReportsTo');
    if (repSel) {
      repSel.innerHTML = getSupervisorOptionsHtml(null);
      repSel.value = '';
    }
    // Reset 4-bool capability checkboxes to defaults (DCC checked, rest unchecked)
    renderStaffCapabilities('add', 'dcc_only', { can_dcc: true, can_car_wash: false, can_solar: false, can_detailing: false });
    applyDesignationRules('add');
    goToAddStaffStep(1);
    if (window.CWP_ADMIN_V2.overlay) window.CWP_ADMIN_V2.overlay.open('v2ModalAddStaff');
  }

  function goToAddStaffStep(stepNum) {
    if (stepNum < 1 || stepNum > 5) return;
    if (stepNum > state.addWizard.currentStep && !validateAddStaffStep(state.addWizard.currentStep)) return;
    state.addWizard.currentStep = stepNum;

    document.querySelectorAll('#v2ModalAddStaff .cwp-v2-wizard-step').forEach(s => {
      const n = parseInt(s.getAttribute('data-step'), 10);
      s.classList.remove('is-active', 'is-completed');
      if (n === stepNum) s.classList.add('is-active');
      else if (n < stepNum) s.classList.add('is-completed');
    });

    document.querySelectorAll('#v2ModalAddStaff .cwp-v2-wizard-pane').forEach(p => {
      p.classList.toggle('is-active', parseInt(p.getAttribute('data-step-pane'), 10) === stepNum);
    });

    const prevBtn = document.getElementById('v2StaffWizPrev');
    const nextBtn = document.getElementById('v2StaffWizNext');
    const subBtn = document.getElementById('v2StaffWizSubmit');
    if (prevBtn) prevBtn.style.display = stepNum === 1 ? 'none' : 'inline-flex';
    if (nextBtn) nextBtn.style.display = stepNum === 5 ? 'none' : 'inline-flex';
    if (subBtn) subBtn.style.display = stepNum === 5 ? 'inline-flex' : 'none';

    if (stepNum === 5) populateStaffReview();
  }

  function validateAddStaffStep(step) {
    let ok = true;
    if (step === 1) {
      const name = document.getElementById('v2AddStaffName')?.value.trim();
      const phone = document.getElementById('v2AddStaffPhone')?.value.trim();
      if (!name) {
        setFieldErr('v2AddStaffNameField', 'Full name is required.');
        ok = false;
      } else setFieldErr('v2AddStaffNameField', '');

      if (!isValidIndianPhone(phone)) {
        setFieldErr('v2AddStaffPhoneField', 'Valid 10-digit Indian mobile required (6-9).');
        ok = false;
      } else setFieldErr('v2AddStaffPhoneField', '');
    } else if (step === 2) {
      const pin = document.getElementById('v2AddStaffPin')?.value.trim();
      if (!/^\d{6}$/.test(pin || '')) {
        setFieldErr('v2AddStaffPinField', '6-digit numeric PIN is mandatory for new staff.');
        ok = false;
      } else setFieldErr('v2AddStaffPinField', '');
    } else if (step === 4) {
      const capVal = validateStaffModalCapabilities('add');
      if (!capVal.ok) {
        ok = false;
      }
    }
    return ok;
  }

  function setFieldErr(fieldId, msg) {
    const f = document.getElementById(fieldId);
    if (!f) return;
    f.classList.toggle('has-error', Boolean(msg));
    const err = f.querySelector('.cwp-v2-field-error');
    if (err) err.textContent = msg || '';
  }

  // -------------------------------------------------------------------------
  // BRD v1.0 — 4-BOOLEAN STAFF CAPABILITIES (can_dcc, can_car_wash, can_solar, can_detailing)
  // -------------------------------------------------------------------------
  const CAPABILITY_DEFS = [
    { key: 'can_dcc',       label: 'Daily Car Cleaning (DCC)',  icon: 'directions_car'   },
    { key: 'can_car_wash',  label: 'Car Wash',                  icon: 'local_car_wash'   },
    { key: 'can_solar',     label: 'Solar Panel Cleaning',      icon: 'solar_power'      },
    { key: 'can_detailing', label: 'Detailing',                 icon: 'auto_awesome'     }
  ];

  /**
   * Returns { can_dcc, can_car_wash, can_solar, can_detailing } booleans from the modal checkboxes.
   */
  function getStaffModalCapBooleans(context) {
    const prefix = context === 'add' ? 'v2AddStaffCap' : 'v2EditStaffCap';
    const result = {};
    CAPABILITY_DEFS.forEach(def => {
      const el = document.getElementById(prefix + '_' + def.key);
      result[def.key] = el ? el.checked : false;
    });
    return result;
  }

  function deriveWorkTypeFromCaps(caps) {
    const hasDcc = Boolean(caps && caps.can_dcc);
    const hasOther = Boolean(caps && (caps.can_car_wash || caps.can_solar || caps.can_detailing));
    if (hasDcc && hasOther) return 'dcc_and_services';
    if (hasDcc) return 'dcc_only';
    if (hasOther) return 'services_only';
    return 'none';
  }

  function applyWorkTypeFilterToGrid(context, workType) {
    const prefix = context === 'add' ? 'v2AddStaffCap' : 'v2EditStaffCap';
    const capField = document.getElementById(context === 'add' ? 'v2AddStaffCapField' : 'v2EditStaffCapField');
    const descEl = document.getElementById(context === 'add' ? 'v2AddStaffWorkTypeDesc' : 'v2EditStaffWorkTypeDesc');

    if (descEl) {
      if (workType === 'dcc_only') {
        descEl.className = 'cwp-v2-staff-worktype-info is-dcc';
        descEl.innerHTML = `<span class="material-symbols-outlined" aria-hidden="true">directions_car</span><div><strong>DCC Only:</strong> Assigned to Daily Car Cleaning routes only.</div>`;
      } else if (workType === 'services_only') {
        descEl.className = 'cwp-v2-staff-worktype-info';
        descEl.innerHTML = `<span class="material-symbols-outlined" aria-hidden="true">home_repair_service</span><div><strong>On-Demand Services Only:</strong> Select Car Wash, Solar, or Detailing capabilities below.</div>`;
      } else if (workType === 'dcc_and_services') {
        descEl.className = 'cwp-v2-staff-worktype-info';
        descEl.innerHTML = `<span class="material-symbols-outlined" aria-hidden="true">badge</span><div><strong>DCC + On-Demand Services:</strong> Qualified for Daily Car Cleaning and selected on-demand services.</div>`;
      } else {
        descEl.className = 'cwp-v2-staff-worktype-info';
        descEl.innerHTML = `<span class="material-symbols-outlined" aria-hidden="true">block</span><div><strong>No Service Capabilities:</strong> Staff profile is saved without service eligibility until capabilities are assigned.</div>`;
      }
    }

    if (capField) {
      capField.style.display = workType === 'none' ? 'none' : '';
    }

    CAPABILITY_DEFS.forEach(def => {
      const el = document.getElementById(prefix + '_' + def.key);
      if (!el) return;
      const rowLabel = el.closest('label');
      if (workType === 'dcc_only') {
        const show = def.key === 'can_dcc';
        if (rowLabel) rowLabel.style.display = show ? '' : 'none';
        el.checked = show;
      } else if (workType === 'services_only') {
        const show = def.key !== 'can_dcc';
        if (rowLabel) rowLabel.style.display = show ? '' : 'none';
        if (!show) el.checked = false;
      } else if (workType === 'none') {
        if (rowLabel) rowLabel.style.display = 'none';
        el.checked = false;
      } else {
        if (rowLabel) rowLabel.style.display = '';
      }
    });
  }

  /**
   * Render 4 checkbox toggles for capabilities.
   * caps: { can_dcc, can_car_wash, can_solar, can_detailing } or null (uses defaults)
   */
  function renderStaffCapabilities(context, explicitWorkType, caps) {
    const prefix = context === 'add' ? 'v2AddStaffCap' : 'v2EditStaffCap';
    const gridId = context === 'add' ? 'v2AddStaffCapGrid' : 'v2EditStaffCapGrid';
    const hintId = context === 'add' ? 'v2AddStaffCapHint' : 'v2EditStaffCapHint';
    const errId  = context === 'add' ? 'v2AddStaffCapError' : 'v2EditStaffCapError';
    const wtId   = context === 'add' ? 'v2AddStaffWorkType' : 'v2EditStaffWorkType';

    const defaults = { can_dcc: false, can_car_wash: false, can_solar: false, can_detailing: false };
    const activeCaps = Object.assign({}, defaults, caps || {});
    const resolvedWt = explicitWorkType || deriveWorkTypeFromCaps(activeCaps);

    const wtEl = document.getElementById(wtId);
    if (wtEl) wtEl.value = resolvedWt;

    const hintEl = document.getElementById(hintId);
    if (hintEl) hintEl.textContent = 'Select all capabilities this staff member can perform.';

    const errEl = document.getElementById(errId);
    if (errEl) { errEl.style.display = 'none'; errEl.textContent = ''; }

    const gridEl = document.getElementById(gridId);
    if (!gridEl) return;

    const locks = (context === 'edit' && state.editForm.activeLocks && state.editForm.activeLocks.locks)
      ? state.editForm.activeLocks.locks
      : {};

    gridEl.innerHTML = '';
    CAPABILITY_DEFS.forEach(def => {
      const lockReason = locks[def.key] || null;
      const isChecked = Boolean(activeCaps[def.key]) || Boolean(lockReason);
      const label = document.createElement('label');
      label.className = 'cwp-v2-staff-cap-check';
      const lockBadge = lockReason
        ? `<span style="font-size:10px; color:#b45309; background:#fef3c7; border:1px solid #fde68a; border-radius:4px; padding:1px 6px; margin-left:auto;">Active: ${escapeHtml(lockReason)}</span>`
        : '';
      label.innerHTML = `
        <input type="checkbox" id="${prefix}_${def.key}" name="${prefix}_caps" value="${escapeHtml(def.key)}" ${isChecked ? 'checked' : ''} ${lockReason ? 'disabled' : ''} />
        <span class="material-symbols-outlined" style="font-size:16px;" aria-hidden="true">${escapeHtml(def.icon)}</span>
        <span>${escapeHtml(def.label)}</span>
        ${lockBadge}
      `;
      label.querySelector('input').addEventListener('change', (evt) => {
        if (lockReason && !evt.target.checked) {
          evt.target.checked = true;
          return;
        }
        if (context === 'edit') state.editForm.isDirty = true;
        const currentCaps = getStaffModalCapBooleans(context);
        const wtSelect = document.getElementById(wtId);
        if (wtSelect) {
          const nextWt = deriveWorkTypeFromCaps(currentCaps);
          if (wtSelect.value !== 'dcc_and_services' || nextWt === 'none') {
            wtSelect.value = nextWt;
          }
        }
        validateStaffModalCapabilities(context, null, true);
      });
      gridEl.appendChild(label);
    });

    applyWorkTypeFilterToGrid(context, resolvedWt);
  }

  function applyDesignationRules(context) {
    const isAdd = context === 'add';
    const desigEl = document.getElementById(isAdd ? 'v2AddStaffDesig' : 'v2EditStaffDesig');
    const wtEl = document.getElementById(isAdd ? 'v2AddStaffWorkType' : 'v2EditStaffWorkType');
    const descEl = document.getElementById(isAdd ? 'v2AddStaffWorkTypeDesc' : 'v2EditStaffWorkTypeDesc');
    const repSel = document.getElementById(isAdd ? 'v2AddStaffReportsTo' : 'v2EditStaffReportsTo');
    const noticeEl = isAdd ? null : document.getElementById('v2EditStaffDesigNotice');

    if (noticeEl) {
      noticeEl.style.display = 'none';
      noticeEl.textContent = '';
    }

    const desigVal = String(desigEl?.value || 'cleaner').toLowerCase();
    if (desigVal === 'supervisor') {
      if (!isAdd && state.editForm.activeLocks && state.editForm.activeLocks.hasAny) {
        const msg = `Cannot promote to Supervisor while active work is assigned (${state.editForm.activeLocks.reasons.join(', ')}). Transfer or complete that work first.`;
        if (desigEl) desigEl.value = state.editForm.staff?.designationId || 'cleaner';
        if (noticeEl) {
          noticeEl.textContent = msg;
          noticeEl.style.display = 'block';
        }
        if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.warning(msg);
        return false;
      }

      if (wtEl) {
        wtEl.value = 'none';
        wtEl.disabled = true;
      }
      applyWorkTypeFilterToGrid(context, 'none');
      if (descEl) {
        descEl.className = 'cwp-v2-staff-worktype-info';
        descEl.innerHTML = `<span class="material-symbols-outlined" aria-hidden="true">supervisor_account</span><div><strong>Supervisor Role:</strong> Supervisors manage assigned cleaners and cannot be assigned cleaning routes or service jobs.</div>`;
      }
      if (repSel) {
        repSel.value = '';
        repSel.disabled = true;
      }
      return true;
    }

    if (wtEl) wtEl.disabled = false;
    if (repSel) repSel.disabled = false;
    if (isAdd && wtEl && wtEl.value === 'none') {
      renderStaffCapabilities('add', 'dcc_only', { can_dcc: true, can_car_wash: false, can_solar: false, can_detailing: false });
    } else if (!isAdd && wtEl && wtEl.value === 'none' && state.editForm.staff) {
      const s = state.editForm.staff;
      if (s.can_dcc || s.can_car_wash || s.can_solar || s.can_detailing) {
        renderStaffCapabilities('edit', null, {
          can_dcc: Boolean(s.can_dcc),
          can_car_wash: Boolean(s.can_car_wash),
          can_solar: Boolean(s.can_solar),
          can_detailing: Boolean(s.can_detailing)
        });
      } else {
        applyWorkTypeFilterToGrid('edit', wtEl.value);
      }
    }
    return true;
  }

  function handleWorkTypeChange(context, newWorkType) {
    if (context === 'edit') {
      const locks = (state.editForm.activeLocks && state.editForm.activeLocks.locks) || {};
      const blockedReasons = [];
      if ((newWorkType === 'services_only' || newWorkType === 'none') && locks.can_dcc) {
        blockedReasons.push(`DCC (${locks.can_dcc})`);
      }
      if ((newWorkType === 'dcc_only' || newWorkType === 'none')) {
        if (locks.can_car_wash) blockedReasons.push(locks.can_car_wash);
        if (locks.can_solar) blockedReasons.push(locks.can_solar);
        if (locks.can_detailing) blockedReasons.push(locks.can_detailing);
      }
      if (blockedReasons.length > 0) {
        const currentCaps = getStaffModalCapBooleans('edit');
        const fallbackWt = deriveWorkTypeFromCaps(currentCaps);
        const wtEl = document.getElementById('v2EditStaffWorkType');
        if (wtEl && fallbackWt !== newWorkType) wtEl.value = fallbackWt;
        const msg = `Cannot change Work Type: active work assigned for ${blockedReasons.join(', ')}. Reassign or complete that work first.`;
        const errEl = document.getElementById('v2EditStaffCapError');
        if (errEl) {
          errEl.textContent = msg;
          errEl.style.display = 'block';
        }
        if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.warning(msg);
        return;
      }
      state.editForm.isDirty = true;
    }
    const prefix = context === 'add' ? 'v2AddStaffCap' : 'v2EditStaffCap';
    if (newWorkType === 'dcc_and_services') {
      const dccEl = document.getElementById(prefix + '_can_dcc');
      if (dccEl) dccEl.checked = true;
    }
    applyWorkTypeFilterToGrid(context, newWorkType);
    validateStaffModalCapabilities(context, null, true);
  }

  function validateStaffModalCapabilities(context, _ignored, silent = false) {
    const caps = getStaffModalCapBooleans(context);
    const errEl = document.getElementById(context === 'add' ? 'v2AddStaffCapError' : 'v2EditStaffCapError');
    if (errEl) { errEl.style.display = 'none'; errEl.textContent = ''; }
    return { ok: true, caps };
  }

  function getStaffModalSelectedCaps(context, _workType) {
    // Legacy compat: returns array of selected capability IDs
    const bools = getStaffModalCapBooleans(context);
    const result = [];
    if (bools.can_dcc)       result.push('daily_car_cleaning');
    if (bools.can_car_wash)  result.push('car_washing');
    if (bools.can_solar)     result.push('solar_cleaning');
    if (bools.can_detailing) result.push('detailing');
    return result;
  }

  function populateStaffReview() {
    const rev = document.getElementById('v2StaffWizReview');
    if (!rev) return;
    const name = document.getElementById('v2AddStaffName')?.value.trim() || '—';
    const phone = document.getElementById('v2AddStaffPhone')?.value.trim() || '—';
    const desigSel = document.getElementById('v2AddStaffDesig');
    const desig = desigSel?.selectedOptions?.[0]?.text || 'Cleaner';
    const team = document.getElementById('v2AddStaffTeam')?.value.trim() || '—';
    const supSel = document.getElementById('v2AddStaffReportsTo');
    const supLabel = supSel?.value ? (supSel.selectedOptions?.[0]?.text || 'Assigned') : 'None (Direct)';
    const capBools = getStaffModalCapBooleans('add');
    const capLabels = CAPABILITY_DEFS.filter(d => capBools[d.key]).map(d => d.label).join(', ') || 'None';

    rev.innerHTML = `
      <div class="cwp-v2-staff-summary-grid">
        <div class="cwp-v2-staff-summary-item"><span class="cwp-v2-staff-summary-label">Full Name</span><span class="cwp-v2-staff-summary-val">${escapeHtml(name)}</span></div>
        <div class="cwp-v2-staff-summary-item"><span class="cwp-v2-staff-summary-label">Primary Phone</span><span class="cwp-v2-staff-summary-val">${formatPhoneDisplay(phone)}</span></div>
        <div class="cwp-v2-staff-summary-item"><span class="cwp-v2-staff-summary-label">Designation</span><span class="cwp-v2-staff-summary-val">${escapeHtml(desig)}</span></div>
        <div class="cwp-v2-staff-summary-item"><span class="cwp-v2-staff-summary-label">Supervisor</span><span class="cwp-v2-staff-summary-val">${escapeHtml(supLabel)}</span></div>
        <div class="cwp-v2-staff-summary-item"><span class="cwp-v2-staff-summary-label">Team Name</span><span class="cwp-v2-staff-summary-val">${escapeHtml(team)}</span></div>
        <div class="cwp-v2-staff-summary-item" style="grid-column: 1 / -1;"><span class="cwp-v2-staff-summary-label">Service Capabilities</span><span class="cwp-v2-staff-summary-val">${escapeHtml(capLabels)}</span></div>
      </div>
    `;
  }

  async function submitAddStaff() {
    const capVal = validateStaffModalCapabilities('add');
    if (!capVal.ok) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.error(capVal.error);
      goToAddStaffStep(4);
      return;
    }

    const capBools = getStaffModalCapBooleans('add');
    const staffData = {
      name: document.getElementById('v2AddStaffName')?.value.trim(),
      phone: getCleanPhone10(document.getElementById('v2AddStaffPhone')?.value.trim()),
      email: document.getElementById('v2AddStaffEmail')?.value.trim() || '',
      dateOfJoining: document.getElementById('v2AddStaffJoining')?.value || '',
      weeklyOff: document.getElementById('v2AddStaffWeeklyOff')?.value || '',
      designationId: document.getElementById('v2AddStaffDesig')?.value || 'cleaner',
      staffCode: document.getElementById('v2AddStaffCode')?.value.trim().toUpperCase() || undefined,
      active: document.getElementById('v2AddStaffStatus')?.value !== 'inactive',
      pin: document.getElementById('v2AddStaffPin')?.value.trim(),
      teamName: document.getElementById('v2AddStaffTeam')?.value.trim() || '',
      reportsToId: document.getElementById('v2AddStaffReportsTo')?.value || null,
      can_dcc: capBools.can_dcc,
      can_car_wash: capBools.can_car_wash,
      can_solar: capBools.can_solar,
      can_detailing: capBools.can_detailing
    };

    const btn = document.getElementById('v2StaffWizSubmit');
    try {
      await window.CWP_ADMIN_V2.api.withLoadingButton(btn, async () => {
        const res = await window.CWP_ADMIN_V2.api.request('saveStaffMember', { staffData });
        if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.success('Staff member created successfully.');
        if (window.CWP_ADMIN_V2.overlay) window.CWP_ADMIN_V2.overlay.close('v2ModalAddStaff');
        await loadData(true);
        if (res && (res.staffId || res.staffCode || res.id)) selectStaff(res.staffId || res.staffCode || res.id);
      });
    } catch (err) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.error(err.message || 'Failed to save staff member');
    }
  }

  // -------------------------------------------------------------------------
  // EDIT STAFF — 4-TAB DIRECT FORM WITH DIRTY STATE GUARD
  // -------------------------------------------------------------------------
  function openEditStaffModal(s) {
    state.editForm.staff = s;
    state.editForm.activeLocks = getStaffActiveWorkloadLocks(s);
    state.editForm.isDirty = false;

    document.getElementById('v2EditStaffCode').value = s.id;
    document.getElementById('v2EditStaffName').value = s.name || '';
    document.getElementById('v2EditStaffPhone').value = s.phone || '';
    document.getElementById('v2EditStaffEmail').value = s.email || '';
    document.getElementById('v2EditStaffJoining').value = s.dateOfJoining || '';
    document.getElementById('v2EditStaffWeeklyOff').value = s.weeklyOff || '';
    document.getElementById('v2EditStaffDesig').value = s.designationId || 'cleaner';
    document.getElementById('v2EditStaffStatus').value = (s.isActive !== false && s.active !== 'No') ? 'active' : 'inactive';
    const editTeamEl = document.getElementById('v2EditStaffTeam');
    if (editTeamEl) editTeamEl.value = s.teamName || '';
    const editRepSel = document.getElementById('v2EditStaffReportsTo');
    if (editRepSel) {
      editRepSel.innerHTML = getSupervisorOptionsHtml(s.dbId || s.id);
      editRepSel.value = s.reportsToId || '';
    }

    // Load 4-boolean capabilities from BRD model (no permissive fallback)
    const capArr = Array.isArray(s.serviceCapabilities) ? s.serviceCapabilities : (Array.isArray(s.service_capabilities) ? s.service_capabilities : []);
    const activeCaps = {
      can_dcc:       s.can_dcc       !== undefined ? Boolean(s.can_dcc)       : capArr.includes('daily_car_cleaning'),
      can_car_wash:  s.can_car_wash  !== undefined ? Boolean(s.can_car_wash)  : capArr.includes('car_washing'),
      can_solar:     s.can_solar     !== undefined ? Boolean(s.can_solar)     : capArr.includes('solar_cleaning'),
      can_detailing: s.can_detailing !== undefined ? Boolean(s.can_detailing) : capArr.includes('detailing')
    };
    renderStaffCapabilities('edit', null, activeCaps);
    applyDesignationRules('edit');

    switchEditStaffTab('basic');
    if (window.CWP_ADMIN_V2.overlay) {
      window.CWP_ADMIN_V2.overlay.open('v2ModalEditStaff', {
        onClose: () => {
          state.editForm.isDirty = false;
          state.editForm.activeLocks = null;
        }
      });
    }
  }

  function switchEditStaffTab(tabName) {
    state.editForm.currentTab = tabName;
    document.querySelectorAll('#v2ModalEditStaff .cwp-v2-edit-tab-btn').forEach(b => {
      b.classList.toggle('is-active', b.getAttribute('data-edit-staff-tab') === tabName);
    });
    document.querySelectorAll('#v2ModalEditStaff .cwp-v2-edit-tab-pane').forEach(p => {
      p.classList.toggle('is-active', p.getAttribute('data-edit-staff-pane') === tabName);
    });
  }

  async function submitEditStaff() {
    const code = document.getElementById('v2EditStaffCode').value;
    const name = document.getElementById('v2EditStaffName').value.trim();
    const phone = document.getElementById('v2EditStaffPhone').value.trim();
    if (!name || !isValidIndianPhone(phone)) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.error('Valid name and 10-digit Indian mobile required.');
      switchEditStaffTab('basic');
      return;
    }

    const capVal = validateStaffModalCapabilities('edit');
    if (!capVal.ok) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.error(capVal.error);
      switchEditStaffTab('work');
      return;
    }

    const capBools = getStaffModalCapBooleans('edit');
    const staffData = {
      staffCode: code,
      id: code,
      name,
      phone: getCleanPhone10(phone),
      email: document.getElementById('v2EditStaffEmail').value.trim(),
      dateOfJoining: document.getElementById('v2EditStaffJoining').value,
      weeklyOff: document.getElementById('v2EditStaffWeeklyOff').value,
      designationId: document.getElementById('v2EditStaffDesig').value,
      active: document.getElementById('v2EditStaffStatus').value === 'active',
      teamName: document.getElementById('v2EditStaffTeam')?.value.trim() || '',
      reportsToId: document.getElementById('v2EditStaffReportsTo')?.value || null,
      can_dcc: capBools.can_dcc,
      can_car_wash: capBools.can_car_wash,
      can_solar: capBools.can_solar,
      can_detailing: capBools.can_detailing
      // NOTE: PIN is intentionally omitted so existing credentials are NEVER accidentally reset
    };

    const btn = document.getElementById('v2EditStaffSubmit');
    try {
      await window.CWP_ADMIN_V2.api.withLoadingButton(btn, async () => {
        await window.CWP_ADMIN_V2.api.request('saveStaffMember', { staffData });
        state.editForm.isDirty = false;
        if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.success('Staff profile updated.');
        if (window.CWP_ADMIN_V2.overlay) window.CWP_ADMIN_V2.overlay.close('v2ModalEditStaff');
        await loadData(true);
        selectStaff(code);
      });
    } catch (err) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.error(err.message || 'Update failed');
    }
  }

  // -------------------------------------------------------------------------
  // DROPDOWN POPULATION & EVENT BINDINGS
  // -------------------------------------------------------------------------
  function populateFilterDropdowns() {
    const desigFilter = document.getElementById('v2StaffFilterDesignation');
    if (desigFilter) {
      desigFilter.innerHTML = '<option value="all">Designation: All</option>' + state.designations.map(d =>
        `<option value="${escapeHtml(d.id)}">${escapeHtml(d.name)}</option>`
      ).join('');
    }
    const routeFilter = document.getElementById('v2StaffFilterRoute');
    if (routeFilter) {
      routeFilter.innerHTML = '<option value="all">Zone / Route: All</option>' + state.routes.map(r =>
        `<option value="${escapeHtml(r.route_name || r.name)}">${escapeHtml(r.route_name || r.name)}</option>`
      ).join('');
    }
  }

  function populateFormDropdowns() {
    const desigList = (Array.isArray(state.designations) && state.designations.length > 0)
      ? state.designations
      : [
          { id: 'cleaner', name: 'Cleaner', hierarchyLevel: 1, isSupervisory: false },
          { id: 'supervisor', name: 'Supervisor', hierarchyLevel: 4, isSupervisory: true }
        ];
    const desigOpts = desigList.map(d => `<option value="${escapeHtml(d.id)}">${escapeHtml(d.name)}</option>`).join('');
    ['v2AddStaffDesig', 'v2EditStaffDesig'].forEach(id => {
      const el = document.getElementById(id);
      if (el && desigOpts) {
        const prev = el.value;
        el.innerHTML = desigOpts;
        el.value = prev && Array.from(el.options || []).some(o => o.value === prev) ? prev : 'cleaner';
      }
    });

    const addRepEl = document.getElementById('v2AddStaffReportsTo');
    if (addRepEl) addRepEl.innerHTML = getSupervisorOptionsHtml(null);
    const editRepEl = document.getElementById('v2EditStaffReportsTo');
    if (editRepEl) {
      const excl = state.editForm?.staff ? (state.editForm.staff.dbId || state.editForm.staff.id) : null;
      editRepEl.innerHTML = getSupervisorOptionsHtml(excl);
    }
  }

  function bindToolbarEvents() {
    document.getElementById('v2BtnAddStaff')?.addEventListener('click', openAddStaffModal);
    document.getElementById('v2StaffBtnRefresh')?.addEventListener('click', () => loadData(true));

    document.querySelectorAll('.cwp-v2-staff-kpi-card').forEach(card => {
      card.addEventListener('click', () => handleKpiClick(card.getAttribute('data-kpi')));
    });

    const searchInput = document.getElementById('v2StaffSearchInput');
    const clearBtn = document.getElementById('v2StaffSearchClear');
    let timer = null;
    if (searchInput) {
      searchInput.addEventListener('input', () => {
        const v = searchInput.value;
        if (clearBtn) clearBtn.classList.toggle('is-visible', v.length > 0);
        clearTimeout(timer);
        timer = setTimeout(() => {
          state.searchQuery = v;
          applyFiltersAndSearch();
        }, 250);
      });
    }
    clearBtn?.addEventListener('click', () => {
      if (searchInput) searchInput.value = '';
      clearBtn.classList.remove('is-visible');
      state.searchQuery = '';
      applyFiltersAndSearch();
    });

    document.getElementById('v2StaffFilterStatus')?.addEventListener('change', (e) => {
      state.filters.status = e.target.value;
      applyFiltersAndSearch();
    });
    document.getElementById('v2StaffFilterDesignation')?.addEventListener('change', (e) => {
      state.filters.designation = e.target.value;
      applyFiltersAndSearch();
    });
    document.getElementById('v2StaffFilterRoute')?.addEventListener('change', (e) => {
      state.filters.route = e.target.value;
      applyFiltersAndSearch();
    });

    document.getElementById('v2StaffResetFilters')?.addEventListener('click', () => {
      state.searchQuery = '';
      state.kpiFilter = null;
      state.filters = { status: 'all', designation: 'all', route: 'all' };
      if (searchInput) searchInput.value = '';
      if (clearBtn) clearBtn.classList.remove('is-visible');
      document.getElementById('v2StaffFilterStatus').value = 'all';
      document.getElementById('v2StaffFilterDesignation').value = 'all';
      document.getElementById('v2StaffFilterRoute').value = 'all';
      document.querySelectorAll('.cwp-v2-staff-kpi-card').forEach(c => c.classList.remove('is-active'));
      applyFiltersAndSearch();
    });
  }

  function bindTableEvents() {
    document.querySelectorAll('.cwp-v2-staff-table th.is-sortable').forEach(th => {
      th.addEventListener('click', () => handleSort(th.getAttribute('data-sort-col')));
    });

    const tbody = document.getElementById('v2StaffTableBody');
    if (tbody) {
      tbody.addEventListener('click', (e) => {
        const actionBtn = e.target.closest('[data-action]');
        if (actionBtn) {
          e.stopPropagation();
          const act = actionBtn.getAttribute('data-action');
          const id = actionBtn.getAttribute('data-id');
          const s = state.allStaff.find(x => String(x.id).toUpperCase() === String(id).toUpperCase());
          if (!s) return;
          if (act === 'view') selectStaff(id);
          else if (act === 'edit') openEditStaffModal(s);
          else if (act === 'resetPin') openResetPinModal(s);
          return;
        }
        const row = e.target.closest('tr[data-staff-id]');
        if (row) selectStaff(row.getAttribute('data-staff-id'));
      });
    }

    document.querySelectorAll('.cwp-v2-staff-detail-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => switchDetailTab(btn.getAttribute('data-staff-detail-tab')));
    });

    document.getElementById('v2StaffDetailBackdrop')?.addEventListener('click', closeDetailPanel);
    document.addEventListener('click', () => {
      const ofMenu = document.getElementById('v2StaffOverflowMenu');
      if (ofMenu) ofMenu.style.display = 'none';
    });

    document.getElementById('v2StaffPagePrev')?.addEventListener('click', () => {
      if (state.pagination.currentPage > 1) {
        state.pagination.currentPage--;
        renderTable();
        renderPagination();
      }
    });
    document.getElementById('v2StaffPageNext')?.addEventListener('click', () => {
      const maxPage = Math.ceil(state.pagination.totalRecords / state.pagination.pageSize);
      if (state.pagination.currentPage < maxPage) {
        state.pagination.currentPage++;
        renderTable();
        renderPagination();
      }
    });
    document.getElementById('v2StaffPageSize')?.addEventListener('change', (e) => {
      state.pagination.pageSize = parseInt(e.target.value, 10);
      state.pagination.currentPage = 1;
      renderTable();
      renderPagination();
    });
    document.getElementById('v2StaffPageNumbers')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-page]');
      if (btn) {
        state.pagination.currentPage = parseInt(btn.getAttribute('data-page'), 10);
        renderTable();
        renderPagination();
      }
    });
  }

  function bindWizardEvents() {
    document.querySelectorAll('#v2ModalAddStaff .cwp-v2-wizard-step').forEach(s => {
      s.addEventListener('click', () => goToAddStaffStep(parseInt(s.getAttribute('data-step'), 10)));
    });
    document.getElementById('v2StaffWizPrev')?.addEventListener('click', () => goToAddStaffStep(state.addWizard.currentStep - 1));
    document.getElementById('v2StaffWizNext')?.addEventListener('click', () => goToAddStaffStep(state.addWizard.currentStep + 1));
    document.getElementById('v2StaffWizSubmit')?.addEventListener('click', submitAddStaff);
    document.getElementById('v2AddStaffDesig')?.addEventListener('change', () => {
      applyDesignationRules('add');
    });
    document.getElementById('v2AddStaffWorkType')?.addEventListener('change', (e) => {
      handleWorkTypeChange('add', e.target.value);
    });
  }

  function bindEditEvents() {
    document.querySelectorAll('#v2ModalEditStaff .cwp-v2-edit-tab-btn').forEach(btn => {
      btn.addEventListener('click', () => switchEditStaffTab(btn.getAttribute('data-edit-staff-tab')));
    });
    const editForm = document.getElementById('v2EditStaffForm');
    if (editForm) {
      editForm.addEventListener('input', () => { state.editForm.isDirty = true; });
      editForm.addEventListener('change', () => { state.editForm.isDirty = true; });
    }
    document.getElementById('v2EditStaffDesig')?.addEventListener('change', () => {
      applyDesignationRules('edit');
      state.editForm.isDirty = true;
    });
    document.getElementById('v2EditStaffWorkType')?.addEventListener('change', (e) => {
      handleWorkTypeChange('edit', e.target.value);
    });
    document.getElementById('v2EditStaffCancel')?.addEventListener('click', () => {
      if (state.editForm.isDirty && !confirm('You have unsaved changes. Discard changes and close?')) return;
      state.editForm.isDirty = false;
      if (window.CWP_ADMIN_V2.overlay) window.CWP_ADMIN_V2.overlay.close('v2ModalEditStaff');
    });
    document.getElementById('v2EditStaffSubmit')?.addEventListener('click', submitEditStaff);
  }

  function bindActionModalEvents() {
    document.getElementById('v2BtnSubmitStaffAssignJob')?.addEventListener('click', submitStaffAssignJob);
    document.getElementById('v2BtnSubmitStaffChangeRoute')?.addEventListener('click', submitChangeRoute);
    document.getElementById('v2BtnSubmitStaffResetPin')?.addEventListener('click', submitResetPin);
  }

  window.CWP_ADMIN_V2.staff = {
    init,
    loadData,
    selectStaff,
    closeDetailPanel,
    switchDetailTab,
    openAddStaffModal,
    openEditStaffModal,
    renderStaffCapabilities,
    getStaffModalSelectedCaps,
    validateStaffModalCapabilities,
    getState: () => state
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})(window);

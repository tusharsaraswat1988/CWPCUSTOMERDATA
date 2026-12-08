/**
 * =========================================================================
 * CWP ADMIN V2 — EXECUTIVE OPERATIONS DASHBOARD CONTROLLER
 * =========================================================================
 * Strictly scoped to window.CWP_ADMIN_V2.dashboard.
 * Real-data-driven command center: Asia/Kolkata timezone, zero mock data,
 * zero visible DB IDs, partial-failure resilience, Material Symbols only.
 */

(function (window) {
  'use strict';

  window.CWP_ADMIN_V2 = window.CWP_ADMIN_V2 || {};

  const IST_TZ = 'Asia/Kolkata';

  const state = {
    initialized: false,
    isActiveTab: false,
    isLoading: false,
    hasLoadedOnce: false,
    lastUpdatedAt: null,
    staffFilter: 'all',
    activityFilter: 'all',
    sseRefreshTimer: null,
    sources: {
      customers: { ok: false, data: null, error: null },
      leads: { ok: false, data: null, error: null },
      staff: { ok: false, data: null, error: null },
      cleanReports: { ok: false, data: null, error: null },
      specialJobs: { ok: false, data: null, error: null },
      assignments: { ok: false, data: null, error: null },
      tracking: { ok: false, data: null, error: null },
      unassignedDcc: { ok: false, data: null, error: null },
      dashboardSummary: { ok: false, data: null, error: null },
      consumablesWatchlist: { ok: false, data: null, error: null }
    }
  };

  function escapeHtml(val) {
    if (window.CWP_ADMIN_V2.ui && typeof window.CWP_ADMIN_V2.ui.escapeHtml === 'function') {
      return window.CWP_ADMIN_V2.ui.escapeHtml(val);
    }
    return String(val === null || val === undefined ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getTodayIst() {
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: IST_TZ,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(new Date());
    } catch (e) {
      return new Date().toISOString().slice(0, 10);
    }
  }

  function getIstHour() {
    try {
      const hr = new Intl.DateTimeFormat('en-US', {
        timeZone: IST_TZ,
        hour: 'numeric',
        hour12: false
      }).format(new Date());
      const parsed = parseInt(hr, 10);
      return Number.isFinite(parsed) ? parsed : 12;
    } catch (e) {
      return 12;
    }
  }

  function toIstDateKey(dateInput) {
    if (!dateInput) return '';
    const str = String(dateInput).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
    const d = new Date(str);
    if (isNaN(d.getTime())) return '';
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: IST_TZ,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(d);
    } catch (e) {
      return d.toISOString().slice(0, 10);
    }
  }

  function formatHeaderDateIst() {
    try {
      return new Date().toLocaleDateString('en-IN', {
        timeZone: IST_TZ,
        weekday: 'long',
        day: '2-digit',
        month: 'short',
        year: 'numeric'
      });
    } catch (e) {
      return getTodayIst();
    }
  }

  function formatTimeIst(dateVal) {
    if (!dateVal) return '—';
    const d = dateVal instanceof Date ? dateVal : new Date(dateVal);
    if (isNaN(d.getTime())) return '—';
    try {
      return d.toLocaleTimeString('en-IN', {
        timeZone: IST_TZ,
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
      });
    } catch (e) {
      return '—';
    }
  }

  function formatInr(amount) {
    const num = Number(amount);
    if (!Number.isFinite(num)) return '—';
    try {
      return new Intl.NumberFormat('en-IN', {
        style: 'currency',
        currency: 'INR',
        maximumFractionDigits: 0
      }).format(num);
    } catch (e) {
      return `Rs ${Math.round(num)}`;
    }
  }

  function isActiveFlag(val) {
    return val !== false && val !== 'No' && val !== 'no' && val !== 'Inactive' && val !== 'inactive' && val !== 0;
  }

  function isStaffLocked(s) {
    if (!s) return false;
    if (s.isLocked === true || s.is_locked === true) return true;
    if (s.lockedUntil || s.locked_until) {
      const t = new Date(s.lockedUntil || s.locked_until).getTime();
      if (!isNaN(t) && t > Date.now()) return true;
    }
    return false;
  }

  function normalizeJobStatus(j) {
    return String((j && (j.status || j.jobStatus)) || 'pending').toLowerCase().trim();
  }

  function hasStaffAssignedToJob(j) {
    return Boolean(
      (j && j.staffId) ||
      (j && j.staff_id) ||
      (j && j.staff_db_id) ||
      (j && j.assigned_staff_id) ||
      (j && j.staffName && String(j.staffName).trim() && String(j.staffName).toLowerCase() !== 'unassigned') ||
      (j && j.staff_name && String(j.staff_name).trim() && String(j.staff_name).toLowerCase() !== 'unassigned')
    );
  }

  /**
   * Unified status classifier aligned with serviceJobsRepo JOB_STATUSES:
   * scheduled -> assigned -> enrolled -> in_progress -> completed -> verified | cancelled | failed
   */
  function classifyJobBucket(j) {
    const st = normalizeJobStatus(j);
    if (st === 'completed' || st === 'verified') return 'completed';
    if (st === 'cancelled' || st === 'failed') return 'failed';
    if (!hasStaffAssignedToJob(j) || st === 'scheduled' || st === 'pending' || st === 'unassigned') {
      return 'unassigned';
    }
    return 'active';
  }

  function isJobInProgressOrEnrolled(j) {
    const st = normalizeJobStatus(j);
    return st === 'in_progress' || st === 'enrolled';
  }

  function normalizeCategory(j) {
    const raw = String((j && (j.service_category || j.serviceCategory || j.category || j.serviceType)) || '').toLowerCase();
    if (raw.includes('solar')) return 'solar_cleaning';
    if (raw.includes('detail') || raw.includes('interior') || raw.includes('exterior')) return 'detailing';
    return 'car_washing';
  }

  function formatCategoryLabel(cat) {
    if (cat === 'solar_cleaning' || cat === 'solar') return 'Solar Panel Cleaning';
    if (cat === 'detailing') return 'Detailing';
    return 'Car Washing';
  }

  function isDccExceptionRecord(r) {
    if (!r) return false;
    const st = String(r.status || '').toLowerCase().trim();
    return Boolean(
      r.car_not_present === true ||
      st === 'car_not_available' ||
      st === 'car_not_present' ||
      st === 'customer_absent' ||
      st === 'vehicle_not_available' ||
      st === 'skipped' ||
      st === 'unable_to_complete' ||
      st === 'missed'
    );
  }

  function hasPhotoProof(r) {
    return Boolean(r && r.photo_url && String(r.photo_url).trim());
  }

  /**
   * Single source of truth for Daily Car Cleaning metrics across Neon repo
   * (dccDailyJobsRepo) and legacy/local fallback payloads.
   */
  function extractDccMetrics() {
    const cleanRes = state.sources.cleanReports.ok ? state.sources.cleanReports.data : null;
    if (!cleanRes) return null;

    const rawRecords = Array.isArray(cleanRes.records) ? cleanRes.records : [];
    const explicitPending = Array.isArray(cleanRes.pendingRecords) ? cleanRes.pendingRecords : [];
    const loggedRecords = rawRecords.filter(r => String(r.status || '').toLowerCase() !== 'auto_generated');
    const splitPending = rawRecords.filter(r => String(r.status || '').toLowerCase() === 'auto_generated');

    const pendingSeen = new Set();
    const pendingRecords = [];
    [...splitPending, ...explicitPending].forEach((r, idx) => {
      const key = String(r.id || r.vehicle_id || idx);
      if (!pendingSeen.has(key)) {
        pendingSeen.add(key);
        pendingRecords.push(r);
      }
    });

    const sum = cleanRes.summary || {};
    const exceptionsList = loggedRecords.filter(isDccExceptionRecord);
    const completedRecords = loggedRecords.filter(r => String(r.status || 'completed').toLowerCase() === 'completed');

    const cleanedCount = typeof sum.totalCleaned === 'number'
      ? sum.totalCleaned
      : (typeof sum.completedCount === 'number' ? sum.completedCount : completedRecords.length);

    const pendingCount = typeof sum.totalPending === 'number'
      ? sum.totalPending
      : (typeof sum.pendingCount === 'number' ? sum.pendingCount : pendingRecords.length);

    const exceptionsCount = typeof sum.carNotAvailableCount === 'number' || typeof sum.carNotPresentCount === 'number'
      ? Number(sum.carNotAvailableCount ?? sum.carNotPresentCount ?? 0) + Number(sum.missedCount || 0)
      : exceptionsList.length;

    const scheduledCount = typeof sum.totalScheduled === 'number'
      ? sum.totalScheduled
      : (typeof sum.totalJobs === 'number' ? sum.totalJobs : (cleanedCount + pendingCount + exceptionsCount));

    const completedWithPhotoFromRecords = completedRecords.filter(hasPhotoProof).length;
    const withPhotoCount = typeof sum.completedWithPhotoCount === 'number'
      ? sum.completedWithPhotoCount
      : (typeof sum.withPhotoCount === 'number' ? sum.withPhotoCount : completedWithPhotoFromRecords);

    const withoutPhotoCount = typeof sum.withoutPhotoCount === 'number'
      ? sum.withoutPhotoCount
      : Math.max(0, cleanedCount - withPhotoCount);

    const photoRate = typeof sum.photoRate === 'number'
      ? sum.photoRate
      : (cleanedCount > 0 ? Math.min(100, Math.round((withPhotoCount / cleanedCount) * 100)) : 0);

    return {
      loggedRecords,
      pendingRecords,
      exceptionsList,
      cleanedCount,
      pendingCount,
      scheduledCount,
      exceptionsCount,
      withPhotoCount,
      withoutPhotoCount,
      photoRate
    };
  }

  function navigateToModule(tabName, options = {}) {
    if (window.CWP_ADMIN_V2.shell && typeof window.CWP_ADMIN_V2.shell.navigateTo === 'function') {
      window.CWP_ADMIN_V2.shell.navigateTo(tabName);
    }
    if (typeof options.afterNavigate === 'function') {
      setTimeout(options.afterNavigate, 60);
    }
  }

  async function loadData(opts = {}) {
    if (state.isLoading) return;
    const api = window.CWP_ADMIN_V2.api;
    const auth = window.CWP_ADMIN_V2.auth;
    if (!api || !auth || !auth.getToken()) return;

    state.isLoading = true;
    const refreshBtn = document.getElementById('v2DashRefreshBtn');
    const todayIst = getTodayIst();

    const runFetch = async () => {
      if (!state.hasLoadedOnce) {
        renderLoadingState();
      }
      updateLivePill('syncing');

      const specs = [
        { key: 'customers', action: 'getAllCustomers', payload: {} },
        { key: 'leads', action: 'getLeads', payload: {} },
        { key: 'staff', action: 'getStaffList', payload: {} },
        { key: 'cleanReports', action: 'getDailyCleanReports', payload: { startDate: todayIst, endDate: todayIst } },
        { key: 'specialJobs', action: 'getSpecialJobs', payload: {} },
        { key: 'assignments', action: 'getDailyCleanAssignments', payload: {} },
        { key: 'tracking', action: 'getStaffTrackingSummary', payload: {} },
        { key: 'unassignedDcc', action: 'getUnassignedDccVehicles', payload: {} },
        { key: 'dashboardSummary', action: 'getDashboardSummary', payload: { date: todayIst } },
        { key: 'consumablesWatchlist', action: 'getConsumablesWatchlist', payload: { daysWindow: 7, limit: 30 } }
      ];

      const settled = await Promise.allSettled(
        specs.map(s => api.request(s.action, s.payload))
      );

      settled.forEach((res, idx) => {
        const key = specs[idx].key;
        if (res.status === 'fulfilled') {
          state.sources[key] = { ok: true, data: res.value, error: null };
        } else {
          state.sources[key] = {
            ok: false,
            data: null,
            error: (res.reason && res.reason.message) || 'Request failed'
          };
        }
      });

      state.hasLoadedOnce = true;
      state.lastUpdatedAt = new Date();
      renderAll();

      if (opts.manual && window.CWP_ADMIN_V2.toast) {
        const coreKeys = ['customers', 'leads', 'staff', 'cleanReports', 'specialJobs', 'assignments', 'tracking', 'unassignedDcc'];
        const failedCount = coreKeys.filter(k => !state.sources[k].ok).length;
        if (failedCount === 0) {
          window.CWP_ADMIN_V2.toast.show('Dashboard refreshed with live operational data.', 'success', 2200);
        } else {
          window.CWP_ADMIN_V2.toast.show(`Dashboard refreshed with ${failedCount} partial source error(s).`, 'warning', 3200);
        }
      }
    };

    try {
      if (refreshBtn && typeof api.withLoadingButton === 'function') {
        await api.withLoadingButton(refreshBtn, runFetch);
      } else {
        await runFetch();
      }
    } finally {
      state.isLoading = false;
      syncLivePillFromNotifications();
    }
  }

  function applyLiveSnapshots(snapshots) {
    if (!snapshots || typeof snapshots !== 'object') return;
    let updated = false;
    if (Array.isArray(snapshots.customers)) {
      state.sources.customers = { ok: true, data: snapshots.customers, error: null };
      updated = true;
    }
    if (Array.isArray(snapshots.leads)) {
      state.sources.leads = { ok: true, data: snapshots.leads, error: null };
      updated = true;
    }
    if (Array.isArray(snapshots.staff)) {
      state.sources.staff = { ok: true, data: snapshots.staff, error: null };
      updated = true;
    }
    if (snapshots.cleanReports) {
      state.sources.cleanReports = { ok: true, data: snapshots.cleanReports, error: null };
      updated = true;
    }
    if (Array.isArray(snapshots.specialJobs)) {
      state.sources.specialJobs = { ok: true, data: snapshots.specialJobs, error: null };
      updated = true;
    }
    if (snapshots.assignments) {
      state.sources.assignments = { ok: true, data: snapshots.assignments, error: null };
      updated = true;
    }
    if (snapshots.tracking) {
      state.sources.tracking = { ok: true, data: snapshots.tracking, error: null };
      updated = true;
    }
    if (Array.isArray(snapshots.unassignedVehicles)) {
      state.sources.unassignedDcc = { ok: true, data: { unassigned: snapshots.unassignedVehicles }, error: null };
      updated = true;
    }

    if (updated && state.hasLoadedOnce) {
      state.lastUpdatedAt = new Date();
      renderAll();
      // Refresh lightweight executive commercial summary in background
      if (state.sseRefreshTimer) clearTimeout(state.sseRefreshTimer);
      state.sseRefreshTimer = setTimeout(async () => {
        const api = window.CWP_ADMIN_V2.api;
        const auth = window.CWP_ADMIN_V2.auth;
        if (!api || !auth || !auth.getToken() || !state.isActiveTab) return;
        try {
          const sum = await api.request('getDashboardSummary', { date: getTodayIst() });
          state.sources.dashboardSummary = { ok: true, data: sum, error: null };
          renderExecutiveStrip();
          renderExceptions();
        } catch (e) {}
      }, 400);
    }
  }

  function updateLivePill(mode) {
    const pill = document.getElementById('v2DashLivePill');
    const text = document.getElementById('v2DashLiveText');
    if (!pill || !text) return;
    pill.classList.remove('is-syncing', 'is-offline');
    if (mode === 'syncing') {
      pill.classList.add('is-syncing');
      text.textContent = 'Syncing';
    } else if (mode === 'offline') {
      pill.classList.add('is-offline');
      text.textContent = 'Manual';
    } else {
      text.textContent = 'Live';
    }
  }

  function syncLivePillFromNotifications() {
    const notif = window.CWP_ADMIN_V2.notifications;
    if (notif && typeof notif.getState === 'function') {
      const st = notif.getState();
      if (st && st.sseStatus === 'live') {
        updateLivePill('live');
        return;
      }
      if (st && st.sseStatus === 'reconnecting') {
        updateLivePill('syncing');
        return;
      }
    }
    updateLivePill(state.hasLoadedOnce ? 'live' : 'offline');
  }

  function renderLoadingState() {
    const kpiGrid = document.getElementById('v2DashKpiGrid');
    if (kpiGrid) {
      kpiGrid.innerHTML = Array.from({ length: 6 }).map(() => `
        <div class="cwp-v2-dash-kpi-card" aria-busy="true">
          <div class="cwp-v2-dash-kpi-top"><span class="cwp-v2-dash-kpi-label">Loading...</span></div>
          <div class="cwp-v2-dash-kpi-value">—</div>
          <div class="cwp-v2-dash-kpi-sub">Fetching live data</div>
        </div>
      `).join('');
    }
  }

  function getCustomersArray() {
    const s = state.sources.customers;
    if (!s.ok) return null;
    if (Array.isArray(s.data)) return s.data;
    if (s.data && Array.isArray(s.data.customers)) return s.data.customers;
    return [];
  }

  function getLeadsArray() {
    const s = state.sources.leads;
    if (!s.ok) return null;
    if (Array.isArray(s.data)) return s.data;
    if (s.data && Array.isArray(s.data.leads)) return s.data.leads;
    return [];
  }

  function getStaffArray() {
    const s = state.sources.staff;
    if (!s.ok) return null;
    if (Array.isArray(s.data)) return s.data;
    if (s.data && Array.isArray(s.data.staff)) return s.data.staff;
    return [];
  }

  function getJobsArray() {
    const s = state.sources.specialJobs;
    if (!s.ok) return null;
    if (Array.isArray(s.data)) return s.data;
    if (s.data && Array.isArray(s.data.jobs)) return s.data.jobs;
    return [];
  }

  function getAssignmentsArray() {
    const s = state.sources.assignments;
    if (!s.ok) return null;
    if (s.data && Array.isArray(s.data.assignments)) return s.data.assignments;
    if (s.data && Array.isArray(s.data.data)) return s.data.data;
    return [];
  }

  function getUnassignedVehiclesArray() {
    const s = state.sources.unassignedDcc;
    if (!s.ok) return null;
    if (s.data && Array.isArray(s.data.unassigned)) return s.data.unassigned;
    if (s.data && Array.isArray(s.data.vehicles)) return s.data.vehicles;
    if (Array.isArray(s.data)) return s.data;
    return [];
  }

  function getBusinessSummary() {
    const s = state.sources.dashboardSummary;
    if (!s.ok || !s.data || !s.data.business) return null;
    return s.data.business;
  }

  function renderHeader() {
    const dateEl = document.getElementById('v2DashOpDate');
    const updatedEl = document.getElementById('v2DashLastUpdated');
    const bannerEl = document.getElementById('v2DashPartialBanner');
    const bannerTextEl = document.getElementById('v2DashPartialText');

    if (dateEl) {
      dateEl.innerHTML = `<span class="material-symbols-outlined" aria-hidden="true" style="font-size:15px;">calendar_today</span><span>${escapeHtml(formatHeaderDateIst())} (IST)</span>`;
    }
    if (updatedEl) {
      updatedEl.textContent = state.lastUpdatedAt
        ? `Last updated: ${formatTimeIst(state.lastUpdatedAt)} IST`
        : 'Not synced yet';
    }

    const coreKeys = ['customers', 'leads', 'staff', 'cleanReports', 'specialJobs', 'assignments', 'tracking', 'unassignedDcc'];
    const failedSources = coreKeys.filter(k => state.hasLoadedOnce && !state.sources[k].ok);

    if (bannerEl && bannerTextEl) {
      if (failedSources.length > 0) {
        bannerTextEl.textContent = `Some operational sources failed to load (${failedSources.join(', ')}). Affected metrics show "—" rather than zero.`;
        bannerEl.hidden = false;
      } else {
        bannerEl.hidden = true;
      }
    }
    syncLivePillFromNotifications();
  }

  function renderKpis() {
    const container = document.getElementById('v2DashKpiGrid');
    if (!container) return;

    const todayIst = getTodayIst();
    const customers = getCustomersArray();
    const leads = getLeadsArray();
    const staff = getStaffArray();
    const dcc = extractDccMetrics();
    const jobs = getJobsArray();
    const trackingRes = state.sources.tracking.ok ? state.sources.tracking.data : null;

    // 1. Active Customers
    const activeCusts = customers ? customers.filter(c => isActiveFlag(c.active) && isActiveFlag(c.is_active)).length : null;
    const custSub = customers ? `Total directory: ${customers.length}` : 'Failed to load';

    // 2. Daily Cleaning Today (uses unified DCC metrics — always consistent with breakdown)
    let cleanVal = '—';
    let cleanSub = 'Failed to load';
    if (dcc !== null) {
      cleanVal = dcc.scheduledCount > 0 ? `${dcc.cleanedCount}/${dcc.scheduledCount}` : String(dcc.cleanedCount);
      cleanSub = dcc.pendingCount > 0
        ? `${dcc.pendingCount} pending • ${dcc.photoRate}% photo`
        : `Photo verified: ${dcc.photoRate}%`;
    }

    // 3. Open Service Jobs (includes scheduled, pending, unassigned, assigned, enrolled, in_progress)
    let openJobsCount = null;
    let unassignedJobsCount = 0;
    let assignedOnlyJobsCount = 0;
    let activeProgressJobsCount = 0;
    if (jobs !== null) {
      const openJobs = jobs.filter(j => {
        const bucket = classifyJobBucket(j);
        return bucket === 'unassigned' || bucket === 'active';
      });
      openJobsCount = openJobs.length;
      unassignedJobsCount = openJobs.filter(j => classifyJobBucket(j) === 'unassigned').length;
      activeProgressJobsCount = openJobs.filter(j => classifyJobBucket(j) === 'active' && isJobInProgressOrEnrolled(j)).length;
      assignedOnlyJobsCount = Math.max(0, openJobsCount - unassignedJobsCount - activeProgressJobsCount);
    }
    const openJobsSub = jobs !== null
      ? `Unassigned: ${unassignedJobsCount} • Assigned: ${assignedOnlyJobsCount} • Active: ${activeProgressJobsCount}`
      : 'Failed to load';

    // 4. Special Jobs Completed Today (completed + verified)
    let completedTodayCount = null;
    let completedTotalCount = 0;
    if (jobs !== null) {
      const completedAll = jobs.filter(j => classifyJobBucket(j) === 'completed');
      completedTotalCount = completedAll.length;
      completedTodayCount = completedAll.filter(j => {
        const dKey = toIstDateKey(j.completed_at || j.completedAt || j.scheduled_date || j.scheduledDate);
        return dKey === todayIst;
      }).length;
    }
    const completedSub = jobs !== null
      ? `All recorded done: ${completedTotalCount}`
      : 'Failed to load';

    // 5. Active Staff Accounts
    const activeStaffCount = staff ? staff.filter(s => isActiveFlag(s.active) && isActiveFlag(s.isActive)).length : null;
    const trackedCount = trackingRes && trackingRes.kpis && typeof trackingRes.kpis.activeStaffCount === 'number'
      ? trackingRes.kpis.activeStaffCount
      : null;
    const staffSub = staff !== null
      ? (trackedCount !== null ? `GPS tracked today: ${trackedCount} • Total: ${staff.length}` : `Total staff roster: ${staff.length}`)
      : 'Failed to load';

    // 6. Open Leads
    let openLeadsCount = null;
    if (leads !== null) {
      openLeadsCount = leads.filter(l => {
        const st = String(l.stage || l.status || 'new').toLowerCase().trim();
        return st !== 'converted' && st !== 'lost' && st !== 'closed';
      }).length;
    }
    const leadsSub = leads !== null ? `Total inquiries: ${leads.length}` : 'Failed to load';

    const cards = [
      {
        id: 'v2DashKpiCustomers',
        label: 'Active Customers',
        value: activeCusts !== null ? String(activeCusts) : '—',
        sub: custSub,
        icon: 'folder_shared',
        tab: 'records',
        error: activeCusts === null
      },
      {
        id: 'v2DashKpiDailyClean',
        label: 'Daily Cleaning Today',
        value: cleanVal,
        sub: cleanSub,
        icon: 'directions_car',
        tab: 'cleanReports',
        error: dcc === null
      },
      {
        id: 'v2DashKpiPendingJobs',
        label: 'Open Service Jobs',
        value: openJobsCount !== null ? String(openJobsCount) : '—',
        sub: openJobsSub,
        icon: 'pending_actions',
        tab: 'specialJobs',
        warning: unassignedJobsCount > 0,
        error: openJobsCount === null
      },
      {
        id: 'v2DashKpiCompletedJobs',
        label: 'Special Jobs Today',
        value: completedTodayCount !== null ? String(completedTodayCount) : '—',
        sub: completedSub,
        icon: 'task_alt',
        tab: 'specialJobs',
        error: completedTodayCount === null
      },
      {
        id: 'v2DashKpiStaff',
        label: 'Active Staff Accounts',
        value: activeStaffCount !== null ? String(activeStaffCount) : '—',
        sub: staffSub,
        icon: 'badge',
        tab: 'staff',
        warning: activeStaffCount !== null && trackedCount !== null && trackedCount < activeStaffCount,
        error: activeStaffCount === null
      },
      {
        id: 'v2DashKpiLeads',
        label: 'Open Leads',
        value: openLeadsCount !== null ? String(openLeadsCount) : '—',
        sub: leadsSub,
        icon: 'contact_mail',
        tab: 'leads',
        error: openLeadsCount === null
      }
    ];

    container.innerHTML = cards.map(c => `
      <button
        type="button"
        id="${c.id}"
        class="cwp-v2-dash-kpi-card${c.warning ? ' is-warning' : ''}${c.error ? ' is-error' : ''}"
        data-nav-tab="${c.tab}"
        title="Open ${escapeHtml(c.label)}"
      >
        <div class="cwp-v2-dash-kpi-top">
          <span class="cwp-v2-dash-kpi-label">${escapeHtml(c.label)}</span>
          <span class="material-symbols-outlined cwp-v2-dash-kpi-icon" aria-hidden="true">${c.icon}</span>
        </div>
        <div class="cwp-v2-dash-kpi-value">${escapeHtml(c.value)}</div>
        <div class="cwp-v2-dash-kpi-sub">${escapeHtml(c.sub)}</div>
      </button>
    `).join('');

    container.querySelectorAll('.cwp-v2-dash-kpi-card[data-nav-tab]').forEach(btn => {
      btn.addEventListener('click', () => {
        navigateToModule(btn.getAttribute('data-nav-tab'));
      });
    });
  }

  function renderExecutiveStrip() {
    const container = document.getElementById('v2DashExecStrip');
    if (!container) return;

    const biz = getBusinessSummary();
    const dcc = extractDccMetrics();

    const portfolioVal = biz ? formatInr(biz.activePortfolioValue) : '—';
    const portfolioSub = biz
      ? `${biz.activeSubscriptionsCount} active booking(s) • Today: ${formatInr(biz.todayBookingsRevenue)}`
      : 'Commercial summary unavailable';

    const unpaidVal = biz ? formatInr(biz.unpaidBookingsAmount) : '—';
    const unpaidCount = biz ? biz.unpaidBookingsCount : 0;
    const unpaidSub = biz
      ? `${unpaidCount} unpaid / partial active booking(s)`
      : 'Collection status unavailable';

    const wl = state.sources.consumablesWatchlist && state.sources.consumablesWatchlist.ok ? state.sources.consumablesWatchlist.data : null;
    const wlSum = wl && wl.summary ? wl.summary : null;
    const exp7d = biz ? biz.expiringRenewals7d : 0;
    const overdue = biz ? biz.expiredStillActive : 0;
    const repeatCna = biz ? biz.repeatCarNotAvailableCount : 0;
    const expWithCredits = wlSum ? Number(wlSum.expiringWithCredits || 0) : 0;
    const unschedPacks = wlSum ? Number(wlSum.unscheduledPacks || 0) : 0;
    const retentionVal = biz ? `${exp7d} due (7d)` : '—';
    const retentionSub = biz
      ? `${overdue} expired • ${expWithCredits} exp w/ credits • ${unschedPacks} packs ready • ${repeatCna} repeat CNA`
      : 'Retention metrics unavailable';

    const shiftPct = dcc && dcc.scheduledCount > 0
      ? Math.round((dcc.cleanedCount / dcc.scheduledCount) * 100)
      : (dcc && dcc.cleanedCount > 0 ? 100 : 0);
    const slaVal = dcc ? `${shiftPct}% shift` : '—';
    const slaSub = dcc
      ? `${dcc.cleanedCount}/${dcc.scheduledCount} cleaned • ${dcc.photoRate}% photo proof`
      : 'Shift SLA unavailable';

    const items = [
      {
        label: 'Active Booking Value',
        value: portfolioVal,
        sub: portfolioSub,
        icon: 'payments',
        tone: ''
      },
      {
        label: 'Pending Collections',
        value: unpaidVal,
        sub: unpaidSub,
        icon: 'account_balance_wallet',
        tone: unpaidCount > 0 ? 'is-warning' : ''
      },
      {
        label: 'Renewals & Churn Risk',
        value: retentionVal,
        sub: retentionSub,
        icon: 'autorenew',
        tone: (overdue > 0 || repeatCna > 0) ? 'is-danger' : (exp7d > 0 ? 'is-warning' : '')
      },
      {
        label: 'DCC Shift & Photo SLA',
        value: slaVal,
        sub: slaSub,
        icon: 'verified',
        tone: (dcc && dcc.scheduledCount > 0 && shiftPct < 40 && getIstHour() >= 9) ? 'is-warning' : ''
      }
    ];

    container.innerHTML = items.map(item => `
      <div class="cwp-v2-dash-exec-card${item.tone ? ` ${item.tone}` : ''}">
        <div class="cwp-v2-dash-exec-body">
          <div class="cwp-v2-dash-exec-label">${escapeHtml(item.label)}</div>
          <div class="cwp-v2-dash-exec-val">${escapeHtml(item.value)}</div>
          <div class="cwp-v2-dash-exec-sub">${escapeHtml(item.sub)}</div>
        </div>
        <span class="cwp-v2-dash-exec-icon" aria-hidden="true">
          <span class="material-symbols-outlined">${item.icon}</span>
        </span>
      </div>
    `).join('');
  }

  function renderOperationalOverview() {
    const container = document.getElementById('v2DashOpsOverview');
    if (!container) return;

    const todayIst = getTodayIst();
    const dcc = extractDccMetrics();
    const assignRes = state.sources.assignments.ok ? state.sources.assignments.data : null;
    const dccAssignList = getAssignmentsArray();
    const jobs = getJobsArray();

    // 1. Daily Car Cleaning
    const dccAssigned = dccAssignList ? dccAssignList.filter(a => a.isAssigned).length : null;
    const dccUnassigned = dccAssignList ? dccAssignList.filter(a => !a.isAssigned).length : null;
    const dccCleanedToday = dcc ? dcc.cleanedCount : null;
    const dccPendingToday = dcc ? dcc.pendingCount : null;
    const dccExcToday = dcc ? dcc.exceptionsCount : null;

    // 2. Car Washing & Detailing (Today IST + All Open Backlog)
    const washJobs = jobs ? jobs.filter(j => normalizeCategory(j) !== 'solar_cleaning') : null;
    const washToday = washJobs ? washJobs.filter(j => toIstDateKey(j.scheduled_date || j.scheduledDate) === todayIst) : null;
    const washBacklogUnassigned = washJobs ? washJobs.filter(j => classifyJobBucket(j) === 'unassigned').length : null;
    const washBacklogActive = washJobs ? washJobs.filter(j => classifyJobBucket(j) === 'active').length : null;
    const washCompletedToday = washToday ? washToday.filter(j => classifyJobBucket(j) === 'completed').length : null;
    const washFailedTotal = washJobs ? washJobs.filter(j => normalizeJobStatus(j) === 'failed').length : null;

    // 3. Solar Panel Cleaning (Today IST + All Open Backlog)
    const solarJobs = jobs ? jobs.filter(j => normalizeCategory(j) === 'solar_cleaning') : null;
    const solarToday = solarJobs ? solarJobs.filter(j => toIstDateKey(j.scheduled_date || j.scheduledDate) === todayIst) : null;
    const solarBacklogUnassigned = solarJobs ? solarJobs.filter(j => classifyJobBucket(j) === 'unassigned').length : null;
    const solarBacklogActive = solarJobs ? solarJobs.filter(j => classifyJobBucket(j) === 'active').length : null;
    const solarCompletedToday = solarToday ? solarToday.filter(j => classifyJobBucket(j) === 'completed').length : null;
    const solarFailedTotal = solarJobs ? solarJobs.filter(j => normalizeJobStatus(j) === 'failed').length : null;

    const fmt = v => (v === null || v === undefined ? '—' : String(v));

    container.innerHTML = `
      <div class="cwp-v2-dash-ops-card">
        <div class="cwp-v2-dash-ops-head">
          <div class="cwp-v2-dash-ops-title">
            <span class="material-symbols-outlined" aria-hidden="true">directions_car</span>
            <span>Daily Car Cleaning</span>
          </div>
          <span class="cwp-v2-dash-pill">Today (IST)</span>
        </div>
        <div class="cwp-v2-dash-stat-list">
          <div class="cwp-v2-dash-stat-item">
            <div class="cwp-v2-dash-stat-num">${fmt(dccCleanedToday)}</div>
            <div class="cwp-v2-dash-stat-lbl">Cleaned Today</div>
          </div>
          <div class="cwp-v2-dash-stat-item">
            <div class="cwp-v2-dash-stat-num">${fmt(dccPendingToday)}</div>
            <div class="cwp-v2-dash-stat-lbl">Pending Today</div>
          </div>
          <div class="cwp-v2-dash-stat-item">
            <div class="cwp-v2-dash-stat-num">${fmt(dccAssigned)} / ${fmt(dccUnassigned)}</div>
            <div class="cwp-v2-dash-stat-lbl">Roster Assigned / Unassigned</div>
          </div>
          <div class="cwp-v2-dash-stat-item">
            <div class="cwp-v2-dash-stat-num">${fmt(dccExcToday)}</div>
            <div class="cwp-v2-dash-stat-lbl">Reported Exceptions</div>
          </div>
        </div>
        <div class="cwp-v2-dash-ops-foot">
          <span class="cwp-v2-dash-meta-text">${assignRes ? `Active DCC roster: ${dccAssignList.length}` : 'Roster unavailable'}</span>
          <button type="button" class="cwp-v2-btn cwp-v2-btn-tertiary cwp-v2-btn-sm" data-dash-nav="cleanReports">
            <span>View Status</span>
            <span class="material-symbols-outlined" aria-hidden="true">arrow_forward</span>
          </button>
        </div>
      </div>

      <div class="cwp-v2-dash-ops-card">
        <div class="cwp-v2-dash-ops-head">
          <div class="cwp-v2-dash-ops-title">
            <span class="material-symbols-outlined" aria-hidden="true">local_car_wash</span>
            <span>Car Washing &amp; Detailing</span>
          </div>
          <span class="cwp-v2-dash-pill">${washToday ? `${washToday.length} Today • ${(washBacklogUnassigned || 0) + (washBacklogActive || 0)} Open` : '—'}</span>
        </div>
        <div class="cwp-v2-dash-stat-list">
          <div class="cwp-v2-dash-stat-item">
            <div class="cwp-v2-dash-stat-num">${fmt(washBacklogUnassigned)}</div>
            <div class="cwp-v2-dash-stat-lbl">Unassigned Backlog</div>
          </div>
          <div class="cwp-v2-dash-stat-item">
            <div class="cwp-v2-dash-stat-num">${fmt(washBacklogActive)}</div>
            <div class="cwp-v2-dash-stat-lbl">Assigned / Active</div>
          </div>
          <div class="cwp-v2-dash-stat-item">
            <div class="cwp-v2-dash-stat-num">${fmt(washCompletedToday)}</div>
            <div class="cwp-v2-dash-stat-lbl">Completed Today</div>
          </div>
          <div class="cwp-v2-dash-stat-item">
            <div class="cwp-v2-dash-stat-num">${fmt(washFailedTotal)}</div>
            <div class="cwp-v2-dash-stat-lbl">Failed Requiring Action</div>
          </div>
        </div>
        <div class="cwp-v2-dash-ops-foot">
          <span class="cwp-v2-dash-meta-text">${washJobs ? `Total tracked wash/detailing: ${washJobs.length}` : 'Jobs unavailable'}</span>
          <button type="button" class="cwp-v2-btn cwp-v2-btn-tertiary cwp-v2-btn-sm" data-dash-nav="specialJobs">
            <span>View Jobs</span>
            <span class="material-symbols-outlined" aria-hidden="true">arrow_forward</span>
          </button>
        </div>
      </div>

      <div class="cwp-v2-dash-ops-card">
        <div class="cwp-v2-dash-ops-head">
          <div class="cwp-v2-dash-ops-title">
            <span class="material-symbols-outlined" aria-hidden="true">solar_power</span>
            <span>Solar Panel Cleaning</span>
          </div>
          <span class="cwp-v2-dash-pill">${solarToday ? `${solarToday.length} Today • ${(solarBacklogUnassigned || 0) + (solarBacklogActive || 0)} Open` : '—'}</span>
        </div>
        <div class="cwp-v2-dash-stat-list">
          <div class="cwp-v2-dash-stat-item">
            <div class="cwp-v2-dash-stat-num">${fmt(solarBacklogUnassigned)}</div>
            <div class="cwp-v2-dash-stat-lbl">Unassigned Backlog</div>
          </div>
          <div class="cwp-v2-dash-stat-item">
            <div class="cwp-v2-dash-stat-num">${fmt(solarBacklogActive)}</div>
            <div class="cwp-v2-dash-stat-lbl">Assigned / Active</div>
          </div>
          <div class="cwp-v2-dash-stat-item">
            <div class="cwp-v2-dash-stat-num">${fmt(solarCompletedToday)}</div>
            <div class="cwp-v2-dash-stat-lbl">Completed Today</div>
          </div>
          <div class="cwp-v2-dash-stat-item">
            <div class="cwp-v2-dash-stat-num">${fmt(solarFailedTotal)}</div>
            <div class="cwp-v2-dash-stat-lbl">Failed Requiring Action</div>
          </div>
        </div>
        <div class="cwp-v2-dash-ops-foot">
          <span class="cwp-v2-dash-meta-text">${solarJobs ? `Total tracked solar jobs: ${solarJobs.length}` : 'Jobs unavailable'}</span>
          <button type="button" class="cwp-v2-btn cwp-v2-btn-tertiary cwp-v2-btn-sm" data-dash-nav="specialJobs">
            <span>View Solar</span>
            <span class="material-symbols-outlined" aria-hidden="true">arrow_forward</span>
          </button>
        </div>
      </div>
    `;

    container.querySelectorAll('[data-dash-nav]').forEach(btn => {
      btn.addEventListener('click', () => navigateToModule(btn.getAttribute('data-dash-nav')));
    });
  }

  function buildStaffMetrics() {
    const staffList = getStaffArray();
    if (staffList === null) return null;

    const trackingRes = state.sources.tracking.ok ? state.sources.tracking.data : null;
    const cleanRes = state.sources.cleanReports.ok ? state.sources.cleanReports.data : null;
    const dcc = extractDccMetrics();
    const assignList = getAssignmentsArray();
    const jobs = getJobsArray();

    const staffMetrics = new Map();
    staffList.forEach(s => {
      const key = String(s.id || s.staffCode || s.name || '');
      if (!key) return;
      const locked = isStaffLocked(s);
      const active = isActiveFlag(s.active) && isActiveFlag(s.isActive);
      staffMetrics.set(key, {
        name: s.name || 'Unnamed Staff',
        active,
        locked,
        statusLabel: locked ? 'Locked' : (active ? 'Active' : 'Inactive'),
        statusClass: locked ? 'is-danger' : (active ? 'is-completed' : 'is-pending'),
        dccAssigned: 0,
        cleanedToday: 0,
        activeJobs: 0,
        gpsStatus: 'none',
        gpsLabel: 'No GPS',
        aliases: [s.id, s.staffCode, s.name].filter(Boolean).map(v => String(v).toLowerCase())
      });
    });

    function findMetricEntry(idVal, codeVal, nameVal) {
      const candidates = [idVal, codeVal, nameVal].filter(Boolean).map(v => String(v).toLowerCase());
      for (const entry of staffMetrics.values()) {
        if (candidates.some(c => entry.aliases.includes(c))) return entry;
      }
      return null;
    }

    if (assignList) {
      assignList.forEach(a => {
        if (!a.isAssigned) return;
        const entry = findMetricEntry(a.staffId, a.staffCode, a.staffName);
        if (entry) entry.dccAssigned++;
      });
    }

    if (cleanRes && cleanRes.summary && Array.isArray(cleanRes.summary.staffMatrix)) {
      cleanRes.summary.staffMatrix.forEach(m => {
        const entry = findMetricEntry(m.staffId || m.staff_id, m.staffCode || m.staff_code, m.staffName || m.staff_name);
        if (entry) {
          entry.cleanedToday += Number(m.cleanedCount || 0);
          if (!assignList && typeof m.totalAssigned === 'number') {
            entry.dccAssigned = Math.max(entry.dccAssigned, m.totalAssigned);
          }
        }
      });
    } else if (dcc && Array.isArray(dcc.loggedRecords)) {
      dcc.loggedRecords.forEach(r => {
        if (String(r.status || 'completed').toLowerCase() !== 'completed') return;
        const entry = findMetricEntry(r.staff_id, r.staff_code, r.staff_name);
        if (entry) entry.cleanedToday++;
      });
    }

    // Fallback route count from pendingRecords if assignments lacked route count
    if (dcc && Array.isArray(dcc.pendingRecords) && !assignList) {
      dcc.pendingRecords.forEach(r => {
        const entry = findMetricEntry(r.staff_id, r.staff_code, r.staff_name);
        if (entry) entry.dccAssigned++;
      });
    }

    if (jobs) {
      jobs.forEach(j => {
        const bucket = classifyJobBucket(j);
        if (bucket !== 'active') return;
        const entry = findMetricEntry(j.staff_id || j.staffId, j.staff_code || j.staffCode, j.staff_name || j.staffName);
        if (entry) entry.activeJobs++;
      });
    }

    if (trackingRes && Array.isArray(trackingRes.staff)) {
      trackingRes.staff.forEach(t => {
        const entry = findMetricEntry(t.staffId || t.id, t.staffCode, t.staffName || t.name);
        if (!entry) return;
        const fresh = String(t.freshness || '').toLowerCase();
        if (fresh === 'live' || fresh === 'recent') {
          entry.gpsStatus = 'live';
          entry.gpsLabel = 'GPS Live';
        } else if (t.lastSeenAt || fresh === 'stale' || fresh === 'very_stale') {
          entry.gpsStatus = 'stale';
          entry.gpsLabel = 'GPS Stale';
        }
      });
    }

    const istHr = getIstHour();
    const rows = Array.from(staffMetrics.values()).map(r => {
      const hasDcc = r.dccAssigned > 0;
      const pct = hasDcc ? Math.min(100, Math.round((r.cleanedToday / r.dccAssigned) * 100)) : 0;
      const behindShift = r.active && hasDcc && r.cleanedToday === 0 && istHr >= 8;
      const missingGps = r.active && (hasDcc || r.activeJobs > 0) && r.gpsStatus === 'none' && istHr >= 6 && istHr <= 21;
      return {
        ...r,
        dccPct: pct,
        behindShift,
        missingGps,
        needsAttention: behindShift || missingGps || (!r.active && r.activeJobs > 0) || r.locked
      };
    });

    return {
      rows,
      activeAccounts: staffList.filter(s => isActiveFlag(s.active) && isActiveFlag(s.isActive)).length,
      trackedCount: trackingRes && trackingRes.kpis && typeof trackingRes.kpis.activeStaffCount === 'number'
        ? trackingRes.kpis.activeStaffCount
        : null
    };
  }

  function renderExceptions() {
    const container = document.getElementById('v2DashExceptionsList');
    const badgeEl = document.getElementById('v2DashExceptionsBadge');
    if (!container) return;

    const exceptions = [];
    const jobs = getJobsArray();
    const dcc = extractDccMetrics();
    const assignList = getAssignmentsArray();
    const staffList = getStaffArray();
    const staffSummary = buildStaffMetrics();
    const customers = getCustomersArray();
    const unassignedVehicles = getUnassignedVehiclesArray();
    const biz = getBusinessSummary();

    // 1. Unassigned Service Bookings & Failed Service Jobs
    if (jobs !== null) {
      const unassignedBookings = jobs.filter(j => classifyJobBucket(j) === 'unassigned');
      if (unassignedBookings.length > 0) {
        exceptions.push({
          priority: 'high',
          icon: 'assignment_late',
          title: 'Unassigned Service Bookings',
          desc: 'On-demand or package service jobs waiting for staff assignment.',
          count: unassignedBookings.length,
          tab: 'specialJobs',
          actionLabel: 'Assign'
        });
      }

      const failedJobs = jobs.filter(j => normalizeJobStatus(j) === 'failed');
      if (failedJobs.length > 0) {
        exceptions.push({
          priority: 'high',
          icon: 'error',
          title: 'Failed Service Jobs',
          desc: 'Jobs marked failed that require admin follow-up or rescheduling.',
          count: failedJobs.length,
          tab: 'specialJobs',
          actionLabel: 'Review'
        });
      }
    }

    // 2. Shift SLA Risk: Active DCC Staff with 0 completions after 8:00 AM IST
    if (staffSummary) {
      const behindStaff = staffSummary.rows.filter(r => r.behindShift);
      if (behindStaff.length > 0) {
        const namesPreview = behindStaff.slice(0, 2).map(r => `${r.name} (0/${r.dccAssigned})`).join(', ');
        exceptions.push({
          priority: 'high',
          icon: 'schedule',
          title: 'DCC Shift Progress Risk',
          desc: `${namesPreview}${behindStaff.length > 2 ? ` +${behindStaff.length - 2} more` : ''} at 0% completion today.`,
          count: behindStaff.length,
          tab: 'cleanReports',
          actionLabel: 'Inspect'
        });
      }

      // Active staff without GPS tracking during shift hours
      if (staffSummary.trackedCount !== null && staffSummary.activeAccounts > staffSummary.trackedCount && getIstHour() >= 6 && getIstHour() <= 21) {
        const untrackedCount = staffSummary.activeAccounts - staffSummary.trackedCount;
        exceptions.push({
          priority: 'medium',
          icon: 'gps_off',
          title: 'Active Staff Missing GPS Ping',
          desc: 'Active field staff accounts with no live GPS tracking reported today.',
          count: untrackedCount,
          tab: 'staffTracking',
          actionLabel: 'Track'
        });
      }
    }

    // 3. Unassigned Daily Cleaning Customers
    if (assignList !== null) {
      const unassignedDcc = assignList.filter(a => !a.isAssigned);
      if (unassignedDcc.length > 0) {
        exceptions.push({
          priority: 'high',
          icon: 'person_off',
          title: 'Unassigned Daily Cleaning Customers',
          desc: 'Active DCC subscribers without an assigned cleaner.',
          count: unassignedDcc.length,
          tab: 'jobAssignment',
          actionLabel: 'Assign'
        });
      }
    }

    // 4. Daily Cleaning Exceptions Today (car_not_available, car_not_present, missed, etc.)
    if (dcc && dcc.exceptionsList.length > 0) {
      exceptions.push({
        priority: 'medium',
        icon: 'event_busy',
        title: 'Daily Cleaning Exceptions Today',
        desc: 'Vehicles reported car-not-available, skipped, missed, or unable to complete.',
        count: dcc.exceptionsList.length,
        tab: 'cleanReports',
        actionLabel: 'Inspect'
      });
    }

    // 5. Repeat Car-Not-Available Streak / Overdue Renewals (from server summary)
    if (biz && (biz.expiredStillActive > 0 || biz.repeatCarNotAvailableCount > 0)) {
      const totalRisk = Number(biz.expiredStillActive || 0) + Number(biz.repeatCarNotAvailableCount || 0);
      exceptions.push({
        priority: 'medium',
        icon: 'autorenew',
        title: 'Subscription Renewals & Repeat Skips',
        desc: `${biz.expiredStillActive} overdue renewal(s) • ${biz.repeatCarNotAvailableCount} repeat car-unavailable vehicle(s).`,
        count: totalRisk,
        tab: 'records',
        actionLabel: 'Review'
      });
    }

    // 6. Inactive or Locked Staff with Active Assignments
    if (staffList !== null) {
      const inactiveOrLockedStaffIds = new Set();
      staffList.forEach(s => {
        if (!isActiveFlag(s.active) || !isActiveFlag(s.isActive) || isStaffLocked(s)) {
          if (s.id) inactiveOrLockedStaffIds.add(String(s.id));
          if (s.staffCode) inactiveOrLockedStaffIds.add(String(s.staffCode));
        }
      });

      if (inactiveOrLockedStaffIds.size > 0) {
        let impactedCount = 0;
        if (assignList) {
          impactedCount += assignList.filter(a => a.isAssigned && (inactiveOrLockedStaffIds.has(String(a.staffId)) || inactiveOrLockedStaffIds.has(String(a.staffCode)))).length;
        }
        if (jobs) {
          impactedCount += jobs.filter(j => {
            if (classifyJobBucket(j) !== 'active') return false;
            return inactiveOrLockedStaffIds.has(String(j.staff_id || j.staffId || j.staff_db_id || ''));
          }).length;
        }
        if (impactedCount > 0) {
          exceptions.push({
            priority: 'high',
            icon: 'lock_person',
            title: 'Inactive or Locked Staff with Active Work',
            desc: 'Assignments held by inactive or locked staff accounts.',
            count: impactedCount,
            tab: 'staff',
            actionLabel: 'Resolve'
          });
        }
      }
    }

    // 7. DCC Vehicles Missing Route Stop Order
    if (unassignedVehicles !== null && unassignedVehicles.length > 0) {
      exceptions.push({
        priority: 'medium',
        icon: 'route',
        title: 'DCC Vehicles Missing Route Sequence',
        desc: 'Active daily cleaning vehicles not yet placed in a route stop order.',
        count: unassignedVehicles.length,
        tab: 'sequence',
        actionLabel: 'Plan Route'
      });
    }

    // 8. Active Customers Missing Address
    if (customers !== null) {
      const missingAddr = customers.filter(c => {
        if (!isActiveFlag(c.active) || !isActiveFlag(c.is_active)) return false;
        const addr = String(c.address || c.address_text || c.location || '').trim();
        return !addr;
      });
      if (missingAddr.length > 0) {
        exceptions.push({
          priority: 'medium',
          icon: 'location_off',
          title: 'Active Customers Missing Address',
          desc: 'Active customer profiles without a service address.',
          count: missingAddr.length,
          tab: 'records',
          actionLabel: 'Review'
        });
      }
    }

    if (badgeEl) {
      badgeEl.textContent = String(exceptions.reduce((acc, item) => acc + item.count, 0));
    }

    if (exceptions.length === 0) {
      const coreKeys = ['customers', 'leads', 'staff', 'cleanReports', 'specialJobs', 'assignments', 'tracking', 'unassignedDcc'];
      const anyFailed = coreKeys.some(k => !state.sources[k].ok);
      if (anyFailed) {
        container.innerHTML = `
          <div class="cwp-v2-dash-empty-box">
            Unable to complete all exception checks because one or more data sources failed to load.
          </div>
        `;
      } else {
        container.innerHTML = `
          <div class="cwp-v2-dash-zero-state">
            <span class="material-symbols-outlined" aria-hidden="true">check_circle</span>
            <span>All clear — no operational exceptions detected across live data.</span>
          </div>
        `;
      }
      return;
    }

    container.innerHTML = exceptions.map(exc => `
      <div class="cwp-v2-dash-exc-item${exc.priority === 'high' ? ' is-high' : ''}">
        <div class="cwp-v2-dash-exc-left">
          <span class="material-symbols-outlined cwp-v2-dash-exc-icon" aria-hidden="true">${exc.icon}</span>
          <div>
            <div class="cwp-v2-dash-exc-title">${escapeHtml(exc.title)}</div>
            <div class="cwp-v2-dash-exc-desc">${escapeHtml(exc.desc)}</div>
          </div>
        </div>
        <div class="cwp-v2-dash-exc-right">
          <span class="cwp-v2-dash-exc-count">${exc.count}</span>
          <button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-sm" data-exc-nav="${exc.tab}">
            <span>${escapeHtml(exc.actionLabel)}</span>
          </button>
        </div>
      </div>
    `).join('');

    container.querySelectorAll('[data-exc-nav]').forEach(btn => {
      btn.addEventListener('click', () => navigateToModule(btn.getAttribute('data-exc-nav')));
    });
  }

  function renderStaffOverview() {
    const pillsEl = document.getElementById('v2DashStaffPills');
    const tbodyEl = document.getElementById('v2DashStaffTableBody');
    if (!pillsEl || !tbodyEl) return;

    const summary = buildStaffMetrics();
    if (summary === null) {
      pillsEl.innerHTML = '<span class="cwp-v2-dash-pill">Staff roster unavailable</span>';
      tbodyEl.innerHTML = '<tr><td colspan="5" class="cwp-v2-dash-table-msg is-error">Failed to load staff roster.</td></tr>';
      return;
    }

    const { rows, activeAccounts, trackedCount } = summary;
    const staffWithDcc = rows.filter(r => r.dccAssigned > 0).length;
    const inactiveCount = rows.filter(r => !r.active).length;

    pillsEl.innerHTML = `
      <span class="cwp-v2-dash-pill">Active Accounts: ${activeAccounts}</span>
      <span class="cwp-v2-dash-pill">GPS Tracked Today: ${trackedCount !== null ? trackedCount : '—'}</span>
      <span class="cwp-v2-dash-pill">With DCC Route: ${staffWithDcc}</span>
      ${inactiveCount > 0 ? `<span class="cwp-v2-dash-pill">Inactive: ${inactiveCount}</span>` : ''}
    `;

    let filteredRows = rows;
    if (state.staffFilter === 'active') {
      filteredRows = rows.filter(r => r.active);
    } else if (state.staffFilter === 'risk') {
      filteredRows = rows.filter(r => r.needsAttention);
    }

    if (filteredRows.length === 0) {
      const msg = state.staffFilter === 'risk'
        ? 'No staff members flagged for shift or GPS attention.'
        : 'No staff records match this filter.';
      tbodyEl.innerHTML = `<tr><td colspan="5" class="cwp-v2-dash-table-msg">${escapeHtml(msg)}</td></tr>`;
      return;
    }

    filteredRows.sort((a, b) => {
      if (a.active !== b.active) return a.active ? -1 : 1;
      return (b.dccAssigned + b.activeJobs + b.cleanedToday) - (a.dccAssigned + a.activeJobs + a.cleanedToday);
    });

    tbodyEl.innerHTML = filteredRows.slice(0, 10).map(r => {
      const fillCls = r.dccAssigned === 0
        ? ''
        : (r.dccPct >= 100 ? 'is-done' : (r.behindShift ? 'is-risk' : (r.dccPct < 50 ? 'is-warn' : '')));
      const progressHtml = r.dccAssigned > 0
        ? `
          <div class="cwp-v2-dash-prog-wrap">
            <div class="cwp-v2-dash-prog-top">
              <span>${r.cleanedToday}/${r.dccAssigned}</span>
              <span>${r.dccPct}%</span>
            </div>
            <div class="cwp-v2-dash-prog-track">
              <div class="cwp-v2-dash-prog-fill ${fillCls}" style="width:${r.dccPct}%"></div>
            </div>
          </div>
        `
        : '<span class="cwp-v2-dash-meta-text">No route</span>';

      const targetTab = r.dccAssigned > 0 ? 'cleanReports' : 'staffTracking';

      return `
        <tr class="cwp-v2-dash-staff-row${r.active ? '' : ' is-inactive'}" data-staff-nav="${targetTab}" title="Inspect ${escapeHtml(r.name)} activity">
          <td class="cwp-v2-dash-staff-cell">${escapeHtml(r.name)}</td>
          <td>
            <span class="cwp-v2-badge ${r.statusClass === 'is-completed' ? 'cwp-v2-badge-success' : (r.statusClass === 'is-danger' ? 'cwp-v2-badge-danger' : 'cwp-v2-badge-neutral')}">${escapeHtml(r.statusLabel)}</span>
            <div class="cwp-v2-dash-staff-sub">${escapeHtml(r.gpsLabel)}</div>
          </td>
          <td>${progressHtml}</td>
          <td>${r.cleanedToday}</td>
          <td>${r.activeJobs}</td>
        </tr>
      `;
    }).join('');

    tbodyEl.querySelectorAll('.cwp-v2-dash-staff-row[data-staff-nav]').forEach(row => {
      row.addEventListener('click', () => navigateToModule(row.getAttribute('data-staff-nav')));
    });
  }

  function renderBreakdowns() {
    const cleanChartEl = document.getElementById('v2DashCleanBreakdown');
    const jobsChartEl = document.getElementById('v2DashJobsBreakdown');

    if (cleanChartEl) {
      const dcc = extractDccMetrics();
      if (!dcc) {
        cleanChartEl.innerHTML = '<div class="cwp-v2-dash-empty-box">Daily cleaning data failed to load.</div>';
      } else {
        const total = dcc.withPhotoCount + dcc.withoutPhotoCount + dcc.pendingCount + dcc.exceptionsCount;

        if (total === 0) {
          cleanChartEl.innerHTML = '<div class="cwp-v2-dash-empty-box">No daily cleaning records or scheduled stops for today yet.</div>';
        } else {
          const bars = [
            { label: 'Cleaned with Photo', count: dcc.withPhotoCount, cls: 'is-emerald' },
            { label: 'Cleaned without Photo', count: dcc.withoutPhotoCount, cls: 'is-sky' },
            { label: 'Pending Today', count: dcc.pendingCount, cls: 'is-amber' },
            { label: 'Exceptions / Car Unavailable', count: dcc.exceptionsCount, cls: 'is-rose' }
          ];
          cleanChartEl.innerHTML = `<div class="cwp-v2-dash-bar-list">${bars.map(b => {
            const pct = Math.round((b.count / total) * 100);
            return `
              <div class="cwp-v2-dash-bar-row">
                <div class="cwp-v2-dash-bar-meta">
                  <span>${escapeHtml(b.label)}</span>
                  <strong>${b.count} (${pct}%)</strong>
                </div>
                <div class="cwp-v2-dash-bar-track">
                  <div class="cwp-v2-dash-bar-fill ${b.cls}" style="width:${pct}%"></div>
                </div>
              </div>
            `;
          }).join('')}</div>`;
        }
      }
    }

    if (jobsChartEl) {
      const jobs = getJobsArray();
      if (jobs === null) {
        jobsChartEl.innerHTML = '<div class="cwp-v2-dash-empty-box">Service jobs data failed to load.</div>';
      } else if (jobs.length === 0) {
        jobsChartEl.innerHTML = '<div class="cwp-v2-dash-empty-box">No service jobs recorded.</div>';
      } else {
        const counts = {
          unassigned: 0,
          active: 0,
          completed: 0,
          failed: 0
        };
        jobs.forEach(j => {
          const bucket = classifyJobBucket(j);
          counts[bucket] = (counts[bucket] || 0) + 1;
        });
        const total = jobs.length;
        const bars = [
          { label: 'Unassigned / Scheduled', count: counts.unassigned, cls: 'is-amber' },
          { label: 'Assigned / In Progress', count: counts.active, cls: 'is-sky' },
          { label: 'Completed / Verified', count: counts.completed, cls: 'is-emerald' },
          { label: 'Failed / Cancelled', count: counts.failed, cls: 'is-rose' }
        ];
        jobsChartEl.innerHTML = `<div class="cwp-v2-dash-bar-list">${bars.map(b => {
          const pct = total > 0 ? Math.round((b.count / total) * 100) : 0;
          return `
            <div class="cwp-v2-dash-bar-row">
              <div class="cwp-v2-dash-bar-meta">
                <span>${escapeHtml(b.label)}</span>
                <strong>${b.count} (${pct}%)</strong>
              </div>
              <div class="cwp-v2-dash-bar-track">
                <div class="cwp-v2-dash-bar-fill ${b.cls}" style="width:${pct}%"></div>
              </div>
            </div>
          `;
        }).join('')}</div>`;
      }
    }
  }

  function renderRecentActivity() {
    const container = document.getElementById('v2DashActivityList');
    if (!container) return;

    const events = [];
    const dcc = extractDccMetrics();
    const jobs = getJobsArray();

    if (dcc && Array.isArray(dcc.loggedRecords) && state.activityFilter !== 'special') {
      dcc.loggedRecords.forEach(r => {
        const st = String(r.status || 'completed').toLowerCase().trim();
        if (st === 'auto_generated') return;
        const ts = r.completed_at || r.completed_at_device || r.updated_at || r.created_at;
        if (!ts) return;
        const cust = r.customer_name || 'Customer';
        const veh = r.registration_no ? ` (${r.registration_no})` : '';
        const staff = r.actual_staff_name || r.staff_name || 'Staff';
        const isExc = isDccExceptionRecord(r);
        let verb = 'Daily clean completed';
        if (st === 'car_not_available' || st === 'car_not_present') verb = 'Car not available reported';
        else if (st === 'missed') verb = 'Daily clean missed';
        else if (st !== 'completed') verb = `Daily clean ${st.replace(/_/g, ' ')}`;

        events.push({
          ts: new Date(ts).getTime() || 0,
          iso: ts,
          icon: isExc ? 'event_busy' : 'directions_car',
          title: `${verb} — ${cust}${veh}`,
          sub: `${isExc ? 'Reported' : 'Completed'} by ${staff}${hasPhotoProof(r) ? ' • Photo verified' : ''}`
        });
      });
    }

    if (jobs && state.activityFilter !== 'dcc') {
      jobs.forEach(j => {
        const ts = j.completed_at || j.completedAt || j.started_at || j.startedAt || j.assigned_at || j.assignedAt || j.created_at || j.createdAt;
        if (!ts) return;
        const cust = j.customer_name || j.customerName || 'Customer';
        const cat = formatCategoryLabel(normalizeCategory(j));
        const st = normalizeJobStatus(j).replace(/_/g, ' ');
        const staff = j.staff_name || j.staffName || 'Unassigned';
        events.push({
          ts: new Date(ts).getTime() || 0,
          iso: ts,
          icon: normalizeCategory(j) === 'solar_cleaning' ? 'solar_power' : 'build',
          title: `${cat} (${st}) — ${cust}`,
          sub: staff !== 'Unassigned' ? `Assigned to ${staff}` : 'Awaiting staff assignment'
        });
      });
    }

    events.sort((a, b) => b.ts - a.ts);
    const topEvents = events.slice(0, 8);

    if (topEvents.length === 0) {
      const anyOk = state.sources.cleanReports.ok || state.sources.specialJobs.ok;
      container.innerHTML = `<div class="cwp-v2-dash-empty-box">${anyOk ? 'No recent service activity recorded for this filter yet.' : 'Activity sources unavailable.'}</div>`;
      return;
    }

    container.innerHTML = topEvents.map(ev => `
      <div class="cwp-v2-dash-activity-item">
        <div class="cwp-v2-dash-activity-left">
          <span class="material-symbols-outlined cwp-v2-dash-activity-icon" aria-hidden="true">${ev.icon}</span>
          <div>
            <div class="cwp-v2-dash-activity-title">${escapeHtml(ev.title)}</div>
            <div class="cwp-v2-dash-activity-sub">${escapeHtml(ev.sub)}</div>
          </div>
        </div>
        <span class="cwp-v2-dash-activity-time">${escapeHtml(formatTimeIst(ev.iso))}</span>
      </div>
    `).join('');
  }

  function renderAll() {
    renderHeader();
    renderKpis();
    renderExecutiveStrip();
    renderExceptions();
    renderStaffOverview();
    renderOperationalOverview();
    renderBreakdowns();
    renderRecentActivity();
  }

  function bindQuickActions() {
    const viewEl = document.getElementById('v2View_dashboard');
    if (!viewEl) return;

    const refreshBtn = document.getElementById('v2DashRefreshBtn');
    if (refreshBtn) {
      refreshBtn.addEventListener('click', () => loadData({ manual: true }));
    }

    const retryBannerBtn = document.getElementById('v2DashPartialRetryBtn');
    if (retryBannerBtn) {
      retryBannerBtn.addEventListener('click', () => loadData({ manual: true }));
    }

    const staffLinkBtn = document.getElementById('v2DashViewStaffBtn');
    if (staffLinkBtn) {
      staffLinkBtn.addEventListener('click', () => navigateToModule('staff'));
    }

    const trackLinkBtn = document.getElementById('v2DashTrackStaffBtn');
    if (trackLinkBtn) {
      trackLinkBtn.addEventListener('click', () => navigateToModule('staffTracking'));
    }

    // Quick Actions dropdown toggle
    const moreBtn = document.getElementById('v2DashQuickMoreBtn');
    const moreMenu = document.getElementById('v2DashQuickMoreMenu');
    if (moreBtn && moreMenu) {
      moreBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const willOpen = moreMenu.hidden;
        moreMenu.hidden = !willOpen;
        moreBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
      });
      document.addEventListener('click', (e) => {
        if (!moreMenu.hidden && !moreMenu.contains(e.target) && e.target !== moreBtn) {
          moreMenu.hidden = true;
          moreBtn.setAttribute('aria-expanded', 'false');
        }
      });
    }

    // Staff filter segmented control
    const staffFilterGroup = document.getElementById('v2DashStaffFilterGroup');
    if (staffFilterGroup) {
      staffFilterGroup.querySelectorAll('[data-staff-filter]').forEach(btn => {
        btn.addEventListener('click', () => {
          state.staffFilter = btn.getAttribute('data-staff-filter') || 'all';
          staffFilterGroup.querySelectorAll('[data-staff-filter]').forEach(b => b.classList.toggle('is-active', b === btn));
          renderStaffOverview();
        });
      });
    }

    // Activity filter segmented control
    const actFilterGroup = document.getElementById('v2DashActivityFilter');
    if (actFilterGroup) {
      actFilterGroup.querySelectorAll('[data-activity-filter]').forEach(btn => {
        btn.addEventListener('click', () => {
          state.activityFilter = btn.getAttribute('data-activity-filter') || 'all';
          actFilterGroup.querySelectorAll('[data-activity-filter]').forEach(b => b.classList.toggle('is-active', b === btn));
          renderRecentActivity();
        });
      });
    }

    viewEl.querySelectorAll('[data-dash-quick-action]').forEach(btn => {
      btn.addEventListener('click', () => {
        if (moreMenu) {
          moreMenu.hidden = true;
          if (moreBtn) moreBtn.setAttribute('aria-expanded', 'false');
        }
        const action = btn.getAttribute('data-dash-quick-action');
        if (action === 'openBookingQueue' || action === 'createBooking') {
          navigateToModule('serviceAssign');
        } else if (action === 'addCustomer') {
          navigateToModule('records', {
            afterNavigate: () => {
              if (window.CWP_ADMIN_V2.customers && typeof window.CWP_ADMIN_V2.customers.openAddCustomerModal === 'function') {
                window.CWP_ADMIN_V2.customers.openAddCustomerModal();
              }
            }
          });
        } else if (action === 'assignJobs') {
          navigateToModule('jobAssignment');
        } else if (action === 'viewLeads') {
          navigateToModule('leads');
        } else if (action === 'addStaff') {
          navigateToModule('staff', {
            afterNavigate: () => {
              if (window.CWP_ADMIN_V2.staff && typeof window.CWP_ADMIN_V2.staff.openAddStaffModal === 'function') {
                window.CWP_ADMIN_V2.staff.openAddStaffModal();
              }
            }
          });
        } else if (action === 'trackStaff') {
          navigateToModule('staffTracking');
        }
      });
    });
  }

  function init() {
    if (state.initialized) return;
    state.initialized = true;

    bindQuickActions();
    renderHeader();

    window.addEventListener('cwp-v2:tab-changed', (e) => {
      const tab = e && e.detail && e.detail.tab;
      state.isActiveTab = tab === 'dashboard';
      if (state.isActiveTab) {
        loadData({ manual: false });
      }
    });

    window.addEventListener('cwp-v2:live-data-updated', (e) => {
      if (!state.isActiveTab || state.isLoading) return;
      if (e && e.detail && e.detail.snapshots) {
        applyLiveSnapshots(e.detail.snapshots);
      }
    });

    if (window.CWP_ADMIN_V2.shell && window.CWP_ADMIN_V2.shell.getActiveTab() === 'dashboard') {
      state.isActiveTab = true;
      loadData({ manual: false });
    }
  }

  window.CWP_ADMIN_V2.dashboard = {
    init,
    loadData,
    getState: () => state
  };
})(window);

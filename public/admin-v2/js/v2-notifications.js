/**
 * CWP Admin V2 Live SSE, Badges & Notification Drawer Controller
 * STRICTLY SCOPED to window.CWP_ADMIN_V2.notifications
 * Connects to GET /api/admin-realtime-stream and queries live /api endpoints
 * for sidebar badges, SSE status pill, and operational notification drawer. Zero mock data.
 */

(function (window) {
  'use strict';

  window.CWP_ADMIN_V2 = window.CWP_ADMIN_V2 || {};

  let sseSource = null;
  let reconnectTimer = null;
  let pulseTimer = null;
  let badgeDebounceTimer = null;
  let badgeRefreshPromise = null;
  let initialized = false;
  let active = false;
  let auditLogsUnsupported = false;

  const STORAGE_KEY_SOUND_MUTED = 'cwp_admin_sound_muted';
  const STORAGE_KEY_LAST_SOUND = 'cwp_admin_last_sound_evt';
  const STORAGE_KEY_READ_IDS = 'cwp_admin_notif_read_ids';
  const CHANNEL_NAME = 'cwp_admin_realtime_alerts';

  let soundMuted = false;
  try {
    soundMuted = localStorage.getItem(STORAGE_KEY_SOUND_MUTED) === 'true';
  } catch (e) {}

  let audioCtx = null;
  let audioUnlocked = false;
  let lastSoundTime = 0;
  const processedEventIds = new Set();
  let alertBroadcastChannel = null;

  const activityState = {
    cleanReportsUnread: 0,
    specialJobsUnread: 0
  };

  function loadPersistedReadIds() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY_READ_IDS);
      if (!raw) return new Set();
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
    } catch (e) {
      return new Set();
    }
  }

  function persistReadIds(readSet) {
    try {
      const arr = Array.from(readSet).slice(-250);
      localStorage.setItem(STORAGE_KEY_READ_IDS, JSON.stringify(arr));
    } catch (e) {}
  }

  const state = {
    sseStatus: 'offline', // 'live' | 'reconnecting' | 'offline'
    lastSyncAt: null,
    sseEvents: [],
    liveFeedItems: [],
    readIds: loadPersistedReadIds(),
    unreadCount: 0,
    activeCategory: 'all', // 'all' | 'operations' | 'bookings_leads' | 'customers_admin'
    unreadOnly: false,
    feedError: null,
    snapshots: {
      customers: null,
      leads: null,
      staff: null,
      cleanReports: null,
      specialJobs: null,
      assignments: null,
      tracking: null,
      routes: null,
      unassignedVehicles: null,
      auditLogs: null
    }
  };

  const NOTIF_CATEGORY_META = {
    operations: { label: 'Cleaning & Ops', pillClass: 'is-ops' },
    bookings_leads: { label: 'Bookings & Leads', pillClass: 'is-bookings' },
    customers_admin: { label: 'Customers & Admin', pillClass: 'is-customers' }
  };

  function classifyNotificationCategory(tab, entityOrSource) {
    const t = String(tab || '').toLowerCase();
    const s = String(entityOrSource || '').toLowerCase();
    if (
      t === 'cleanreports' ||
      t === 'specialjobs' ||
      t === 'jobassignment' ||
      t === 'sequence' ||
      t === 'tracking' ||
      s.includes('clean') ||
      s.includes('route') ||
      s.includes('assignment') ||
      s.includes('special')
    ) {
      return 'operations';
    }
    if (
      t === 'serviceassign' ||
      t === 'leads' ||
      s.includes('booking') ||
      s.includes('lead') ||
      s.includes('package')
    ) {
      return 'bookings_leads';
    }
    return 'customers_admin';
  }

  function safeParseJsonState(val) {
    if (!val) return null;
    if (typeof val === 'object') return val;
    if (typeof val === 'string') {
      try {
        return JSON.parse(val);
      } catch (e) {
        return null;
      }
    }
    return null;
  }

  function formatAuditLogNotification(log) {
    const entityRaw = String(log.entity_type || log.entityType || '').trim();
    const entity = entityRaw.toLowerCase();
    const actionRaw = String(log.action || log.summary || 'updated').trim();
    const action = actionRaw.toLowerCase();
    const actor = String(log.changed_by || log.actor_name || log.actor || 'admin').trim();

    const afterObj = safeParseJsonState(log.after_state || log.afterState) || {};
    const beforeObj = safeParseJsonState(log.before_state || log.beforeState) || {};
    const info = Object.keys(afterObj).length ? afterObj : beforeObj;

    const personName = info.customer_name || info.customerName || info.name || info.staff_name || info.staffName || '';
    const vehicle = info.registration_no || info.vehicleNumber || info.vehicle_number || '';
    const service = info.service_type || info.serviceName || info.service_name || '';
    const phone = info.phone || info.mobile || '';
    const subjectParts = [];
    if (personName) subjectParts.push(personName);
    if (vehicle) subjectParts.push(vehicle);
    if (!personName && phone) subjectParts.push(phone);
    if (service) subjectParts.push(service);
    const subject = subjectParts.join(' • ') || (log.entity_id ? `#${log.entity_id}` : '');

    let tab = 'dashboard';
    let icon = 'history';
    if (entity.includes('customer')) {
      tab = 'records';
      icon = 'person';
    } else if (entity.includes('lead')) {
      tab = 'leads';
      icon = 'contact_mail';
    } else if (entity.includes('booking') || entity.includes('service_job') || entity.includes('job')) {
      tab = entity.includes('booking') ? 'serviceAssign' : 'specialJobs';
      icon = 'event_note';
    } else if (entity.includes('staff')) {
      tab = 'staff';
      icon = 'badge';
    } else if (entity.includes('route') || entity.includes('clean')) {
      tab = entity.includes('route') ? 'sequence' : 'cleanReports';
      icon = 'directions_car';
    }

    let title = '';
    if (action === 'create_lead') {
      title = 'New lead added';
    } else if (action === 'convert_lead') {
      title = 'Lead converted to customer';
    } else if (action === 'create' || action === 'created') {
      title = entity ? `New ${entityRaw.replace(/_/g, ' ')} created` : 'New record created';
    } else if (action === 'update' || action === 'updated') {
      title = entity ? `${entityRaw.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())} updated` : 'Record updated';
    } else if (action === 'delete' || action === 'deleted') {
      title = entity ? `${entityRaw.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase())} removed` : 'Record removed';
    } else {
      const cleanAction = actionRaw.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
      title = entity ? `${cleanAction} • ${entityRaw.replace(/_/g, ' ')}` : cleanAction;
    }

    const subtitle = subject ? `${subject} • by ${actor}` : `Updated by ${actor}`;
    const category = classifyNotificationCategory(tab, entityRaw);

    return { title, subtitle, tab, icon, category };
  }

  function formatIstDateTime(dateVal) {
    try {
      const d = dateVal instanceof Date ? dateVal : new Date(dateVal);
      if (Number.isNaN(d.getTime())) return '';
      const tz = 'Asia/Kolkata';
      const now = new Date();
      const fmtDay = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' });
      const dStr = fmtDay.format(d);
      const todayStr = fmtDay.format(now);
      const yestStr = fmtDay.format(new Date(now.getTime() - 86400000));

      const timeStr = d.toLocaleTimeString('en-IN', {
        timeZone: tz,
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
      });

      if (dStr === todayStr) return `Today • ${timeStr}`;
      if (dStr === yestStr) return `Yesterday • ${timeStr}`;

      const dateStr = d.toLocaleDateString('en-IN', {
        timeZone: tz,
        day: '2-digit',
        month: 'short',
        year: 'numeric'
      });
      return `${dateStr} • ${timeStr}`;
    } catch (e) {
      return formatIstTime(dateVal);
    }
  }

  function formatIstTime(dateVal) {
    try {
      const d = dateVal instanceof Date ? dateVal : new Date(dateVal || Date.now());
      return d.toLocaleTimeString('en-IN', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hour12: true
      });
    } catch (e) {
      return '--:--';
    }
  }

  function updateSsePillUI() {
    const pill = document.getElementById('v2SseStatusPill');
    const label = document.getElementById('v2SseStatusLabel');
    const popStatus = document.getElementById('v2SyncPopoverStatus');
    const popTime = document.getElementById('v2LastSyncTime');

    if (pill) {
      pill.classList.remove('is-reconnecting', 'is-offline');
      if (state.sseStatus === 'reconnecting') pill.classList.add('is-reconnecting');
      if (state.sseStatus === 'offline') pill.classList.add('is-offline');
    }

    const labelText = state.sseStatus === 'live'
      ? 'Live SSE'
      : (state.sseStatus === 'reconnecting' ? 'Reconnecting' : 'Offline');

    if (label) label.textContent = labelText;
    if (popStatus) popStatus.textContent = labelText;
    if (popTime) {
      popTime.textContent = state.lastSyncAt ? formatIstTime(state.lastSyncAt) : 'Not synced yet';
    }
  }

  function setNavBadge(badgeId, value) {
    const el = document.getElementById(badgeId);
    if (!el) return;
    if (value === null || value === undefined || value === '') {
      el.textContent = '—';
      return;
    }
    el.textContent = String(value);
  }

  function formatCapCount(count, cap) {
    if (typeof count !== 'number' || Number.isNaN(count)) return '—';
    if (cap && count >= cap) return `${cap}+`;
    return String(count);
  }

  async function refreshBadges() {
    if (badgeRefreshPromise) return badgeRefreshPromise;
    const api = window.CWP_ADMIN_V2.api;
    const auth = window.CWP_ADMIN_V2.auth;
    if (!api || !auth || !auth.getToken()) return;

    badgeRefreshPromise = (async () => {
    const results = await Promise.allSettled([
      api.request('getAllCustomers', {}),
      api.request('getLeads', {}),
      api.request('getStaffList', {}),
      api.request('getDailyCleanReports', {}),
      api.request('getSpecialJobs', {}),
      api.request('getDailyCleanAssignments', {}),
      api.request('getStaffTrackingSummary', {}),
      api.request('getUnassignedDccVehicles', {}),
      api.request('getAllRoutes', {}),
      api.request('getServices', {}),
      api.request('getPackages', {}),
      api.request('getAddons', {})
    ]);

    if (results[0].status === 'fulfilled' && results[0].value) {
      const custVal = results[0].value;
      const custs = Array.isArray(custVal) ? custVal : (Array.isArray(custVal.records) ? custVal.records : []);
      state.snapshots.customers = custs;
      setNavBadge('v2BadgeRecords', formatCapCount(custs.length, 500));
    }

    if (results[1].status === 'fulfilled' && results[1].value) {
      const leadVal = results[1].value;
      const leads = Array.isArray(leadVal) ? leadVal : (Array.isArray(leadVal.leads) ? leadVal.leads : (Array.isArray(leadVal.records) ? leadVal.records : []));
      state.snapshots.leads = leads;
      setNavBadge('v2BadgeLeads', formatCapCount(leads.length, 500));
      const leadsBadgeEl = document.getElementById('v2BadgeLeads');
      if (leadsBadgeEl) leadsBadgeEl.hidden = leads.length === 0;
    }

    if (results[2].status === 'fulfilled' && results[2].value) {
      const staffVal = results[2].value;
      const staff = Array.isArray(staffVal) ? staffVal : (Array.isArray(staffVal.staff) ? staffVal.staff : (Array.isArray(staffVal.records) ? staffVal.records : []));
      state.snapshots.staff = staff;
      const activeStaff = staff.filter(s => s.active !== false && s.active !== 'No' && s.active !== 'Inactive').length;
      setNavBadge('v2BadgeStaff', String(activeStaff));
    }

    if (results[3].status === 'fulfilled' && results[3].value) {
      const cleanData = results[3].value;
      state.snapshots.cleanReports = cleanData;
      const totalCleaned = cleanData.summary && typeof cleanData.summary.totalCleaned === 'number'
        ? cleanData.summary.totalCleaned
        : (Array.isArray(cleanData.records) ? cleanData.records.length : 0);
      setNavBadge('v2BadgeCleanReports', String(totalCleaned));
      const crBadgeEl = document.getElementById('v2BadgeCleanReports');
      if (crBadgeEl) crBadgeEl.title = `${totalCleaned} daily cleans completed today`;
    }

    if (results[4].status === 'fulfilled' && results[4].value) {
      const jobsData = results[4].value;
      const jobs = Array.isArray(jobsData.jobs) ? jobsData.jobs : (Array.isArray(jobsData) ? jobsData : []);
      state.snapshots.specialJobs = jobs;
      const getIstKey = (dt) => {
        try {
          if (!dt) return '';
          const d = new Date(dt);
          if (isNaN(d.getTime())) return '';
          const parts = new Intl.DateTimeFormat('en-CA', {
            timeZone: 'Asia/Kolkata',
            year: 'numeric',
            month: '2-digit',
            day: '2-digit'
          }).formatToParts(d);
          const y = parts.find(p => p.type === 'year')?.value;
          const m = parts.find(p => p.type === 'month')?.value;
          const day = parts.find(p => p.type === 'day')?.value;
          return y && m && day ? `${y}-${m}-${day}` : '';
        } catch (e) {
          return '';
        }
      };
      const todayKey = getIstKey(new Date());
      const todayJobs = jobs.filter(j => {
        const sDate = j.scheduledDate || j.scheduled_date;
        let key = '';
        if (sDate) {
          key = (typeof sDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(sDate.trim()))
            ? sDate.trim()
            : getIstKey(sDate);
        }
        if (!key) {
          key = getIstKey(j.assignedAt || j.assigned_at || j.createdAt || j.created_at);
        }
        return key === todayKey;
      }).length;
      setNavBadge('v2BadgeSpecialJobs', String(todayJobs));
      const sjBadgeEl = document.getElementById('v2BadgeSpecialJobs');
      if (sjBadgeEl) sjBadgeEl.title = `${todayJobs} service jobs for Today`;
      const openBookingsCount = jobs.filter(j => {
        const st = String(j.status || '').toLowerCase();
        return !['completed', 'verified', 'cancelled', 'failed', 'skipped'].includes(st);
      }).length;
      setNavBadge('v2BadgeServiceAssign', String(openBookingsCount));
    }

    if (results[5].status === 'fulfilled' && results[5].value) {
      const assignData = results[5].value;
      state.snapshots.assignments = assignData;
      const list = Array.isArray(assignData.assignments) ? assignData.assignments : [];
      setNavBadge('v2BadgeJobAssignment', String(list.length));
    }

    if (results[6].status === 'fulfilled' && results[6].value) {
      const trackData = results[6].value;
      state.snapshots.tracking = trackData;
      const activeCount = trackData.kpis && typeof trackData.kpis.activeStaffCount === 'number'
        ? trackData.kpis.activeStaffCount
        : (Array.isArray(trackData.staff) ? trackData.staff.length : 0);
      setNavBadge('v2BadgeStaffTracking', String(activeCount));
    }

    const routesRes = results[8].status === 'fulfilled' ? results[8].value : null;
    if (routesRes) {
      const routes = Array.isArray(routesRes) ? routesRes : (Array.isArray(routesRes.routes) ? routesRes.routes : []);
      state.snapshots.routes = routes;
      const unassignedRes = results[7].status === 'fulfilled' ? results[7].value : null;
      const unassignedList = unassignedRes && Array.isArray(unassignedRes.unassigned)
        ? unassignedRes.unassigned
        : (unassignedRes && Array.isArray(unassignedRes.vehicles) ? unassignedRes.vehicles : []);
      state.snapshots.unassignedVehicles = unassignedList;
      setNavBadge('v2BadgeSequence', String(routes.length));
    }

    if (results[9]?.status === 'fulfilled' && results[9].value) {
      const svcVal = results[9].value;
      const svcs = Array.isArray(svcVal) ? svcVal : (Array.isArray(svcVal.services) ? svcVal.services : []);
      setNavBadge('v2BadgeSeeServices', String(svcs.filter(s => s.is_active !== false).length));
    }

    if (results[10]?.status === 'fulfilled' && results[10].value) {
      const pkgVal = results[10].value;
      const pkgs = Array.isArray(pkgVal) ? pkgVal : (Array.isArray(pkgVal.packages) ? pkgVal.packages : (Array.isArray(pkgVal.catalog) ? pkgVal.catalog : []));
      setNavBadge('v2BadgeSeePackages', String(pkgs.filter(p => p.is_active !== false && !/pkg-mx0|p-mx0|TEST/i.test(p.name || '')).length));
    }

    if (results[11]?.status === 'fulfilled' && results[11].value) {
      const addonVal = results[11].value;
      const addons = Array.isArray(addonVal) ? addonVal : (Array.isArray(addonVal.addons) ? addonVal.addons : []);
      setNavBadge('v2BadgeSeeAddons', String(addons.filter(a => a.is_active !== false).length));
    }

    state.lastSyncAt = new Date();
    updateSsePillUI();
    window.dispatchEvent(new CustomEvent('cwp-v2:live-data-updated', { detail: { snapshots: state.snapshots } }));
    })();

    try {
      return await badgeRefreshPromise;
    } finally {
      badgeRefreshPromise = null;
    }
  }

  function scheduleBadgeRefresh() {
    if (badgeDebounceTimer) clearTimeout(badgeDebounceTimer);
    badgeDebounceTimer = setTimeout(() => {
      refreshBadges().catch(() => {});
    }, 350);
  }

  function pushSseEventItem(evtType, payload = {}) {
    const id = payload.eventId || `sse_${evtType}_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
    let title = evtType;
    let subtitle = 'Live server operational update';
    let tab = 'dashboard';
    let icon = 'bolt';

    if (evtType === 'CUSTOMERS_CHANGED') {
      title = 'Customer records updated';
      subtitle = 'Customer directory synchronized via live SSE';
      tab = 'records';
      icon = 'folder_shared';
    } else if (evtType === 'DAILY_CLEAN_CHANGED') {
      const staff = payload.staffName || payload.staffCode || payload.staffId || 'Staff';
      const cust = payload.customerName || '';
      const veh = payload.vehicleNumber || '';
      const isCnp = payload.action === 'car_not_present' || payload.isCarNotPresent;
      const act = isCnp ? 'Exception: Car not present' : (payload.action === 'completed' ? 'Cleaned' : (payload.action || 'Updated'));
      title = `Daily clean: ${act}`;
      subtitle = [staff, cust, veh].filter(Boolean).join(' • ') || 'Daily cleaning status changed';
      tab = 'cleanReports';
      icon = 'directions_car';
    } else if (evtType === 'SPECIAL_JOB_CHANGED') {
      const staff = payload.staffName || payload.staffCode || payload.staffId || 'Staff';
      const svc = payload.serviceName || 'Special job';
      const cust = payload.customerName || '';
      const act = payload.action ? payload.action.toUpperCase() : 'UPDATED';
      title = `${svc} (${act})`;
      subtitle = [staff, cust, payload.vehicleNumber].filter(Boolean).join(' • ') || 'Special service job updated';
      tab = 'specialJobs';
      icon = 'solar_power';
    } else if (evtType === 'CUSTOMER_ASSIGNMENT_CHANGED') {
      title = 'Assignment updated';
      subtitle = [payload && payload.action, payload && payload.staffId].filter(Boolean).join(' • ') || 'Route/customer assignment updated';
      tab = 'jobAssignment';
      icon = 'assignment_add';
    } else if (evtType === 'ADMIN_ANNOUNCEMENT') {
      title = (payload && payload.title) || 'CWP Announcement';
      subtitle = (payload && (payload.message || payload.body)) || 'Operational announcement';
      tab = (payload && payload.tab) || 'dashboard';
      icon = 'campaign';
    }

    state.sseEvents.unshift({
      id,
      source: 'SSE',
      category: classifyNotificationCategory(tab, evtType),
      title,
      subtitle,
      tab,
      icon,
      timestamp: payload.timestamp || new Date().toISOString()
    });
    if (state.sseEvents.length > 30) state.sseEvents.length = 30;
    recomputeUnreadCount();
    renderDrawerContent();
  }

  // =========================================================================
  // Background Web Push (Works even when browser/app is closed)
  // =========================================================================
  let adminSwReg = null;
  let pushBusy = false;

  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = window.atob(base64);
    const outputArray = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; ++i) {
      outputArray[i] = rawData.charCodeAt(i);
    }
    return outputArray;
  }

  function updatePushBannerUI(statusObj) {
    const statusEl = document.getElementById('v2PushStatusText');
    const toggleBtn = document.getElementById('v2PushToggleBtn');
    const testBtn = document.getElementById('v2PushTestBtn');
    if (!statusEl || !toggleBtn) return;

    if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
      statusEl.textContent = 'Push not supported on this browser. On iPhone/iPad, use Share -> Add to Home Screen first.';
      toggleBtn.disabled = true;
      toggleBtn.textContent = 'Unsupported';
      if (testBtn) testBtn.hidden = true;
      return;
    }

    if (Notification.permission === 'denied') {
      statusEl.textContent = 'Notifications blocked in browser settings. Allow notifications for this site.';
      toggleBtn.disabled = false;
      toggleBtn.textContent = 'Blocked';
      if (testBtn) testBtn.hidden = true;
      return;
    }

    const subscribed = Boolean(statusObj && statusObj.subscribed);
    toggleBtn.disabled = pushBusy;
    if (subscribed) {
      statusEl.textContent = 'Active on this device — alerts arrive even when browser is closed.';
      toggleBtn.textContent = 'Disable';
      toggleBtn.classList.remove('cwp-v2-btn-primary');
      toggleBtn.classList.add('cwp-v2-btn-secondary');
      if (testBtn) testBtn.hidden = false;
    } else {
      statusEl.textContent = 'Get alerts & announcements on your phone even when browser is closed.';
      toggleBtn.textContent = 'Enable Push';
      toggleBtn.classList.add('cwp-v2-btn-primary');
      toggleBtn.classList.remove('cwp-v2-btn-secondary');
      if (testBtn) testBtn.hidden = true;
    }
  }

  async function registerAdminServiceWorker() {
    if (!('serviceWorker' in navigator)) return null;
    if (adminSwReg) return adminSwReg;
    try {
      adminSwReg = await navigator.serviceWorker.register('/admin/sw.js', { scope: '/admin' });
      navigator.serviceWorker.addEventListener('message', (event) => {
        if (event.data && event.data.type === 'ADMIN_PUSH_NAVIGATE' && event.data.tab) {
          if (window.CWP_ADMIN_V2.shell && typeof window.CWP_ADMIN_V2.shell.switchTab === 'function') {
            window.CWP_ADMIN_V2.shell.switchTab(event.data.tab);
          }
        }
      });
      return adminSwReg;
    } catch (err) {
      console.warn('[AdminPush] SW registration failed:', err.message);
      return null;
    }
  }

  async function waitForActiveSw(reg) {
    if (!reg) return null;
    if (reg.active) return reg;
    try {
      const readyReg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise((_, reject) => setTimeout(() => reject(new Error('SW ready timeout')), 5000))
      ]);
      return readyReg || reg;
    } catch (_) {
      return reg;
    }
  }

  async function syncPushSubscriptionState() {
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      updatePushBannerUI({ subscribed: false });
      return;
    }
    try {
      const reg = await registerAdminServiceWorker();
      if (!reg) return;
      const activeReg = await waitForActiveSw(reg);
      let sub = await activeReg.pushManager.getSubscription();
      if (sub) {
        // Ensure server DB has this device's active subscription
        const deviceLabel = /Android/i.test(navigator.userAgent)
          ? 'Android Phone'
          : (/iPhone|iPad/i.test(navigator.userAgent) ? 'iOS Device' : 'Desktop/Tablet');
        fetch('/api/admin-push/subscribe', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ subscription: sub.toJSON(), deviceLabel })
        }).catch(() => {});
        updatePushBannerUI({ subscribed: true });
        return;
      }
      if (typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        await enablePhonePush();
        return;
      }
      updatePushBannerUI({ subscribed: false });
    } catch (_) {
      updatePushBannerUI({ subscribed: false });
    }
  }

  async function enablePhonePush() {
    if (pushBusy) return;
    pushBusy = true;
    updatePushBannerUI({ subscribed: false });
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        updatePushBannerUI({ subscribed: false });
        if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.warning('Please allow notification permission to receive phone alerts.');
        return;
      }
      const reg = await registerAdminServiceWorker();
      if (!reg) throw new Error('Service Worker unavailable');
      const activeReg = await waitForActiveSw(reg);

      const keyRes = await fetch('/api/admin-push/vapid-public-key', { credentials: 'same-origin' });
      const keyData = await keyRes.json();
      if (!keyRes.ok || !keyData.publicKey) throw new Error(keyData.error || 'Failed to get push key');

      let sub = await activeReg.pushManager.getSubscription();
      if (!sub) {
        sub = await activeReg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(keyData.publicKey)
        });
      }

      const deviceLabel = /Android/i.test(navigator.userAgent)
        ? 'Android Phone'
        : (/iPhone|iPad/i.test(navigator.userAgent) ? 'iOS Device' : 'Desktop/Tablet');

      const saveRes = await fetch('/api/admin-push/subscribe', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription: sub.toJSON(), deviceLabel })
      });
      if (!saveRes.ok) throw new Error('Failed to save push subscription');

      updatePushBannerUI({ subscribed: true });
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.success('Background phone alerts enabled!');
    } catch (err) {
      updatePushBannerUI({ subscribed: false });
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.error(err.message || 'Could not enable push alerts');
    } finally {
      pushBusy = false;
    }
  }

  async function disablePhonePush() {
    if (pushBusy) return;
    pushBusy = true;
    try {
      const reg = await registerAdminServiceWorker();
      const sub = reg ? await reg.pushManager.getSubscription() : null;
      if (sub) {
        await fetch('/api/admin-push/unsubscribe', {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ endpoint: sub.endpoint })
        }).catch(() => {});
        await sub.unsubscribe().catch(() => {});
      }
      updatePushBannerUI({ subscribed: false });
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.info('Background phone alerts disabled for this device.');
    } finally {
      pushBusy = false;
    }
  }

  async function sendTestPhonePush() {
    try {
      const res = await fetch('/api/admin-push/test', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: '{}'
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Test push failed');
      if (window.CWP_ADMIN_V2.toast) {
        window.CWP_ADMIN_V2.toast.success(`Test push sent (${data.result?.sent || 0} device(s)).`);
      }
    } catch (err) {
      if (window.CWP_ADMIN_V2.toast) window.CWP_ADMIN_V2.toast.error(err.message || 'Test push failed');
    }
  }

  function initBroadcastChannel() {
    if (typeof window.BroadcastChannel === 'function') {
      try {
        alertBroadcastChannel = new window.BroadcastChannel(CHANNEL_NAME);
        alertBroadcastChannel.onmessage = (e) => {
          if (!e || !e.data) return;
          const msg = e.data;
          if (msg.type === 'SOUND_PLAYED' && msg.eventId) {
            processedEventIds.add(msg.eventId);
            lastSoundTime = Date.now();
          } else if (msg.type === 'ACK_TAB' && msg.tab) {
            clearTabAttention(msg.tab, { fromBroadcast: true });
          } else if (msg.type === 'MUTE_TOGGLED') {
            soundMuted = Boolean(msg.muted);
            updateSoundToggleUI();
          }
        };
      } catch (err) {
        alertBroadcastChannel = null;
      }
    }

    window.addEventListener('storage', (e) => {
      if (e.key === STORAGE_KEY_SOUND_MUTED) {
        soundMuted = e.newValue === 'true';
        updateSoundToggleUI();
      } else if (e.key === 'cwp_admin_ack_tab' && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (parsed && parsed.tab) {
            clearTabAttention(parsed.tab, { fromBroadcast: true });
          }
        } catch (err) {}
      }
    });
  }

  function unlockAudio() {
    if (audioUnlocked && audioCtx && audioCtx.state === 'running') return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!audioCtx) {
        audioCtx = new AudioCtx();
      }
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      audioUnlocked = true;
    } catch (e) {}
    try {
      if (typeof window.speechSynthesis === 'object' && window.speechSynthesis) {
        if (typeof window.speechSynthesis.getVoices === 'function') {
          window.speechSynthesis.getVoices();
        }
        if (window.speechSynthesis.paused && typeof window.speechSynthesis.resume === 'function') {
          window.speechSynthesis.resume();
        }
      }
    } catch (e) {}
  }

  function setupAudioUnlockListeners() {
    const unlockHandler = () => {
      unlockAudio();
      ['click', 'pointerdown', 'keydown', 'touchstart'].forEach(evt => {
        window.removeEventListener(evt, unlockHandler, { capture: true });
      });
    };
    ['click', 'pointerdown', 'keydown', 'touchstart'].forEach(evt => {
      window.addEventListener(evt, unlockHandler, { capture: true, once: true });
    });
  }

  function scoreVoiceNaturalness(voice) {
    if (!voice) return -1;
    const name = String(voice.name || '').toLowerCase();
    const lang = String(voice.lang || '').toLowerCase();
    const isEnIn = /^en[-_]in$/.test(lang) || name.includes('india');
    const isHiIn = /^hi[-_]in$/.test(lang);
    const isEn = /^en[-_]/.test(lang);

    if (!isEnIn && !isHiIn && !isEn) return -1;

    // Strictly prioritize Indian accent voices (en-IN first, then hi-IN) over US/UK English
    let score = isEnIn ? 1000 : (isHiIn ? 700 : 100);
    if (name.includes('natural') || name.includes('neural') || name.includes('online')) score += 80;
    if (name.includes('google')) score += 60;
    if (
      name.includes('neerja') ||
      name.includes('swara') ||
      name.includes('prabhat') ||
      name.includes('veena') ||
      name.includes('rishi') ||
      name.includes('heera')
    ) {
      score += 40;
    }
    if (voice.localService === false) score += 20;
    return score;
  }

  function selectPreferredVoice() {
    try {
      if (typeof window.speechSynthesis !== 'object' || typeof window.speechSynthesis.getVoices !== 'function') {
        return null;
      }
      const voices = window.speechSynthesis.getVoices() || [];
      if (!voices.length) return null;
      const ranked = voices
        .filter(v => scoreVoiceNaturalness(v) > 0)
        .sort((a, b) => scoreVoiceNaturalness(b) - scoreVoiceNaturalness(a));
      return ranked[0] || voices[0] || null;
    } catch (e) {
      return null;
    }
  }

  function buildActivityVoiceMessage(evtType, data = {}) {
    const action = String(data.action || '').toLowerCase();
    const staffName = String(data.staffName || 'Staff Member').trim();
    const rawCustomer = String(data.customerName || '').trim();
    const hasCustomer = Boolean(rawCustomer && rawCustomer.toLowerCase() !== 'customer');

    if (evtType === 'DAILY_CLEAN_CHANGED') {
      if (action === 'completed' || action === 'recorded') {
        return hasCustomer
          ? `${rawCustomer}'s car has been cleaned, by ${staffName}.`
          : `Car cleaning has been completed, by ${staffName}.`;
      }
      if (action === 'car_not_present' || action === 'customer_absent') {
        return hasCustomer
          ? `${rawCustomer}'s car was not present, reported by ${staffName}.`
          : `Car not present, reported by ${staffName}.`;
      }
      if (action === 'updated') {
        const statusLabel = String(data.status || 'updated').replace(/_/g, ' ');
        return hasCustomer
          ? `Cleaning status for ${rawCustomer} updated to ${statusLabel}, by ${staffName}.`
          : `Cleaning record updated to ${statusLabel}, by ${staffName}.`;
      }
      return '';
    }

    if (evtType === 'SPECIAL_JOB_CHANGED') {
      const svcName = String(data.serviceName || 'Special Job').trim();
      const reasonPart = data.reason ? ` Reason: ${String(data.reason).trim()}.` : '';
      if (action === 'started') {
        return hasCustomer
          ? `${svcName} of ${rawCustomer} has been started, by ${staffName}.`
          : `${svcName} has been started, by ${staffName}.`;
      }
      if (action === 'completed') {
        return hasCustomer
          ? `${svcName} of ${rawCustomer} has been completed, by ${staffName}.`
          : `${svcName} has been completed, by ${staffName}.`;
      }
      if (action === 'failed' || action === 'unable_to_complete' || action === 'no_show') {
        return hasCustomer
          ? `${svcName} of ${rawCustomer} could not be completed, by ${staffName}.${reasonPart}`
          : `${svcName} could not be completed, by ${staffName}.${reasonPart}`;
      }
      if (action === 'cancelled') {
        return hasCustomer
          ? `${svcName} of ${rawCustomer} has been cancelled.${reasonPart}`
          : `${svcName} has been cancelled.${reasonPart}`;
      }
      return '';
    }

    return '';
  }

  function speakNotification(text, eventId) {
    if (soundMuted) return false;
    const message = String(text || '').trim();
    if (!message) {
      playNotificationChime(eventId);
      return false;
    }

    const now = Date.now();
    try {
      const lastSoundStr = localStorage.getItem(STORAGE_KEY_LAST_SOUND);
      if (lastSoundStr) {
        const lastSound = JSON.parse(lastSoundStr);
        if (lastSound && lastSound.eventId && lastSound.eventId === eventId && (now - lastSound.time < 5000)) {
          return false;
        }
      }
    } catch (e) {}

    if (
      typeof window.speechSynthesis !== 'object' ||
      !window.speechSynthesis ||
      typeof window.SpeechSynthesisUtterance !== 'function'
    ) {
      playNotificationChime(eventId);
      return false;
    }

    try {
      const synth = window.speechSynthesis;
      if (synth.paused && typeof synth.resume === 'function') {
        synth.resume();
      }
      // Prevent unbounded speech backlog during bursts
      if (synth.pending && synth.speaking) {
        synth.cancel();
      }

      const utterance = new window.SpeechSynthesisUtterance(message);
      const voice = selectPreferredVoice();
      if (voice) {
        utterance.voice = voice;
        utterance.lang = voice.lang || 'en-IN';
      } else {
        utterance.lang = 'en-IN';
      }
      utterance.rate = 0.85;
      utterance.pitch = 1.0;
      utterance.volume = 1.0;

      utterance.onerror = (err) => {
        const errCode = err && err.error ? err.error : '';
        if (errCode !== 'canceled' && errCode !== 'interrupted') {
          console.warn('[Realtime Alert] Voice synthesis error:', errCode || err);
        }
      };

      synth.speak(utterance);
      lastSoundTime = now;

      if (alertBroadcastChannel) {
        alertBroadcastChannel.postMessage({ type: 'SOUND_PLAYED', eventId, time: now });
      }
      try {
        localStorage.setItem(STORAGE_KEY_LAST_SOUND, JSON.stringify({ eventId, time: now }));
      } catch (e) {}

      return true;
    } catch (err) {
      console.warn('[Realtime Alert] Voice playback error:', err.message);
      playNotificationChime(eventId);
      return false;
    }
  }

  function playNotificationChime(eventId) {
    if (soundMuted) return;

    const now = Date.now();
    if (now - lastSoundTime < 800) return;

    try {
      const lastSoundStr = localStorage.getItem(STORAGE_KEY_LAST_SOUND);
      if (lastSoundStr) {
        const lastSound = JSON.parse(lastSoundStr);
        if (lastSound && lastSound.eventId === eventId && (now - lastSound.time < 5000)) {
          return;
        }
      }
    } catch (e) {}

    unlockAudio();
    if (!audioCtx) return;

    try {
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }

      const startTime = audioCtx.currentTime;
      const osc1 = audioCtx.createOscillator();
      const osc2 = audioCtx.createOscillator();
      const gain1 = audioCtx.createGain();
      const gain2 = audioCtx.createGain();
      const masterGain = audioCtx.createGain();

      masterGain.gain.setValueAtTime(0.22, startTime);
      masterGain.connect(audioCtx.destination);

      // Tone 1: D5 (587.33Hz), smooth sine
      osc1.type = 'sine';
      osc1.frequency.setValueAtTime(587.33, startTime);
      gain1.gain.setValueAtTime(0.001, startTime);
      gain1.gain.exponentialRampToValueAtTime(0.7, startTime + 0.02);
      gain1.gain.exponentialRampToValueAtTime(0.001, startTime + 0.16);
      osc1.connect(gain1);
      gain1.connect(masterGain);
      osc1.start(startTime);
      osc1.stop(startTime + 0.18);

      // Tone 2: A5 (880.00Hz), smooth crescendo
      osc2.type = 'sine';
      osc2.frequency.setValueAtTime(880.00, startTime + 0.10);
      gain2.gain.setValueAtTime(0.001, startTime + 0.10);
      gain2.gain.exponentialRampToValueAtTime(0.9, startTime + 0.13);
      gain2.gain.exponentialRampToValueAtTime(0.001, startTime + 0.38);
      osc2.connect(gain2);
      gain2.connect(masterGain);
      osc2.start(startTime + 0.10);
      osc2.stop(startTime + 0.40);

      lastSoundTime = now;

      if (alertBroadcastChannel) {
        alertBroadcastChannel.postMessage({ type: 'SOUND_PLAYED', eventId, time: now });
      }
      try {
        localStorage.setItem(STORAGE_KEY_LAST_SOUND, JSON.stringify({ eventId, time: now }));
      } catch (e) {}
    } catch (err) {
      console.warn('[Realtime Alert] Sound playback error:', err.message);
    }
  }

  function updateSoundToggleUI() {
    const btn = document.getElementById('v2SoundToggleBtn');
    const icon = document.getElementById('v2SoundToggleIcon');
    if (!btn || !icon) return;

    if (soundMuted) {
      icon.textContent = 'volume_off';
      btn.setAttribute('aria-label', 'Unmute notification sounds');
      btn.title = 'Notification sounds: Muted (Click to unmute)';
      btn.classList.add('is-muted');
    } else {
      icon.textContent = 'volume_up';
      btn.setAttribute('aria-label', 'Mute notification sounds');
      btn.title = 'Notification sounds: On (Click to mute)';
      btn.classList.remove('is-muted');
    }
  }

  function toggleSoundMute() {
    soundMuted = !soundMuted;
    try {
      localStorage.setItem(STORAGE_KEY_SOUND_MUTED, String(soundMuted));
    } catch (e) {}
    updateSoundToggleUI();
    if (soundMuted) {
      try {
        if (typeof window.speechSynthesis === 'object' && window.speechSynthesis && typeof window.speechSynthesis.cancel === 'function') {
          window.speechSynthesis.cancel();
        }
      } catch (e) {}
    } else {
      unlockAudio();
    }
    if (alertBroadcastChannel) {
      alertBroadcastChannel.postMessage({ type: 'MUTE_TOGGLED', muted: soundMuted });
    }
    if (window.CWP_ADMIN_V2.toast) {
      window.CWP_ADMIN_V2.toast.show(
        soundMuted ? 'Notification sounds muted.' : 'Notification sounds enabled.',
        'info',
        2000
      );
    }
  }

  function updateSidebarAlertUI(tab) {
    if (tab === 'cleanReports') {
      const btn = document.getElementById('v2NavBtnCleanReports');
      const badge = document.getElementById('v2AlertCleanReports');
      const count = activityState.cleanReportsUnread;
      if (btn) {
        btn.classList.toggle('has-unread-activity', count > 0);
      }
      if (badge) {
        if (count > 0) {
          badge.textContent = count > 99 ? '99+' : String(count);
          badge.hidden = false;
        } else {
          badge.textContent = '0';
          badge.hidden = true;
        }
      }
    } else if (tab === 'specialJobs') {
      const btn = document.getElementById('v2NavBtnSpecialJobs');
      const badge = document.getElementById('v2AlertSpecialJobs');
      const count = activityState.specialJobsUnread;
      if (btn) {
        btn.classList.toggle('has-unread-activity', count > 0);
      }
      if (badge) {
        if (count > 0) {
          badge.textContent = count > 99 ? '99+' : String(count);
          badge.hidden = false;
        } else {
          badge.textContent = '0';
          badge.hidden = true;
        }
      }
    }
  }

  function incrementTabAttention(tab) {
    if (tab === 'cleanReports') {
      activityState.cleanReportsUnread++;
      updateSidebarAlertUI('cleanReports');
    } else if (tab === 'specialJobs') {
      activityState.specialJobsUnread++;
      updateSidebarAlertUI('specialJobs');
    }
  }

  function clearTabAttention(tab, opts = {}) {
    if (tab === 'cleanReports') {
      if (activityState.cleanReportsUnread > 0) {
        activityState.cleanReportsUnread = 0;
        updateSidebarAlertUI('cleanReports');
        if (!opts.fromBroadcast) {
          if (alertBroadcastChannel) {
            alertBroadcastChannel.postMessage({ type: 'ACK_TAB', tab: 'cleanReports' });
          }
          try {
            localStorage.setItem('cwp_admin_ack_tab', JSON.stringify({ tab: 'cleanReports', time: Date.now() }));
          } catch (e) {}
        }
      }
    } else if (tab === 'specialJobs') {
      if (activityState.specialJobsUnread > 0) {
        activityState.specialJobsUnread = 0;
        updateSidebarAlertUI('specialJobs');
        if (!opts.fromBroadcast) {
          if (alertBroadcastChannel) {
            alertBroadcastChannel.postMessage({ type: 'ACK_TAB', tab: 'specialJobs' });
          }
          try {
            localStorage.setItem('cwp_admin_ack_tab', JSON.stringify({ tab: 'specialJobs', time: Date.now() }));
          } catch (e) {}
        }
      }
    }
  }

  function handleRealtimeActivityAlert(evtType, data = {}) {
    if (!data) return;
    if (data.idempotent === true || data.isReplay === true) return;

    const eventId = data.eventId || `evt_${data.recordId || data.reportId || data.jobId || Date.now()}_${data.action || ''}`;
    if (processedEventIds.has(eventId)) {
      return;
    }
    processedEventIds.add(eventId);
    if (processedEventIds.size > 200) {
      const first = processedEventIds.values().next().value;
      processedEventIds.delete(first);
    }

    const action = String(data.action || '').toLowerCase();
    const staffName = data.staffName || 'Staff Member';
    const customerName = data.customerName || '';
    const vehicleNumber = data.vehicleNumber || '';
    const timeText = data.timestamp ? formatIstTime(data.timestamp) : formatIstTime(new Date());

    let isQualifying = false;
    let toastTitle = '';
    let actionText = '';
    let actionLabel = '';
    let categoryLabel = '';
    let targetTab = '';
    let iconName = '';

    if (evtType === 'DAILY_CLEAN_CHANGED') {
      targetTab = 'cleanReports';
      categoryLabel = 'Daily Cleaning';
      iconName = 'directions_car';

      if (action === 'completed' || action === 'recorded') {
        isQualifying = true;
        toastTitle = 'Daily Cleaning Completed';
        actionText = `${staffName} completed cleaning.`;
        actionLabel = 'Completed';
      } else if (action === 'car_not_present' || action === 'customer_absent') {
        isQualifying = true;
        toastTitle = 'Daily Cleaning Exception';
        actionText = `${staffName} reported car not present.`;
        actionLabel = 'Car Not Present';
      } else if (action === 'updated') {
        isQualifying = true;
        toastTitle = 'Daily Clean Status Updated';
        actionText = `${staffName} updated cleaning record status.`;
        actionLabel = data.status || 'Updated';
      }
    } else if (evtType === 'SPECIAL_JOB_CHANGED') {
      targetTab = 'specialJobs';
      categoryLabel = 'Other Cleaning';
      iconName = 'solar_power';
      const svcName = data.serviceName || 'Special Job';

      if (action === 'started') {
        isQualifying = true;
        toastTitle = 'Other Cleaning Started';
        actionText = `${staffName} started ${svcName}.`;
        actionLabel = 'In Progress';
      } else if (action === 'completed') {
        isQualifying = true;
        toastTitle = 'Other Cleaning Completed';
        actionText = `${staffName} completed ${svcName}.`;
        actionLabel = 'Completed';
      } else if (action === 'failed' || action === 'unable_to_complete' || action === 'no_show') {
        isQualifying = true;
        toastTitle = 'Other Cleaning Issue';
        actionText = `${staffName} reported job unable to complete${data.reason ? ': ' + data.reason : '.'}`;
        actionLabel = 'Failed / Exception';
      } else if (action === 'cancelled') {
        isQualifying = true;
        toastTitle = 'Other Cleaning Cancelled';
        actionText = `Job was cancelled${data.reason ? ': ' + data.reason : '.'}`;
        actionLabel = 'Cancelled';
      }
    }

    if (!isQualifying) return;

    // 1. Voice Notification (falls back to chime if speechSynthesis is unavailable)
    const voiceMessage = buildActivityVoiceMessage(evtType, data);
    speakNotification(voiceMessage, eventId);

    // 2. Persistent Sidebar Attention (Glow + Unread Count)
    const currentTab = window.CWP_ADMIN_V2.shell && typeof window.CWP_ADMIN_V2.shell.getActiveTab === 'function'
      ? window.CWP_ADMIN_V2.shell.getActiveTab()
      : null;

    if (targetTab !== currentTab) {
      incrementTabAttention(targetTab);
    }

    // 3. Live Toast Notification
    if (window.CWP_ADMIN_V2.toast && typeof window.CWP_ADMIN_V2.toast.showActivity === 'function') {
      window.CWP_ADMIN_V2.toast.showActivity({
        title: toastTitle,
        actionText: actionText,
        actionLabel: actionLabel,
        categoryLabel: categoryLabel,
        customerName: customerName,
        vehicleNumber: vehicleNumber,
        serviceName: data.serviceName || (evtType === 'DAILY_CLEAN_CHANGED' ? 'Daily Car Cleaning' : 'Other Cleaning'),
        timeText: timeText,
        icon: iconName,
        targetTab: targetTab,
        onNavigate: () => {
          if (window.CWP_ADMIN_V2.shell && typeof window.CWP_ADMIN_V2.shell.navigateTo === 'function') {
            window.CWP_ADMIN_V2.shell.navigateTo(targetTab);
          }
        }
      }, { duration: 7000 });
    }
  }

  async function refreshNotificationFeed() {
    const api = window.CWP_ADMIN_V2.api;
    const auth = window.CWP_ADMIN_V2.auth;
    if (!api || !auth || !auth.getToken()) return;

    state.feedError = null;
    try {
      let user = typeof auth.getUser === 'function' ? auth.getUser() : null;
      if ((!user || !user.storageMode) && typeof auth.checkSession === 'function' && !auditLogsUnsupported) {
        const sessCheck = await auth.checkSession();
        if (sessCheck && sessCheck.expired) return;
        user = typeof auth.getUser === 'function' ? auth.getUser() : user;
      }
      const canQueryAuditLogs = !auditLogsUnsupported && !(user && user.storageMode === 'local');

      const items = [];
      const [auditRes, cleanRes, jobsRes, leadsRes] = await Promise.allSettled([
        canQueryAuditLogs ? api.request('getAuditLogs', { limit: 15 }) : Promise.resolve(null),
        state.snapshots.cleanReports ? Promise.resolve(state.snapshots.cleanReports) : api.request('getDailyCleanReports', {}),
        state.snapshots.specialJobs ? Promise.resolve({ jobs: state.snapshots.specialJobs }) : api.request('getSpecialJobs', {}),
        state.snapshots.leads ? Promise.resolve(state.snapshots.leads) : api.request('getLeads', {})
      ]);

      if (auditRes.status === 'rejected') {
        const errObj = auditRes.reason || {};
        const msg = String(errObj.message || '');
        if (errObj.status === 400 || msg.includes('DATABASE_URL')) {
          auditLogsUnsupported = true;
        }
      }

      if (auditRes.status === 'fulfilled' && auditRes.value && Array.isArray(auditRes.value.logs)) {
        state.snapshots.auditLogs = auditRes.value.logs;
        auditRes.value.logs.slice(0, 12).forEach(log => {
          const formatted = formatAuditLogNotification(log);
          items.push({
            id: `audit_${log.id || log.created_at || Math.random()}`,
            source: 'Audit',
            category: formatted.category,
            title: formatted.title,
            subtitle: formatted.subtitle,
            tab: formatted.tab,
            icon: formatted.icon,
            timestamp: log.created_at || log.timestamp || ''
          });
        });
      }

      if (cleanRes.status === 'fulfilled' && cleanRes.value && cleanRes.value.summary) {
        const sum = cleanRes.value.summary;
        if (sum.withoutPhotoCount > 0) {
          items.push({
            id: `clean_nophoto_${sum.withoutPhotoCount}`,
            source: 'Daily Clean',
            category: 'operations',
            title: `${sum.withoutPhotoCount} clean report(s) without proof photo`,
            subtitle: `${sum.totalCleaned || 0} cleaned today • ${sum.photoRate || 0}% photo rate`,
            tab: 'cleanReports',
            icon: 'photo_camera',
            timestamp: sum.latestPunchTime || new Date().toISOString()
          });
        }
      }

      if (jobsRes.status === 'fulfilled' && jobsRes.value) {
        const jobs = Array.isArray(jobsRes.value.jobs) ? jobsRes.value.jobs : [];
        const unassigned = jobs.filter(j => !j.staffId && !j.staff_id && String(j.status || '').toLowerCase() === 'pending');
        unassigned.forEach(job => {
          const bookingId = String(job.id || job.jobId || job.job_id || '').trim();
          if (!bookingId) return;
          items.push({
            id: `booking_unassigned_${bookingId}`,
            bookingId,
            source: 'Bookings',
            category: 'bookings_leads',
            title: `Unassigned booking · ${job.customerName || job.customer_name || bookingId}`,
            subtitle: `${job.serviceType || job.service_type || 'Special job'} • Assign staff to schedule`,
            tab: 'serviceAssign',
            icon: 'solar_power',
            timestamp: job.createdAt || job.created_at || job.scheduledDate || job.scheduled_date || ''
          });
        });
      }

      if (leadsRes.status === 'fulfilled' && Array.isArray(leadsRes.value) && leadsRes.value.length > 0) {
        items.push({
          id: `leads_total_${leadsRes.value.length}`,
          source: 'Leads',
          category: 'bookings_leads',
          title: `${leadsRes.value.length} active lead(s) in pipeline`,
          subtitle: 'Review and convert leads in Leads tab',
          tab: 'leads',
          icon: 'contact_mail',
          timestamp: new Date().toISOString()
        });
      }

      if (Array.isArray(state.snapshots.customers) && state.snapshots.customers.length > 0) {
        const pendingPlateRegex = /^PENDING(?:[-_\s]?[A-Z0-9]+)?$/i;
        const pendingPlateCustomers = state.snapshots.customers.filter(c => {
          const vehs = Array.isArray(c.vehicles) ? c.vehicles : [];
          if (vehs.some(v => pendingPlateRegex.test(String(v.registration_no || v.plateNumber || '').trim()))) {
            return true;
          }
          return pendingPlateRegex.test(String(c.vehicle || '').trim());
        });
        if (pendingPlateCustomers.length > 0) {
          const namesPreview = pendingPlateCustomers
            .slice(0, 3)
            .map(c => c.customerName || c.name || 'Customer')
            .join(', ');
          const extraCount = pendingPlateCustomers.length > 3 ? ` +${pendingPlateCustomers.length - 3} more` : '';
          items.push({
            id: `pending_plates_${pendingPlateCustomers.length}`,
            source: 'Vehicles',
            category: 'customers_admin',
            title: `${pendingPlateCustomers.length} customer${pendingPlateCustomers.length > 1 ? 's' : ''} with Plate Pending`,
            subtitle: `${namesPreview}${extraCount} • Fill registration number once received`,
            tab: 'customers',
            icon: 'pending_actions',
            timestamp: new Date().toISOString()
          });
        }
      }

      state.liveFeedItems = items;
      recomputeUnreadCount();
      renderDrawerContent();
    } catch (err) {
      state.feedError = err.message || 'Unable to load notifications.';
      renderDrawerContent();
    }
  }

  function getCombinedNotifications() {
    const combined = state.sseEvents.concat(state.liveFeedItems);
    return combined.map(item => ({
      ...item,
      category: item.category || classifyNotificationCategory(item.tab, item.source)
    }));
  }

  function recomputeUnreadCount() {
    const combined = getCombinedNotifications();
    state.unreadCount = combined.filter(item => !state.readIds.has(item.id)).length;
    const badgeEl = document.getElementById('v2NotifUnreadBadge');
    if (badgeEl) {
      if (state.unreadCount > 0) {
        badgeEl.textContent = state.unreadCount > 99 ? '99+' : String(state.unreadCount);
        badgeEl.hidden = false;
      } else {
        badgeEl.textContent = '0';
        badgeEl.hidden = true;
      }
    }
    const unreadFilterLabel = document.getElementById('v2NotifUnreadFilterLabel');
    if (unreadFilterLabel) {
      unreadFilterLabel.textContent = state.unreadCount > 0 ? `Unread (${state.unreadCount})` : 'Unread';
    }
  }

  function markItemRead(notifId, isRead = true) {
    if (!notifId) return;
    if (isRead) state.readIds.add(notifId);
    else state.readIds.delete(notifId);
    persistReadIds(state.readIds);
    recomputeUnreadCount();
    renderDrawerContent();
  }

  function markAllRead() {
    getCombinedNotifications().forEach(item => state.readIds.add(item.id));
    persistReadIds(state.readIds);
    recomputeUnreadCount();
    renderDrawerContent();
  }

  function updateCategoryTabsUI(allItems) {
    const tabsEl = document.getElementById('v2NotifCategoryTabs');
    if (!tabsEl) return;

    const counts = { all: 0, operations: 0, bookings_leads: 0, customers_admin: 0 };
    allItems.forEach(item => {
      if (state.unreadOnly && state.readIds.has(item.id)) return;
      counts.all++;
      if (counts[item.category] !== undefined) counts[item.category]++;
    });

    tabsEl.querySelectorAll('.cwp-v2-notif-cat-tab').forEach(btn => {
      const cat = btn.getAttribute('data-notif-cat') || 'all';
      const activeCat = cat === state.activeCategory;
      btn.classList.toggle('is-active', activeCat);
      btn.setAttribute('aria-selected', activeCat ? 'true' : 'false');

      const baseLabel = cat === 'all'
        ? 'All'
        : (NOTIF_CATEGORY_META[cat] ? NOTIF_CATEGORY_META[cat].label : cat);
      const c = counts[cat] || 0;
      btn.innerHTML = `${baseLabel} <span class="cwp-v2-notif-cat-count">${c}</span>`;
    });

    const unreadBtn = document.getElementById('v2NotifUnreadFilterBtn');
    if (unreadBtn) {
      unreadBtn.classList.toggle('is-filter-active', state.unreadOnly);
      unreadBtn.setAttribute('aria-pressed', state.unreadOnly ? 'true' : 'false');
    }
  }

  function renderDrawerContent() {
    const listEl = document.getElementById('v2NotificationsList');
    if (!listEl) return;
    const ui = window.CWP_ADMIN_V2.ui;
    const esc = ui ? ui.escapeHtml : (v => String(v || ''));

    if (state.feedError) {
      if (ui) {
        ui.renderErrorState(listEl, {
          title: 'Notification sync error',
          message: state.feedError,
          onRetry: () => syncNow()
        });
      }
      return;
    }

    const allItems = getCombinedNotifications();
    updateCategoryTabsUI(allItems);

    const filteredItems = allItems.filter(item => {
      if (state.activeCategory !== 'all' && item.category !== state.activeCategory) return false;
      if (state.unreadOnly && state.readIds.has(item.id)) return false;
      return true;
    });

    if (filteredItems.length === 0) {
      if (ui) {
        ui.renderEmptyState(listEl, {
          icon: state.unreadOnly ? 'mark_email_read' : 'notifications_none',
          title: state.unreadOnly ? 'No unread notifications' : 'All caught up',
          description: state.unreadOnly
            ? 'All notifications in this category have been read.'
            : 'Live SSE operational events and audit alerts will appear here.'
        });
      }
      return;
    }

    listEl.innerHTML = filteredItems.map(item => {
      const unread = !state.readIds.has(item.id);
      const dateTimeLabel = item.timestamp ? formatIstDateTime(item.timestamp) : (item.source || 'Live');
      const catMeta = NOTIF_CATEGORY_META[item.category] || NOTIF_CATEGORY_META.customers_admin;
      return `
        <div role="button" tabindex="0" class="cwp-v2-notif-item${unread ? ' is-unread' : ''}" data-notif-id="${esc(item.id)}" data-notif-tab="${esc(item.tab)}"${item.bookingId ? ` data-notif-booking-id="${esc(item.bookingId)}"` : ''}>
          <span class="cwp-v2-notif-icon-wrap" aria-hidden="true">
            <span class="material-symbols-outlined" style="font-size:18px;">${esc(item.icon || 'notifications')}</span>
          </span>
          <div style="flex:1; min-width:0;">
            <div style="display:flex; justify-content:space-between; gap:8px; align-items:flex-start;">
              <strong style="font-size:13px; line-height:1.35; font-weight:${unread ? '650' : '500'}; color:var(--cwp-v2-sys-on-surface);">${esc(item.title)}</strong>
              <button type="button" class="cwp-v2-notif-read-toggle" data-notif-toggle-read="${esc(item.id)}" data-is-unread="${unread ? 'true' : 'false'}" title="${unread ? 'Mark as read' : 'Mark as unread'}" aria-label="${unread ? 'Mark as read' : 'Mark as unread'}">
                <span class="material-symbols-outlined" aria-hidden="true" style="font-size:16px;">${unread ? 'mark_email_read' : 'mark_email_unread'}</span>
              </button>
            </div>
            <div style="font-size:12px; color:var(--cwp-v2-sys-on-surface-variant); margin-top:2px; line-height:1.35;">${esc(item.subtitle)}</div>
            <div class="cwp-v2-notif-meta">
              <span class="cwp-v2-notif-pill ${esc(catMeta.pillClass)}">${esc(catMeta.label)}</span>
              <span style="font-size:10.5px; color:var(--cwp-v2-sys-on-surface-muted); white-space:nowrap;">${esc(dateTimeLabel)}</span>
            </div>
          </div>
        </div>
      `;
    }).join('');
  }

  let viewRefreshTimer = null;
  function scheduleActiveViewRefresh(evtType) {
    if (viewRefreshTimer) clearTimeout(viewRefreshTimer);
    viewRefreshTimer = setTimeout(() => {
      const isActive = (id) => document.getElementById(id)?.classList.contains('is-active');
      try {
        if ((evtType === 'SPECIAL_JOB_CHANGED' || evtType === 'CUSTOMERS_CHANGED') && isActive('v2View_serviceAssign')) {
          window.CWP_ADMIN_V2.bookings?.loadData?.();
        }
        if (evtType === 'SPECIAL_JOB_CHANGED' && isActive('v2View_specialJobs')) {
          window.CWP_ADMIN_V2.specialJobs?.loadData?.();
        }
        if ((evtType === 'DAILY_CLEAN_CHANGED' || evtType === 'CUSTOMER_ASSIGNMENT_CHANGED') && isActive('v2View_cleanReports')) {
          window.CWP_ADMIN_V2.cleanReports?.loadData?.();
        }
        if ((evtType === 'CUSTOMERS_CHANGED' || evtType === 'CUSTOMER_ASSIGNMENT_CHANGED') && isActive('v2View_records')) {
          window.CWP_ADMIN_V2.customers?.loadData?.(true);
        }
        if ((evtType === 'CUSTOMER_ASSIGNMENT_CHANGED' || evtType === 'CUSTOMERS_CHANGED') && isActive('v2View_jobAssignment')) {
          window.CWP_ADMIN_V2.assignJobs?.loadData?.();
        }
      } catch (_e) {}
    }, 450);
  }

  function connectSse() {
    if (!active) return;
    const auth = window.CWP_ADMIN_V2.auth;
    const token = auth ? auth.getToken() : '';
    if (!token) {
      state.sseStatus = 'offline';
      updateSsePillUI();
      return;
    }

    if (typeof window.EventSource !== 'function') {
      state.sseStatus = 'offline';
      updateSsePillUI();
      return;
    }

    if (sseSource) {
      try { sseSource.close(); } catch (e) {}
      sseSource = null;
    }

    try {
      const url = '/api/admin-realtime-stream';
      sseSource = new window.EventSource(url, { withCredentials: true });

      sseSource.onopen = () => {
        state.sseStatus = 'live';
        state.lastSyncAt = new Date();
        updateSsePillUI();
      };

      sseSource.onmessage = (event) => {
        if (!event || !event.data) return;
        let msg = null;
        try {
          msg = JSON.parse(event.data);
        } catch (e) {
          return;
        }
        if (!msg || !msg.type) return;

        state.lastSyncAt = new Date();
        if (msg.type === 'CONNECTED') {
          state.sseStatus = 'live';
          updateSsePillUI();
          return;
        }
        if (msg.type === 'PING') {
          state.sseStatus = 'live';
          updateSsePillUI();
          return;
        }

        if (
          msg.type === 'CUSTOMERS_CHANGED' ||
          msg.type === 'DAILY_CLEAN_CHANGED' ||
          msg.type === 'SPECIAL_JOB_CHANGED' ||
          msg.type === 'CUSTOMER_ASSIGNMENT_CHANGED'
        ) {
          if (window.CWP_ADMIN_V2.search && (msg.type === 'CUSTOMERS_CHANGED' || msg.type === 'SPECIAL_JOB_CHANGED')) {
            window.CWP_ADMIN_V2.search.invalidateCache();
          }
          pushSseEventItem(msg.type, msg.data || {});
          scheduleBadgeRefresh();
          scheduleActiveViewRefresh(msg.type);
          updateSsePillUI();
          handleRealtimeActivityAlert(msg.type, msg.data || {});
        }
      };

      sseSource.onerror = () => {
        if (sseSource) {
          try { sseSource.close(); } catch (e) {}
          sseSource = null;
        }
        if (!active || !auth.getToken()) {
          state.sseStatus = 'offline';
          updateSsePillUI();
          return;
        }
        state.sseStatus = 'reconnecting';
        updateSsePillUI();
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = setTimeout(() => {
          if (active) connectSse();
        }, 5000);
      };
    } catch (err) {
      state.sseStatus = 'offline';
      updateSsePillUI();
    }
  }

  const BADGE_POLL_INTERVAL_MS = 15000;

  function scheduleNextPulse() {
    if (pulseTimer) {
      clearTimeout(pulseTimer);
      pulseTimer = null;
    }
    if (!active) return;
    pulseTimer = setTimeout(async () => {
      pulseTimer = null;
      if (!active) return;
      if (document.visibilityState === 'visible' && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
        try {
          await refreshBadges();
        } catch (_) {}
      }
      scheduleNextPulse();
    }, BADGE_POLL_INTERVAL_MS);
  }

  async function syncNow() {
    await refreshBadges().catch(() => {});
    await refreshNotificationFeed().catch(() => {});
  }

  function start() {
    active = true;
    connectSse();
    syncNow().catch(() => {}).finally(() => {
      scheduleNextPulse();
    });
  }

  function stop() {
    active = false;
    auditLogsUnsupported = false;
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    if (pulseTimer) {
      clearTimeout(pulseTimer);
      pulseTimer = null;
    }
    if (badgeDebounceTimer) {
      clearTimeout(badgeDebounceTimer);
      badgeDebounceTimer = null;
    }
    if (sseSource) {
      try { sseSource.close(); } catch (e) {}
      sseSource = null;
    }
    state.sseStatus = 'offline';
    state.sseEvents = [];
    state.liveFeedItems = [];
    state.readIds.clear();
    recomputeUnreadCount();
    updateSsePillUI();
  }

  function openDrawer(triggerEl) {
    renderDrawerContent();
    if (window.CWP_ADMIN_V2.overlay) {
      window.CWP_ADMIN_V2.overlay.open('v2NotificationsDrawer', {
        triggerEl: triggerEl || document.getElementById('v2NotificationsBtn')
      });
    }
    refreshNotificationFeed().catch(() => {});
  }

  function init() {
    if (initialized) return;
    initialized = true;

    const notifBtn = document.getElementById('v2NotificationsBtn');
    const markAllBtn = document.getElementById('v2NotifMarkAllReadBtn');
    const unreadFilterBtn = document.getElementById('v2NotifUnreadFilterBtn');
    const catTabsEl = document.getElementById('v2NotifCategoryTabs');
    const drawerRefreshBtn = document.getElementById('v2NotifRefreshBtn');
    const listEl = document.getElementById('v2NotificationsList');
    const ssePill = document.getElementById('v2SseStatusPill');
    const syncPopover = document.getElementById('v2SyncPopover');
    const syncNowBtn = document.getElementById('v2SyncNowBtn');

    if (notifBtn) {
      notifBtn.addEventListener('click', () => openDrawer(notifBtn));
    }

    if (markAllBtn) {
      markAllBtn.addEventListener('click', markAllRead);
    }

    if (unreadFilterBtn) {
      unreadFilterBtn.addEventListener('click', () => {
        state.unreadOnly = !state.unreadOnly;
        renderDrawerContent();
      });
    }

    if (catTabsEl) {
      catTabsEl.addEventListener('click', (e) => {
        const tabBtn = e.target.closest('.cwp-v2-notif-cat-tab');
        if (!tabBtn) return;
        const nextCat = tabBtn.getAttribute('data-notif-cat') || 'all';
        if (state.activeCategory !== nextCat) {
          state.activeCategory = nextCat;
          renderDrawerContent();
        }
      });
    }

    if (drawerRefreshBtn) {
      drawerRefreshBtn.addEventListener('click', () => {
        const api = window.CWP_ADMIN_V2.api;
        if (api) api.withLoadingButton(drawerRefreshBtn, syncNow);
        else syncNow();
      });
    }

    function activateNotificationCard(btn) {
      const notifId = btn.getAttribute('data-notif-id');
      const targetTab = btn.getAttribute('data-notif-tab');
      const bookingId = btn.getAttribute('data-notif-booking-id');
      if (notifId) {
        markItemRead(notifId, true);
      }
      const currentTab = window.CWP_ADMIN_V2.shell && typeof window.CWP_ADMIN_V2.shell.getActiveTab === 'function'
        ? window.CWP_ADMIN_V2.shell.getActiveTab()
        : null;
      if (bookingId && targetTab === 'serviceAssign' && window.CWP_ADMIN_V2.bookings) {
        if (window.CWP_ADMIN_V2.overlay) window.CWP_ADMIN_V2.overlay.close('v2NotificationsDrawer', { skipHistoryBack: true });
        window.CWP_ADMIN_V2.bookings.navigateToBooking(bookingId);
      } else if (targetTab && window.CWP_ADMIN_V2.shell && targetTab !== currentTab) {
        if (window.CWP_ADMIN_V2.overlay) {
          window.CWP_ADMIN_V2.overlay.close('v2NotificationsDrawer', { skipHistoryBack: true });
        }
        window.CWP_ADMIN_V2.shell.navigateTo(targetTab, { replace: true });
      } else {
        if (window.CWP_ADMIN_V2.overlay) {
          window.CWP_ADMIN_V2.overlay.close('v2NotificationsDrawer');
        }
      }
    }

    if (listEl) {
      listEl.addEventListener('click', (e) => {
        const toggleBtn = e.target.closest('[data-notif-toggle-read]');
        if (toggleBtn) {
          e.stopPropagation();
          const notifId = toggleBtn.getAttribute('data-notif-toggle-read');
          const isUnread = toggleBtn.getAttribute('data-is-unread') === 'true';
          markItemRead(notifId, isUnread);
          return;
        }
        const btn = e.target.closest('.cwp-v2-notif-item');
        if (!btn) return;
        activateNotificationCard(btn);
      });

      listEl.addEventListener('keydown', (e) => {
        if (e.key !== 'Enter' && e.key !== ' ') return;
        if (e.target.closest('[data-notif-toggle-read]')) return;
        const btn = e.target.closest('.cwp-v2-notif-item');
        if (!btn) return;
        e.preventDefault();
        activateNotificationCard(btn);
      });
    }

    if (ssePill && syncPopover) {
      ssePill.addEventListener('click', (e) => {
        e.stopPropagation();
        const nextOpen = syncPopover.hidden;
        syncPopover.hidden = !nextOpen;
        ssePill.setAttribute('aria-expanded', nextOpen ? 'true' : 'false');
      });

      document.addEventListener('click', (e) => {
        if (!e.target.closest('#v2SyncPopoverWrap')) {
          syncPopover.hidden = true;
          ssePill.setAttribute('aria-expanded', 'false');
        }
      });
    }

    if (syncNowBtn) {
      syncNowBtn.addEventListener('click', () => {
        const api = window.CWP_ADMIN_V2.api;
        if (api) {
          api.withLoadingButton(syncNowBtn, syncNow).then(() => {
            if (window.CWP_ADMIN_V2.toast) {
              window.CWP_ADMIN_V2.toast.show('Live operational metrics synchronized.', 'success', 2400);
            }
          }).catch(() => {});
        } else {
          syncNow();
        }
      });
    }

    window.addEventListener('cwp-v2:tab-changed', (e) => {
      const tab = e.detail && e.detail.tab;
      if (tab === 'cleanReports' || tab === 'specialJobs') {
        clearTabAttention(tab);
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (!active || document.visibilityState !== 'visible') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
      const elapsed = state.lastSyncAt ? (Date.now() - state.lastSyncAt.getTime()) : BADGE_POLL_INTERVAL_MS;
      if (elapsed >= BADGE_POLL_INTERVAL_MS) {
        refreshBadges().catch(() => {}).finally(() => {
          scheduleNextPulse();
        });
      }
    });

    const cleanReportsNavBtn = document.getElementById('v2NavBtnCleanReports');
    if (cleanReportsNavBtn) {
      cleanReportsNavBtn.addEventListener('click', () => clearTabAttention('cleanReports'));
    }

    const specialJobsNavBtn = document.getElementById('v2NavBtnSpecialJobs');
    if (specialJobsNavBtn) {
      specialJobsNavBtn.addEventListener('click', () => clearTabAttention('specialJobs'));
    }

    const soundBtn = document.getElementById('v2SoundToggleBtn');
    if (soundBtn) {
      soundBtn.addEventListener('click', toggleSoundMute);
    }

    const pushToggleBtn = document.getElementById('v2PushToggleBtn');
    if (pushToggleBtn) {
      pushToggleBtn.addEventListener('click', async () => {
        const reg = await registerAdminServiceWorker();
        const sub = reg ? await reg.pushManager.getSubscription() : null;
        if (sub) {
          await disablePhonePush();
        } else {
          await enablePhonePush();
        }
      });
    }

    const pushTestBtn = document.getElementById('v2PushTestBtn');
    if (pushTestBtn) {
      pushTestBtn.addEventListener('click', sendTestPhonePush);
    }

    initBroadcastChannel();
    setupAudioUnlockListeners();
    updateSoundToggleUI();
    updateSidebarAlertUI('cleanReports');
    updateSidebarAlertUI('specialJobs');
    updateSsePillUI();
    syncPushSubscriptionState().catch(() => {});
  }

  window.CWP_ADMIN_V2.notifications = {
    init,
    start,
    stop,
    syncNow,
    refreshBadges,
    openDrawer,
    markAllRead,
    toggleSoundMute,
    isSoundMuted: () => soundMuted,
    playNotificationChime,
    speakNotification,
    buildActivityVoiceMessage,
    handleRealtimeActivityAlert,
    clearTabAttention,
    getActivityState: () => ({ ...activityState }),
    getState: () => ({
      sseStatus: state.sseStatus,
      lastSyncAt: state.lastSyncAt,
      unreadCount: state.unreadCount,
      snapshots: state.snapshots,
      soundMuted,
      activityState: { ...activityState }
    })
  };
})(window);

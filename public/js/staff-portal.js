/**
 * =========================================================================
 * CWP Detailers & Motors — Mobile Staff Portal (BRD v1.0)
 * public/js/staff-portal.js
 * =========================================================================
 */
(function (window, document) {
  'use strict';

  // 1. Timezone-aware date helpers (IST Asia/Kolkata)
  function getTodayIST() {
    return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
  }

  function getNowISTString() {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      dateStyle: 'medium',
      timeStyle: 'short'
    }).format(new Date());
  }

  // 2. Application State
  const state = {
    lang: localStorage.getItem('cwp_lang') || 'hi',
    theme: localStorage.getItem('cwp_theme') || 'light',
    activeStaffId: sessionStorage.getItem('cwp_last_staff_id') || localStorage.getItem('cwp_last_staff_id') || null,
    activeStaffName: '',
    staffPhone: sessionStorage.getItem('cwp_last_staff_phone') || localStorage.getItem('cwp_last_staff_phone') || '',
    token: sessionStorage.getItem('cwp_staff_token') || localStorage.getItem('cwp_staff_token') || null,
    jobs: [],
    dccJobs: [],
    otherJobs: [],
    filteredList: [],
    activeFilter: 'daily_car_cleaning',
    otherJobsSubFilter: 'all',
    searchQuery: '',
    currentJobAction: null,
    photoDraft: { before: [], after: [] },
    cameraStream: null,
    cameraFacingMode: 'environment',
    cleaningPhotoBase64: '',
    cleaningPhotoMimeType: 'image/jpeg',
    isSavingCleaningPhoto: false,
    waShareBlob: null,
    waShareFile: null,
    waSharePhotoUrl: '',
    waShareCaption: '',
    waShareJob: null,
    isSubmitting: false,
    lastHeartbeat: null,
    lastKnownGps: null,
    gpsPrewarmPromise: null
  };

  window.CWP_STAFF = { state };

  // 3. API Communication Helper
  async function apiCall(action, payload = {}) {
    const body = Object.assign({ action }, payload);
    const headers = { 'Content-Type': 'application/json' };
    if (state.token) {
      headers['Authorization'] = 'Bearer ' + state.token;
    }
    const res = await fetch('/api', {
      method: 'POST',
      headers,
      body: JSON.stringify(body)
    });
    const json = await res.json().catch(() => ({ success: false, error: 'Invalid JSON response' }));
    if (!res.ok && json.success !== false) {
      json.success = false;
      json.error = json.error || `HTTP ${res.status}`;
    }
    return json;
  }
  window.cwpStaffApiCall = apiCall;
  window.cwpGetStaffLang = () => (state && state.lang) || 'hi';

  // 4. Toast notifications
  function showToast(message, type = 'info') {
    const existing = document.getElementById('cwpStaffToast');
    if (existing) existing.remove();

    const toast = document.createElement('div');
    toast.id = 'cwpStaffToast';
    toast.className = `cwp-toast cwp-toast-${type}`;
    toast.style.cssText = 'position:fixed; bottom:70px; left:50%; transform:translateX(-50%); background:#0f172a; color:#fff; padding:10px 18px; border-radius:24px; font-size:13px; font-weight:600; z-index:99999; box-shadow:0 6px 20px rgba(0,0,0,0.3); max-width:90%; text-align:center; transition:opacity 0.2s ease;';
    toast.textContent = message;
    document.body.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      setTimeout(() => toast.remove(), 250);
    }, 3200);
  }
  window.showToast = showToast;

  // 5. Mobile validation & PIN helpers
  function normalizeIndianMobile(raw) {
    if (!raw) return '';
    let clean = String(raw).replace(/\D/g, '');
    if (clean.length > 10 && clean.startsWith('91')) clean = clean.slice(2);
    if (clean.length > 10 && clean.startsWith('0')) clean = clean.slice(1);
    return clean;
  }

  function isValidIndianMobile(phone) {
    return /^[6-9]\d{9}$/.test(phone);
  }

  function isValidPin(pin) {
    return /^\d{4,6}$/.test(pin);
  }

  // 6. Audio chime
  function playNewTaskChime() {
    try {
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, ctx.currentTime);
      osc.frequency.setValueAtTime(880.00, ctx.currentTime + 0.1);
      gain.gain.setValueAtTime(0.3, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.35);
      osc.start();
      osc.stop(ctx.currentTime + 0.35);
    } catch (_) {}
  }
  window.playNewTaskChime = playNewTaskChime;

  // 7. Password / PIN Visibility Toggle
  function togglePasswordVisibility(inputId, btn) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const isPass = input.type === 'password';
    input.type = isPass ? 'text' : 'password';
    if (btn) {
      const icon = btn.querySelector('.material-symbols-outlined') || btn;
      icon.textContent = isPass ? 'visibility_off' : 'visibility';
    }
  }
  window.togglePasswordVisibility = togglePasswordVisibility;

  // 8. Staff Authentication: PIN Login
  async function handleStaffAuthSubmit(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (state.isSubmitting) return;

    const phoneInput = document.getElementById('staffPhoneInput');
    const pinInput = document.getElementById('staffPinInput');
    const errBox = document.getElementById('staffAuthError');
    const btn = document.getElementById('btnStaffLogin');

    const phone = normalizeIndianMobile(phoneInput ? phoneInput.value : '');
    const pin = (pinInput ? pinInput.value : '').trim();

    if (!phone || !isValidIndianMobile(phone)) {
      if (errBox) {
        errBox.textContent = '❌ कृपया 10-अंकों का वैध मोबाइल नंबर दर्ज करें (6-9 से शुरू)।';
        errBox.style.display = 'block';
      }
      showToast('कृपया 10 अंकों का मोबाइल नंबर दर्ज करें', 'warning');
      if (phoneInput) phoneInput.focus();
      return;
    }

    if (!isValidPin(pin)) {
      if (errBox) {
        errBox.textContent = '❌ कृपया 4-6 अंकों का पिन दर्ज करें।';
        errBox.style.display = 'block';
      }
      showToast('पिन 4 से 6 अंकों का होना चाहिए', 'warning');
      if (pinInput) pinInput.focus();
      return;
    }

    state.isSubmitting = true;
    if (btn) btn.disabled = true;
    if (errBox) errBox.style.display = 'none';

    try {
      const devId = localStorage.getItem('cwp_device_id') || 'dev-' + Math.random().toString(36).slice(2, 10);
      localStorage.setItem('cwp_device_id', devId);

      const res = await apiCall('verifyStaffPin', { phone, pin, deviceId: devId });

      if (res && res.success) {
        state.activeStaffId = res.staffId;
        state.activeStaffName = res.staffName || 'Staff';
        state.staffPhone = phone;
        state.token = res.token || 'stf-authenticated';

        sessionStorage.setItem('cwp_last_staff_id', res.staffId);
        sessionStorage.setItem('cwp_last_staff_phone', phone);
        sessionStorage.setItem('cwp_staff_token', state.token);
        localStorage.setItem('cwp_last_staff_id', res.staffId);
        localStorage.setItem('cwp_last_staff_phone', phone);
        localStorage.setItem('cwp_staff_token', state.token);

        showStaffPortal();
        await loadStaffJobs();
        startTelemetryLoop();
        showToast(`नमस्ते ${res.staffName || ''}! लॉगिन सफल रहा।`, 'success');
      } else {
        const errorMsg = (res && res.error) ? res.error : 'गलत मोबाइल नंबर या पिन!';
        if (errBox) {
          errBox.textContent = '❌ ' + errorMsg;
          errBox.style.display = 'block';
        }
        showToast(errorMsg, 'error');
      }
    } catch (err) {
      if (errBox) {
        errBox.textContent = '❌ सर्वर कनेक्शन त्रुटि: ' + err.message;
        errBox.style.display = 'block';
      }
      showToast('लॉगिन विफल: ' + err.message, 'error');
    } finally {
      state.isSubmitting = false;
      if (btn) btn.disabled = false;
    }
  }
  window.handleStaffAuthSubmit = handleStaffAuthSubmit;

  function showStaffPortal() {
    const authGate = document.getElementById('staffAuthGate');
    const content = document.getElementById('staffContent');
    const bottomNav = document.getElementById('staffBottomNav');
    if (authGate) {
      authGate.classList.add('is-hidden');
      authGate.setAttribute('hidden', 'true');
      authGate.style.setProperty('display', 'none', 'important');
    }
    if (content) {
      content.classList.remove('is-hidden');
      content.removeAttribute('hidden');
      content.style.setProperty('display', 'block', 'important');
    }
    if (bottomNav) {
      bottomNav.style.removeProperty('display');
      bottomNav.style.display = 'flex';
    }
    updateSettingsPrefButtons();
    try { window.dispatchEvent(new CustomEvent('cwp:staff-portal-shown', { detail: { staffId: state.activeStaffId } })); } catch (_) {}
  }

  function hideStaffPortal() {
    const authGate = document.getElementById('staffAuthGate');
    const content = document.getElementById('staffContent');
    const bottomNav = document.getElementById('staffBottomNav');
    if (content) {
      content.classList.add('is-hidden');
      content.setAttribute('hidden', 'true');
      content.style.setProperty('display', 'none', 'important');
    }
    if (authGate) {
      authGate.classList.remove('is-hidden');
      authGate.removeAttribute('hidden');
      authGate.style.removeProperty('display');
      authGate.style.display = 'flex';
    }
    if (bottomNav) {
      bottomNav.style.display = 'none';
    }
    stopTelemetryLoop();
    try { window.dispatchEvent(new CustomEvent('cwp:staff-portal-hidden')); } catch (_) {}
  }

  // 9. Staff Logout
  function handleStaffLogout() {
    const modal = document.getElementById('logoutConfirmModal') || document.getElementById('logoutModal');
    if (modal) {
      modal.classList.add('is-active');
      modal.style.display = 'flex';
    } else {
      proceedLogout();
    }
  }
  window.handleStaffLogout = handleStaffLogout;

  function closeLogoutModal() {
    const modal = document.getElementById('logoutConfirmModal') || document.getElementById('logoutModal');
    if (modal) {
      modal.classList.remove('is-active');
      modal.style.display = 'none';
    }
  }
  window.closeLogoutModal = closeLogoutModal;

  async function proceedLogout() {
    closeLogoutModal();
    try {
      await apiCall('logoutStaff');
    } catch (_) {}

    sessionStorage.removeItem('cwp_last_staff_id');
    sessionStorage.removeItem('cwp_last_staff_phone');
    sessionStorage.removeItem('cwp_staff_token');
    localStorage.removeItem('cwp_last_staff_id');
    localStorage.removeItem('cwp_last_staff_phone');
    localStorage.removeItem('cwp_staff_token');

    state.activeStaffId = null;
    state.token = null;
    state.jobs = [];
    state.filteredList = [];

    hideStaffPortal();
    showToast('लॉगआउट सफल रहा।', 'info');
  }
  window.proceedLogout = proceedLogout;

  function populateStaffProfile(data) {
    if (!data) return;
    const sName = data.staffName || state.activeStaffName || 'Staff';
    const sId = data.staffId || state.activeStaffId || '';
    const sPhone = data.staffPhone || data.phone || state.staffPhone || '';
    const sPhoto = (data.photoUrl || data.staffPhotoUrl || '').trim();

    updateStaffGreeting(sName);

    const nameEl = document.getElementById('staffNameHeader');
    if (nameEl) nameEl.textContent = sName;

    const idEl = document.getElementById('staffIdHeader');
    if (idEl) {
      idEl.textContent = 'ID: ' + sId;
      idEl.style.display = sId ? 'block' : 'none';
    }

    const phoneSub = document.getElementById('staffPhoneSubtitle');
    if (phoneSub) {
      phoneSub.textContent = sPhone;
      phoneSub.style.display = sPhone ? 'block' : 'none';
    }

    const carCountBadge = document.getElementById('staffCarCount');
    if (carCountBadge) {
      const count = (state.dccJobs || []).length;
      carCountBadge.textContent = `🚗 ${count} गाड़ियां`;
    }

    const avatarImg = document.getElementById('staffAvatarImg');
    const avatarInit = document.getElementById('staffAvatarInitial');
    if (sPhoto && avatarImg) {
      avatarImg.src = sPhoto;
      avatarImg.style.display = 'block';
      if (avatarInit) avatarInit.style.display = 'none';
      avatarImg.onerror = function () {
        this.style.display = 'none';
        if (avatarInit) {
          avatarInit.textContent = sName.charAt(0).toUpperCase();
          avatarInit.style.display = 'block';
        }
      };
    } else {
      if (avatarImg) avatarImg.style.display = 'none';
      if (avatarInit) {
        avatarInit.textContent = sName.charAt(0).toUpperCase();
        avatarInit.style.display = 'block';
      }
    }

    const pCard = document.getElementById('staffPortalProfileDetailsCard');
    if (pCard) {
      pCard.style.display = 'block';
      const phoneEl = document.getElementById('staffPortalPhoneDisplay');
      if (phoneEl) phoneEl.textContent = sPhone || '-';

      const dojEl = document.getElementById('staffPortalDojDisplay');
      const dojWrap = document.getElementById('staffPortalDojWrap');
      if (data.dateOfJoining) {
        if (dojEl) dojEl.textContent = String(data.dateOfJoining).split('T')[0];
        if (dojWrap) dojWrap.style.display = 'flex';
      } else if (dojWrap) {
        dojWrap.style.display = 'none';
      }

      const offEl = document.getElementById('staffPortalWeeklyOffDisplay');
      const offWrap = document.getElementById('staffPortalWeeklyOffWrap');
      if (data.weeklyOff) {
        if (offEl) offEl.textContent = data.weeklyOff;
        if (offWrap) offWrap.style.display = 'flex';
      } else if (offWrap) {
        offWrap.style.display = 'none';
      }

      const emailEl = document.getElementById('staffPortalEmailDisplay');
      const emailWrap = document.getElementById('staffPortalEmailWrap');
      if (data.email) {
        if (emailEl) emailEl.textContent = data.email;
        if (emailWrap) emailWrap.style.display = 'flex';
      } else if (emailWrap) {
        emailWrap.style.display = 'none';
      }

      const salEl = document.getElementById('staffPortalSalaryDisplay');
      const salWrap = document.getElementById('staffPortalSalaryWrap');
      if (data.salary !== undefined && data.salary !== null && data.salary !== '') {
        salEl.textContent = '₹' + data.salary;
        if (salWrap) salWrap.style.display = 'flex';
      } else if (salWrap) {
        salWrap.style.display = 'none';
      }
    }
  }
  window.populateStaffProfile = populateStaffProfile;

  function updateStaffGreeting(name) {
    const nameEl = document.getElementById('staffHeaderName');
    if (!nameEl) return;
    const firstName = String(name || '').trim().split(/\s+/)[0] || 'Staff';
    nameEl.textContent = firstName;
  }

  function hasOtherJobRoles(data) {
    const otherCapabilities = ['car_washing', 'solar_cleaning', 'detailing'];
    if (Array.isArray(data && data.serviceCapabilities)) {
      return data.serviceCapabilities.some(cap => otherCapabilities.includes(String(cap).toLowerCase()));
    }
    return Boolean(data && (data.can_car_wash || data.can_solar || data.can_detailing));
  }

  function updateStaffRoleNotice(data) {
    const otherJobsTab = document.getElementById('pillOtherJobs');
    const notice = document.getElementById('staffRoleNotice');
    const noticeText = document.getElementById('staffRoleNoticeText');
    const isDccOnly = Boolean(data && data.isDccEligible) && !hasOtherJobRoles(data);

    if (otherJobsTab) otherJobsTab.hidden = isDccOnly;
    if (notice) notice.hidden = !isDccOnly;
    if (noticeText && isDccOnly) {
      const isEnglish = (localStorage.getItem('cwp_lang') || 'hi').toLowerCase().startsWith('en');
      noticeText.textContent = isEnglish
        ? 'This account is assigned to DCC work only. For other job roles, please contact support.'
        : 'आपका अकाउंट केवल DCC काम के लिए है। अन्य काम की भूमिकाओं के लिए सहायता से संपर्क करें।';
    }

    if (isDccOnly && state.activeFilter === 'other_jobs') setStaffFilter('daily_car_cleaning');
    return isDccOnly;
  }

  function updateRouteProgressBar() {
    const dcc = state.dccJobs || [];
    const total = dcc.length;
    let completedCount = 0;
    dcc.forEach(j => {
      const st = String(j.status || '').toLowerCase();
      if (st === 'completed' || j.completedToday) completedCount++;
    });

    const percent = total > 0 ? Math.round((completedCount / total) * 100) : 0;
    const staffName = state.activeStaffName || (state.staffData && state.staffData.staffName) || 'स्टाफ';

    const routeNameEl = document.getElementById('routeStaffName');
    if (routeNameEl) routeNameEl.textContent = staffName;

    const totalEl = document.getElementById('routeTotalCount');
    if (totalEl) totalEl.textContent = total;

    const progressEl = document.getElementById('routeProgressCount');
    if (progressEl) progressEl.textContent = `${completedCount} / ${total}`;

    const percentEl = document.getElementById('routeProgressPercent');
    if (percentEl) percentEl.textContent = `${percent}%`;

    const barFill = document.getElementById('routeProgressBarFill');
    if (barFill) barFill.style.width = `${percent}%`;

    const inlineCount = document.getElementById('inlineRouteProgressCount');
    if (inlineCount) inlineCount.textContent = `${completedCount}/${total}`;

    const inlinePct = document.getElementById('inlineRouteProgressPercent');
    if (inlinePct) inlinePct.textContent = `(${percent}%)`;

    const inlineBar = document.getElementById('inlineRouteProgressBarFill');
    if (inlineBar) {
      inlineBar.style.width = `${percent}%`;
      inlineBar.style.background = (percent === 100)
        ? 'linear-gradient(90deg, #10b981, #059669)'
        : 'linear-gradient(90deg, #2563eb, #38bdf8)';
    }
  }
  window.updateRouteProgressBar = updateRouteProgressBar;

  function updateFilterCounts() {
    const dccCount = (state.dccJobs || []).length;
    const otherCount = (state.otherJobs || []).length;

    const badgeDcc = document.getElementById('countDailyClean');
    if (badgeDcc) {
      badgeDcc.textContent = dccCount;
      badgeDcc.style.display = dccCount > 0 ? 'inline-flex' : 'none';
    }

    const badgeOther = document.getElementById('countOtherJobs');
    if (badgeOther) {
      badgeOther.textContent = otherCount;
      badgeOther.style.display = otherCount > 0 ? 'inline-flex' : 'none';
    }
  }
  window.updateFilterCounts = updateFilterCounts;

  // 10. Load Staff Job Roster
  let jobSyncTimer = null;

  function findSpecialJobById(jobId) {
    return (state.otherJobs || []).find(j => String(j.id || j.jobId || j.job_id) === String(jobId)) || null;
  }

  function formatSpecialJobSummary(job) {
    if (!job) return '';
    const cust = job.customerName || job.customer_name || 'ग्राहक';
    const svc = job.serviceType || job.service_name || job.service_type || 'सेवा';
    const asset = job.panelCount || job.panel_count
      ? `${job.panelCount || job.panel_count} पैनल`
      : (job.vehicle || job.registration_no || '');
    return [cust, svc, asset].filter(Boolean).join(' • ');
  }

  async function loadStaffJobs(options = {}) {
    if (!state.activeStaffId) return;
    const silent = Boolean(options && options.silent);
    const feed = document.getElementById('customerFeed');

    try {
      const res = await apiCall('getStaffData', { staffId: state.activeStaffId, date: getTodayIST() });

      if (res && res.transientError) {
        if (!silent) {
          showToast('सर्वर से पुनः कनेक्ट हो रहा है...', 'info');
          window.setTimeout(() => loadStaffJobs(), 2500);
        }
        return;
      }

      if (res && (res.inactive || res.unauthorized || res.forbidden)) {
        // Deactivation revokes the server session. Don't interpret the resulting
        // 401/403 payload as an empty roster; clear the stale client session and
        // return the staff member to the PIN login gate.
        sessionStorage.removeItem('cwp_last_staff_id');
        sessionStorage.removeItem('cwp_staff_token');
        localStorage.removeItem('cwp_last_staff_id');
        localStorage.removeItem('cwp_staff_token');
        state.activeStaffId = null;
        state.token = null;
        state.staffData = null;
        state.jobs = [];
        state.dccJobs = [];
        state.otherJobs = [];
        state.filteredList = [];
        stopJobSyncLoop();
        hideStaffPortal();
        showToast(
          res.inactive
            ? '🚫 आपका स्टाफ अकाउंट निष्क्रिय कर दिया गया है।'
            : 'आपका सत्र समाप्त हो गया है। कृपया PIN से फिर लॉगिन करें।',
          'warning'
        );
        return;
      }

      if (!res || res.success === false) {
        throw new Error(res.error || 'स्टाफ डेटा लोड नहीं हो सका।');
      }

      const dcc = Array.isArray(res.dailyCarCleaning)
        ? res.dailyCarCleaning
        : (Array.isArray(res.jobs) ? res.jobs : (Array.isArray(res.customers) ? res.customers : []));
      const other = Array.isArray(res.otherJobs) ? res.otherJobs : [];

      const prevOtherIds = state.knownOtherJobIds instanceof Set ? state.knownOtherJobIds : null;
      const nextOtherIds = new Set(other.map(j => String(j.id || j.jobId || j.job_id || '')).filter(Boolean));
      const newlyAddedOther = prevOtherIds
        ? other.filter(j => {
            const id = String(j.id || j.jobId || j.job_id || '');
            return id && !prevOtherIds.has(id);
          })
        : [];

      state.knownOtherJobIds = nextOtherIds;
      state.staffData = res;
      state.dccJobs = dcc.map(j => Object.assign({}, j, { jobType: 'dcc', category: 'daily_car_cleaning' }));
      state.otherJobs = other.map(j => Object.assign({}, j, { jobType: 'special' }));
      state.jobs = [...state.dccJobs, ...state.otherJobs];

      if (res.staffName) {
        state.activeStaffName = res.staffName;
        updateStaffGreeting(res.staffName);
      }

      updateStaffRoleNotice(res);
      populateStaffProfile(res);
      updateRouteProgressBar();
      updateFilterCounts();
      updateSettingsPrefButtons();

      // Auto-select Other Jobs tab on initial load for non-DCC staff or when DCC is empty & Other Jobs exist
      if (!state.hasLoadedJobsOnce) {
        state.hasLoadedJobsOnce = true;
        if ((!res.isDccEligible && hasOtherJobRoles(res)) || (state.dccJobs.length === 0 && state.otherJobs.length > 0 && hasOtherJobRoles(res))) {
          setStaffFilter('other_jobs');
          return;
        }
      }

      if (newlyAddedOther.length > 0 && silent) {
        try { playNewTaskChime(); } catch (_) {}
        showToast(`🔔 ${newlyAddedOther.length} नई बुकिंग प्राप्त हुई!`, 'success');
      }

      applyFiltersAndRender();
    } catch (err) {
      if (!silent && feed) {
        feed.innerHTML = `<div class="empty-state-card"><div class="empty-icon-wrap">⚠️</div><h4 class="empty-title">डेटा लोड नहीं हो सका</h4><p class="empty-desc">${err.message}</p></div>`;
      }
    }
  }

  async function refreshStaffJobsNow() {
    if (!state.activeStaffId) return;
    const btn = document.getElementById('btnStaffRefreshJobs');
    if (btn) btn.disabled = true;
    try {
      await loadStaffJobs({ silent: false });
      showToast('डेटा अपडेट हो गया ✓', 'success');
    } finally {
      if (btn) btn.disabled = false;
    }
  }
  window.refreshStaffJobsNow = refreshStaffJobsNow;

  function startJobSyncLoop() {
    stopJobSyncLoop();
    jobSyncTimer = setInterval(() => {
      if (state.activeStaffId && state.token && document.visibilityState !== 'hidden') {
        loadStaffJobs({ silent: true });
      }
    }, 30000);
  }

  function stopJobSyncLoop() {
    if (jobSyncTimer) {
      clearInterval(jobSyncTimer);
      jobSyncTimer = null;
    }
  }

  // 11. Filtering and Rendering
  function setStaffFilter(filter) {
    if (filter === 'other_jobs' && state.staffData && state.staffData.isDccEligible && !hasOtherJobRoles(state.staffData)) {
      updateStaffRoleNotice(state.staffData);
      return;
    }
    if (state.activeFilter !== filter && state.searchQuery) {
      state.searchQuery = '';
      const sInput = document.getElementById('staffSearchInput');
      const sClear = document.getElementById('btnStaffSearchClear');
      if (sInput) sInput.value = '';
      if (sClear) sClear.style.display = 'none';
    }
    state.activeFilter = filter;

    const pillDaily = document.getElementById('pillDailyClean');
    const pillOther = document.getElementById('pillOtherJobs');
    const pillSettings = document.getElementById('pillStaffSettings');
    const jobsPanel = document.getElementById('staffJobsPanel');
    const settingsPanel = document.getElementById('staffSettingsPanel');
    const otherJobsBar = document.getElementById('otherJobsFilterBar');

    const isDaily = (filter === 'daily_car_cleaning');
    const isOther = (filter === 'other_jobs');
    const isSettings = (filter === 'settings');

    if (pillDaily) {
      pillDaily.classList.toggle('active', isDaily);
      if (isDaily) pillDaily.setAttribute('aria-current', 'page');
      else pillDaily.removeAttribute('aria-current');
    }
    if (pillOther) {
      pillOther.classList.toggle('active', isOther);
      if (isOther) pillOther.setAttribute('aria-current', 'page');
      else pillOther.removeAttribute('aria-current');
    }
    if (pillSettings) {
      pillSettings.classList.toggle('active', isSettings);
      if (isSettings) pillSettings.setAttribute('aria-current', 'page');
      else pillSettings.removeAttribute('aria-current');
    }

    document.querySelectorAll('.staff-nav-tab, .filter-chip').forEach(el => {
      if (el.getAttribute('data-filter') === filter) el.classList.add('is-active');
      else el.classList.remove('is-active');
    });

    if (isSettings) {
      if (jobsPanel) jobsPanel.style.display = 'none';
      if (settingsPanel) settingsPanel.style.display = 'flex';
      if (otherJobsBar) otherJobsBar.style.display = 'none';
      updateRouteProgressBar();
      updateSettingsPrefButtons();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } else {
      if (jobsPanel) jobsPanel.style.display = 'block';
      if (settingsPanel) settingsPanel.style.display = 'none';
      if (otherJobsBar) {
        otherJobsBar.style.display = isOther ? 'flex' : 'none';
      }
      applyFiltersAndRender();
    }

    if (document.body.classList.contains('staff-mode-active')) {
      document.body.classList.toggle('staff-active-today', isDaily);
      document.body.classList.toggle('staff-active-jobs', isOther);
      document.body.classList.toggle('staff-active-profile', isSettings);
    }
  }
  window.setStaffFilter = setStaffFilter;

  function setOtherJobsSubFilter(cat) {
    state.otherJobsSubFilter = cat;
    document.querySelectorAll('.other-job-chip').forEach(el => {
      const f = el.getAttribute('data-filter');
      if (f === cat) {
        el.classList.add('is-active');
        el.setAttribute('aria-selected', 'true');
      } else {
        el.classList.remove('is-active');
        el.setAttribute('aria-selected', 'false');
      }
    });
    applyFiltersAndRender();
  }
  window.setOtherJobsSubFilter = setOtherJobsSubFilter;

  function applyFiltersAndRender() {
    let list = state.dccJobs.slice();

    // Primary filter
    if (state.activeFilter === 'pending') {
      list = list.filter(j => j.status !== 'completed' && j.status !== 'cancelled' && j.status !== 'failed');
    } else if (state.activeFilter === 'completed') {
      list = list.filter(j => j.status === 'completed');
    } else if (state.activeFilter === 'other_jobs') {
      list = state.otherJobs.slice();
      if (state.otherJobsSubFilter && state.otherJobsSubFilter !== 'all') {
        list = list.filter(j => {
          const cat = String(j.service_category || j.serviceCategory || j.category || j.service_type || '').toLowerCase();
          if (state.otherJobsSubFilter === 'car_washing') return cat.includes('wash');
          if (state.otherJobsSubFilter === 'solar_cleaning') return cat.includes('solar');
          if (state.otherJobsSubFilter === 'detailing') return cat.includes('detail');
          return true;
        });
      }
    } else if (state.activeFilter === 'daily_car_cleaning' || state.activeFilter === 'all') {
      list = state.dccJobs.slice();
    }

    // Search query filter
    if (state.searchQuery) {
      const q = state.searchQuery.toLowerCase();
      list = list.filter(j => {
        const name = String(j.customerName || j.customer_name || j.name || '').toLowerCase();
        const phone = String(j.customerPhone || j.phone || '').toLowerCase();
        const reg = String(j.registration_no || j.vehicle || '').toLowerCase();
        const addr = String(j.address || j.location_name || '').toLowerCase();
        return name.includes(q) || phone.includes(q) || reg.includes(q) || addr.includes(q);
      });
    }

    state.filteredList = list;
    renderCustomerFeed(list);
  }

  function renderCustomerFeed(items) {
    const feed = document.getElementById('customerFeed');
    if (!feed) return;

    if (!items || items.length === 0) {
      feed.innerHTML = `
        <div class="empty-state-card" style="padding:32px 16px; text-align:center;">
          <div style="font-size:36px; margin-bottom:8px;">🚗</div>
          <h4 style="margin:0 0 4px; font-size:16px;">कोई काम नहीं मिला</h4>
          <p style="margin:0; font-size:13px; color:#64748b;">वर्तमान फ़िल्टर के अनुसार कोई कार्य उपलब्ध नहीं है।</p>
        </div>
      `;
      return;
    }

    feed.innerHTML = items.map((job, idx) => job.jobType === 'dcc'
      ? renderDccTaskCard(job, idx)
      : renderSpecialTaskCard(job, idx)).join('');

    feed.querySelectorAll('.btn-card-audio').forEach(button => {
      button.addEventListener('click', event => speakStaffCustomerDetails(button.dataset.name, button.dataset.address, event));
    });
    feed.querySelectorAll('.btn-clean-done[data-camera-target]').forEach(button => {
      button.addEventListener('click', () => openCleaningCamera(button.dataset.cameraTarget));
    });
    feed.querySelectorAll('[data-open-photo]').forEach(button => {
      button.addEventListener('click', () => openVehiclePhotoModal(button.dataset.openPhoto, button.dataset.photoTitle || 'Photo'));
    });
    feed.querySelectorAll('[data-whatsapp-vehicle]').forEach(button => {
      button.addEventListener('click', () => shareDccPhotoToWhatsApp(button.dataset.whatsappVehicle));
    });
  }

  function renderDccTaskCard(job, idx) {
    const isEnglish = String(state.lang || '').toLowerCase().startsWith('en');
    const vehicle = (job.vehicles && job.vehicles[0]) || {};
    const rawName = job.customerName || job.customer_name || job.name || 'Customer';
    const name = !isEnglish && (job.nameHi || job.name_hi) ? (job.nameHi || job.name_hi) : rawName;
    const phone = String(job.customerNumber || job.customerPhone || job.customer_phone || job.phone || '').replace(/\D/g, '');
    const address = !isEnglish && (job.addressHi || job.address_hi) ? (job.addressHi || job.address_hi) : (job.address || job.address_text || job.location_name || '');
    const registration = vehicle.registrationNo || vehicle.registration_no || job.registration_no || job.regNo || job.vehicle || '';
    const vehicleText = String(registration || '').trim();
    const parts = vehicleText.match(/^(.*?)\s*\((.*?)\)\s*$/);
    const plate = parts ? parts[1].trim() : vehicleText;
    const make = job.carMake || job.car_make || vehicle.brandOrModel || vehicle.brand_or_model || vehicle.carMake || (parts && parts[2]) || '';
    const color = job.carColor || job.car_color || vehicle.carColor || '';
    const photo = job.vehiclePhotoUrl || job.vehicle_photo_url || vehicle.vehiclePhotoUrl || vehicle.photoUrl || vehicle.photo || '';
    const cleaningProof = job.photoUrl || job.photo_url || '';
    const stopped = Boolean(job.isStopped);
    const dccStatus = String(job.status || '').toLowerCase();
    const isConfirmedClean = dccStatus === 'completed';
    const isDone = Boolean(job.completedToday) || ['completed', 'car_not_available'].includes(dccStatus);
    const sequence = job.sequenceOrder || job.sequence_order || idx + 1;
    const customerId = job.customerId || job.customer_id || '';
    const cameraTarget = job.dccJobId || job.id || job.job_id || job.vehicleId || vehicle.id || idx;
    const mapsUrl = job.googleMapsUrl || job.google_maps_url || vehicle.googleMapsUrl || vehicle.google_maps_url || (address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}` : '');
    const statusText = stopped
      ? (isEnglish ? 'Service stopped' : 'सेवा रोकी गई')
      : isDone
        ? (String(job.status || '').toLowerCase() === 'car_not_available' ? (isEnglish ? 'Car unavailable' : 'गाड़ी उपलब्ध नहीं थी') : (isEnglish ? '✓ Done' : '✓ पूरा'))
        : '';
    const statusClass = stopped ? 'is-cancelled' : isDone ? 'is-completed' : 'is-pending';
    const photoActionText = dccStatus === 'car_not_available'
        ? (isEnglish ? 'Submit photo & mark cleaned' : 'फोटो भेजें और सफाई पूरी करें')
        : (isEnglish ? 'Submit cleaning photo' : 'सफाई का फोटो सबमिट करें');

    return `<article class="smart-card staff-task-card staff-dcc-task-card${stopped ? ' card-service-stopped' : isDone ? ' card-cleaned-done' : ''}${isConfirmedClean ? ' card-confirmed-clean' : ''}" data-job-id="${escapeHtml(cameraTarget)}" data-customer-id="${escapeHtml(customerId)}">
      ${stopped ? `<div class="staff-stopped-card-banner" role="status"><strong>🛑 ${isEnglish ? 'Do not clean' : 'काम रोका गया है — सफाई न करें'}</strong><span>${escapeHtml(job.stoppedReason || '')}</span></div>` : ''}
      <div class="card-header-row">
        <div class="card-title-group">
          <span class="cust-route-seq-badge" aria-label="${isEnglish ? 'Route stop' : 'रूट स्टॉप'} ${escapeHtml(sequence)}">${escapeHtml(sequence)}</span>
          <div class="cust-name-with-audio">
            <h3 class="cust-full-name">${escapeHtml(name)}</h3>
            ${!isEnglish && rawName !== name ? `<span class="cust-bilingual-sub">${escapeHtml(rawName)}</span>` : ''}
          </div>
          <button type="button" class="btn-card-audio" data-name="${escapeHtml(name)}" data-address="${escapeHtml(address)}" title="${isEnglish ? 'Listen to customer name and address' : 'ग्राहक का नाम और पता सुनें'}" aria-label="${isEnglish ? 'Listen to customer name and address' : 'नाम और पता सुनें'}"><span class="material-symbols-outlined" aria-hidden="true">volume_up</span></button>
        </div>
        <div class="card-action-buttons">
          ${phone ? `<a class="btn-card-action btn-call" href="tel:${escapeHtml(phone)}" aria-label="${isEnglish ? 'Call customer' : 'ग्राहक को कॉल करें'}"><span class="material-symbols-outlined" aria-hidden="true">call</span><span>${isEnglish ? 'Call' : 'कॉल'}</span></a>` : ''}
          ${mapsUrl ? `<a class="btn-card-action btn-location" href="${escapeHtml(mapsUrl)}" target="_blank" rel="noopener noreferrer" aria-label="${isEnglish ? 'Open route stop in Maps' : 'मैप में पता खोलें'}"><span class="material-symbols-outlined" aria-hidden="true">location_on</span><span>${isEnglish ? 'Map' : 'मैप'}</span></a>` : ''}
        </div>
      </div>
      <div class="card-vehicle-row">
        <div class="vehicle-details-wrap">
          <span class="vehicle-plate-badge"><span class="vehicle-plate-icon" aria-hidden="true">🚘</span><span class="vehicle-plate-reg"><strong>${escapeHtml(plate || (isEnglish ? 'Vehicle details unavailable' : 'गाड़ी का विवरण उपलब्ध नहीं'))}</strong></span></span>
          ${(make || color) ? `<span class="vehicle-make-color-pill">${escapeHtml([make, color].filter(Boolean).join(' · '))}</span>` : ''}
        </div>
        ${photo ? `<button type="button" class="btn-photo-thumb" data-open-photo="${escapeHtml(photo)}" data-photo-title="${escapeHtml(plate)}" aria-label="${isEnglish ? 'View saved vehicle photo' : 'सेव की गई गाड़ी की फोटो देखें'}"><img src="${escapeHtml(photo)}" alt="${escapeHtml(plate || 'Vehicle')}" class="card-mini-thumb" loading="lazy"><span class="photo-thumb-label">${isEnglish ? 'Vehicle photo' : 'गाड़ी की फोटो'}</span></button>` : ''}
      </div>
      ${address ? `<div class="card-address-row"><div class="card-address-content"><span class="addr-icon" aria-hidden="true">📍</span><div class="addr-text-wrap"><span class="addr-primary">${escapeHtml(address)}</span>${job.parkingDetails || job.parking_details ? `<span class="addr-secondary">${escapeHtml(job.parkingDetails || job.parking_details)}</span>` : ''}</div></div>${mapsUrl ? `<a class="btn-card-map-direct" href="${escapeHtml(mapsUrl)}" target="_blank" rel="noopener noreferrer">${isEnglish ? 'Directions ↗' : 'दिशा ↗'}</a>` : ''}</div>` : ''}
      ${job.staffNotes || job.notes ? `<div class="card-notes-row"><span aria-hidden="true">📝</span><div><strong>${isEnglish ? 'Instructions' : 'निर्देश'}:</strong> ${escapeHtml(job.staffNotes || job.notes)}</div></div>` : ''}
      ${isDone && cleaningProof ? `<div class="dcc-proof-row"><button type="button" data-open-photo="${escapeHtml(cleaningProof)}" data-photo-title="${isEnglish ? 'Daily cleaning proof' : 'डेली क्लीनिंग फोटो प्रमाण'}"><span class="material-symbols-outlined" aria-hidden="true">photo_camera</span>${isEnglish ? 'View submitted photo' : 'जमा की गई फोटो देखें'}</button></div>` : ''}
      <div class="card-status-actions-bar-split">
        ${stopped
          ? `<div class="btn-clean-blocked" role="status">🚫 ${isEnglish ? 'Service stopped — do not clean' : 'सेवा रोकी गई है — सफाई न करें'}</div>`
          : !isConfirmedClean ? `<button type="button" class="btn-clean-done" data-camera-target="${escapeHtml(cameraTarget)}" aria-label="${escapeHtml(photoActionText)}"><span class="material-symbols-outlined" aria-hidden="true">photo_camera</span><span>${escapeHtml(photoActionText)}</span></button>` : ''}
        ${!stopped && isDone && cleaningProof ? `<button type="button" class="btn-clean-wa wa-ready dcc-wa-share-btn" data-whatsapp-vehicle="${escapeHtml(job.vehicleId || vehicle.id || '')}" aria-label="${isEnglish ? 'Share cleaning photo on WhatsApp' : 'सफाई की फोटो WhatsApp पर भेजें'}" title="${isEnglish ? 'Share photo to WhatsApp' : 'फोटो WhatsApp पर भेजें'}"><span class="material-symbols-outlined" aria-hidden="true">chat</span><span>WhatsApp</span></button>` : ''}
        ${statusText ? `<span class="status-chip ${statusClass}">${escapeHtml(statusText)}</span>` : ''}
      </div>
    </article>`;
  }

  function renderSpecialTaskCard(job, idx) {
    const isEnglish = String(state.lang || '').toLowerCase().startsWith('en');
    const nameRaw = job.customerName || job.customer_name || job.name || 'Customer';
    const name = !isEnglish && (job.nameHi || job.name_hi) ? (job.nameHi || job.name_hi) : nameRaw;
    const address = !isEnglish && (job.addressHi || job.address_hi) ? (job.addressHi || job.address_hi) : (job.address || job.address_text || job.location_name || '');
    const phone = String(job.customerNumber || job.customerPhone || job.phone || '').replace(/\D/g, '');
    const vehicleText = job.vehicle || job.registration_no || job.regNo || (isEnglish ? 'Vehicle details unavailable' : 'गाड़ी का विवरण उपलब्ध नहीं');
    const category = isEnglish ? (job.categoryName || job.serviceType || 'Service job') : (job.categoryNameHi || job.categoryName || job.serviceType || 'सर्विस जॉब');
    const status = String(job.status || 'assigned').toLowerCase();
    const isCompleted = status === 'completed' || status === 'verified';
    const isCancelled = status === 'cancelled' || status === 'failed';
    const statusText = isCompleted ? (isEnglish ? 'Completed' : 'काम पूरा हुआ') : isCancelled ? (isEnglish ? 'Cancelled' : 'रद्द') : status === 'in_progress' ? (isEnglish ? 'In progress' : 'काम जारी है') : status === 'enrolled' ? (isEnglish ? 'Ready to start' : 'शुरू करने के लिए तैयार') : (isEnglish ? 'New job' : 'नया काम');
    const statusClass = isCompleted ? 'job-status-completed' : isCancelled ? 'job-status-cancelled' : status === 'in_progress' ? 'job-status-in-progress' : 'job-status-assigned';
    const jobId = job.jobId || job.id || job.job_id;
    const before = Array.isArray(job.beforePhotos) ? job.beforePhotos : [];
    const after = Array.isArray(job.afterPhotos) ? job.afterPhotos : [];
    const vehiclePhoto = job.vehiclePhotoUrl || job.vehicle_photo_url || '';
    const mapUrl = job.googleMapsUrl || job.google_maps_url || (address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}` : '');
    let action = '';
    if (status === 'assigned') action = `<button type="button" class="btn-job-action btn-job-start" onclick="enrollJob('${escapeHtml(jobId)}')"><span class="material-symbols-outlined" aria-hidden="true">assignment_add</span>${isEnglish ? 'Accept job' : 'काम स्वीकारें'}</button><button type="button" class="btn-job-action btn-job-cancel" onclick="openCancelJobModal('${escapeHtml(jobId)}')">${isEnglish ? 'Exception' : 'समस्या'}</button>`;
    else if (status === 'enrolled') action = `<button type="button" class="btn-job-action btn-job-start" onclick="openStartJobModal('${escapeHtml(jobId)}')"><span class="material-symbols-outlined" aria-hidden="true">play_arrow</span>${isEnglish ? 'Start job' : 'काम शुरू करें'}</button><button type="button" class="btn-job-action btn-job-cancel" onclick="openCancelJobModal('${escapeHtml(jobId)}')">${isEnglish ? 'Exception' : 'समस्या'}</button>`;
    else if (status === 'in_progress') action = `<button type="button" class="btn-job-action btn-job-complete" onclick="openCompleteJobModal('${escapeHtml(jobId)}')"><span class="material-symbols-outlined" aria-hidden="true">task_alt</span>${isEnglish ? 'Complete job' : 'काम पूरा करें'}</button><button type="button" class="btn-job-action btn-job-cancel" onclick="openCancelJobModal('${escapeHtml(jobId)}')">${isEnglish ? 'Exception' : 'समस्या'}</button>`;
    const proofTiles = [...before.map((url, i) => ({ url, label: `${isEnglish ? 'Before' : 'पहले'} ${i + 1}` })), ...after.map((url, i) => ({ url, label: `${isEnglish ? 'After' : 'बाद'} ${i + 1}` }))];
    const scheduled = [formatStaffJobDate(job.scheduledDate), job.scheduledTime || job.tentativeTime].filter(Boolean).join(' · ');
    const jobMoment = formatStaffJobDateTime(job.completedAt || job.startedAt);
    const vehiclePhotoControl = vehiclePhoto
      ? `<button type="button" class="btn-photo-thumb" data-open-photo="${escapeHtml(vehiclePhoto)}" data-photo-title="${escapeHtml(vehicleText)}"><img src="${escapeHtml(vehiclePhoto)}" alt="${escapeHtml(vehicleText)}" class="card-mini-thumb" loading="lazy"><span class="photo-thumb-label">${isEnglish ? 'Vehicle' : 'गाड़ी की फोटो'}</span></button>`
      : '';
    return `<article class="smart-card staff-task-card staff-special-task-card" data-job-id="${escapeHtml(jobId || idx)}">
      <div class="card-header-row"><div class="card-title-group"><span class="cust-route-seq-badge special-route-seq-badge">${idx + 1}</span><div class="cust-name-with-audio"><h3 class="cust-full-name">${escapeHtml(name)}</h3>${!isEnglish && name !== nameRaw ? `<span class="cust-bilingual-sub">${escapeHtml(nameRaw)}</span>` : ''}<span class="staff-job-category">${escapeHtml(category)}</span></div><button type="button" class="btn-card-audio" data-name="${escapeHtml(name)}" data-address="${escapeHtml(address)}" aria-label="${isEnglish ? 'Listen to customer and address' : 'नाम और पता सुनें'}"><span class="material-symbols-outlined" aria-hidden="true">volume_up</span></button></div>
        <span class="status-chip ${isCompleted ? 'is-completed' : isCancelled ? 'is-cancelled' : 'is-pending'}">${escapeHtml(statusText)}</span></div>
      <div class="card-vehicle-row"><div class="vehicle-details-wrap"><span class="vehicle-plate-badge"><span class="vehicle-plate-icon" aria-hidden="true">🚘</span><strong>${escapeHtml(vehicleText)}</strong></span>${job.carColor || job.carMake ? `<span class="vehicle-make-color-pill">${escapeHtml([job.carMake, job.carColor].filter(Boolean).join(' · '))}</span>` : ''}</div>${vehiclePhotoControl}</div>
      ${address ? `<div class="card-address-row"><div class="card-address-content"><span class="addr-icon" aria-hidden="true">📍</span><div class="addr-text-wrap"><span class="addr-primary">${escapeHtml(address)}</span>${job.parkingDetails ? `<span class="addr-secondary">${escapeHtml(job.parkingDetails)}</span>` : ''}</div></div>${mapUrl ? `<a class="btn-card-map-direct" href="${escapeHtml(mapUrl)}" target="_blank" rel="noopener noreferrer">${isEnglish ? 'Directions ↗' : 'दिशा ↗'}</a>` : ''}</div>` : ''}
      ${phone ? `<div class="staff-job-contact-row"><a href="tel:${escapeHtml(phone)}"><span class="material-symbols-outlined" aria-hidden="true">call</span>${escapeHtml(job.customerNumber || job.customerPhone || job.phone)}</a>${scheduled ? `<span><span class="material-symbols-outlined" aria-hidden="true">schedule</span>${escapeHtml(scheduled)}</span>` : ''}</div>` : scheduled ? `<div class="staff-job-contact-row"><span><span class="material-symbols-outlined" aria-hidden="true">schedule</span>${escapeHtml(scheduled)}</span></div>` : ''}
      ${job.specialInstructions || job.notes ? `<div class="card-notes-row"><span aria-hidden="true">📝</span><div><strong>${isEnglish ? 'Instructions' : 'निर्देश'}:</strong> ${escapeHtml(job.specialInstructions || job.notes)}</div></div>` : ''}
      <div class="card-special-job-journey"><div class="job-card-journey-bar ${statusClass}"><span>${escapeHtml(statusText)}</span><span class="job-time-chip">${escapeHtml(jobMoment)}</span></div>
        ${proofTiles.length ? `<div class="job-photos-grid">${proofTiles.map(tile => `<button type="button" class="job-photo-item" data-open-photo="${escapeHtml(tile.url)}" data-photo-title="${escapeHtml(name + ' · ' + tile.label)}"><img src="${escapeHtml(tile.url)}" alt="${escapeHtml(tile.label)}" loading="lazy"><span class="job-photo-label">${escapeHtml(tile.label)}</span></button>`).join('')}</div>` : isCompleted ? `<div class="staff-job-proof-empty">${isEnglish ? 'No completion photos were attached to this job.' : 'इस काम के साथ पूरी होने की फोटो नहीं मिली।'}</div>` : ''}
        ${action ? `<div class="job-action-buttons-row">${action}</div>` : ''}
      </div>
    </article>`;
  }

  function speakStaffCustomerDetails(name, address, event) {
    if (event) event.stopPropagation();
    if (!('speechSynthesis' in window) || typeof SpeechSynthesisUtterance === 'undefined') {
      showToast('इस डिवाइस पर नाम सुनाने की सुविधा उपलब्ध नहीं है।', 'warning');
      return;
    }
    const utterance = new SpeechSynthesisUtterance([name, address && `पता: ${address}`].filter(Boolean).join(', '));
    utterance.lang = String(state.lang || '').toLowerCase().startsWith('en') ? 'en-IN' : 'hi-IN';
    utterance.rate = 0.88;
    utterance.pitch = 1;
    window.speechSynthesis.cancel();
    window.speechSynthesis.speak(utterance);
  }

  function formatStaffJobDate(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return new Intl.DateTimeFormat(String(state.lang || '').startsWith('en') ? 'en-IN' : 'hi-IN', { day: 'numeric', month: 'short' }).format(date);
  }

  function formatStaffJobDateTime(value) {
    if (!value) return '';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return String(value);
    return new Intl.DateTimeFormat(String(state.lang || '').startsWith('en') ? 'en-IN' : 'hi-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }).format(date);
  }

  function isMobileShareEnvironment() {
    const ua = typeof navigator !== 'undefined' ? (navigator.userAgent || '') : '';
    return /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua) ||
      (typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(pointer: coarse)').matches && window.innerWidth <= 900);
  }

  function buildCleaningPhotoFileFromBase64(base64Data, mimeType, vehicle) {
    if (!base64Data) return null;
    try {
      const cleanBase64 = String(base64Data).includes(',') ? String(base64Data).split(',')[1] : String(base64Data);
      const binary = atob(cleanBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
      const mime = mimeType && String(mimeType).startsWith('image/') ? mimeType : 'image/jpeg';
      const blob = new Blob([bytes], { type: mime });
      const safeVehicle = String(vehicle || 'Car').replace(/[^a-z0-9_-]/gi, '_');
      const filename = `CWP_Clean_${safeVehicle}_${Date.now()}.jpg`;
      const file = typeof File === 'function' ? new File([blob], filename, { type: mime }) : blob;
      return { blob, file };
    } catch (_) {
      return null;
    }
  }

  async function fetchCleaningPhotoFile(photoUrl, vehicle) {
    if (!photoUrl) throw new Error('Cleaning proof photo is not available.');
    if (String(photoUrl).startsWith('data:')) {
      const parsed = buildCleaningPhotoFileFromBase64(photoUrl, 'image/jpeg', vehicle);
      if (parsed) return parsed;
    }
    const response = await fetch(photoUrl, { credentials: 'same-origin' });
    if (!response.ok) throw new Error('Could not load the saved photo for WhatsApp.');
    const blob = await response.blob();
    const mime = blob.type && blob.type.startsWith('image/') ? blob.type : 'image/jpeg';
    const safeVehicle = String(vehicle || 'Car').replace(/[^a-z0-9_-]/gi, '_');
    const filename = `CWP_Clean_${safeVehicle}_${Date.now()}.jpg`;
    const file = typeof File === 'function' ? new File([blob], filename, { type: mime }) : blob;
    return { blob, file };
  }

  function buildCleaningPhotoCaption(job) {
    const isNotPresent = Boolean(
      job && (
        job.carNotAvailable ||
        job.carNotPresent ||
        ['car_not_available', 'car_not_present'].includes(String(job.status || '').toLowerCase())
      )
    );
    const statusLabel = isNotPresent ? 'Not Present' : 'Cleaned';
    const rawTime = job && (job.completedAt || job.completed_at || job.completedAtDevice);
    const parsedDate = rawTime ? new Date(rawTime) : new Date();
    const effectiveDate = Number.isNaN(parsedDate.getTime()) ? new Date() : parsedDate;
    const time = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true
    }).format(effectiveDate);
    return `Status : ${statusLabel} (${time})`;
  }

  async function copyWhatsAppImageToClipboard(blob) {
    if (!blob || !navigator.clipboard || typeof navigator.clipboard.write !== 'function' || typeof ClipboardItem === 'undefined') return false;
    try {
      let pngBlob = blob;
      if (blob.type !== 'image/png') {
        const bitmap = await createImageBitmap(blob);
        const canvas = document.createElement('canvas');
        canvas.width = bitmap.width;
        canvas.height = bitmap.height;
        canvas.getContext('2d').drawImage(bitmap, 0, 0);
        bitmap.close && bitmap.close();
        pngBlob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      }
      if (!pngBlob) return false;
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
      return true;
    } catch (_) {
      return false;
    }
  }

  async function shareCleaningPhotoToWhatsApp(job, photoUrl, { automatic = false, preloadedPhoto = null } = {}) {
    if (!job || !photoUrl) {
      showToast('सफाई फोटो उपलब्ध नहीं है।', 'warning');
      return;
    }
    state.waShareJob = job;
    state.waSharePhotoUrl = photoUrl;
    state.waShareCaption = buildCleaningPhotoCaption(job);
    state.waShareBlob = preloadedPhoto ? preloadedPhoto.blob : null;
    state.waShareFile = preloadedPhoto ? preloadedPhoto.file : null;
    try {
      if (!state.waShareFile) {
        const photo = await fetchCleaningPhotoFile(photoUrl, job.vehicle || job.registration_no);
        state.waShareBlob = photo.blob;
        state.waShareFile = photo.file;
      }
      if (state.waShareFile && typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [state.waShareFile] })) {
        try {
          await navigator.share({ files: [state.waShareFile], text: state.waShareCaption });
          return;
        } catch (err) {
          if (err && err.name === 'AbortError') return;
        }
      }
    } catch (err) {
      if (!automatic) showToast(err.message || 'फोटो WhatsApp के लिए तैयार नहीं हो सकी।', 'warning');
    }
    showWhatsAppImageShareModal(job, photoUrl);
  }

  async function showWhatsAppImageShareModal(job, photoUrl) {
    const modal = document.getElementById('whatsAppImageShareModal');
    const image = document.getElementById('waShareModalPreviewImg');
    const vehicleTag = document.getElementById('waShareModalVehTag');
    const staffTag = document.getElementById('waShareModalStaffTag');
    const copyTitle = document.getElementById('waShareModalCopyTitle');
    const copyNotice = document.querySelector('#whatsAppImageShareModal .wa-share-copy-notice');
    const nativeShareBtn = document.getElementById('btnWaModalNativeShare');
    const openChatBtnText = document.getElementById('btnWaModalOpenChatText');
    const copyAgainBtn = document.getElementById('btnWaModalCopyAgain');
    const vehicle = job && (job.vehicle || job.registration_no || job.vehicles?.[0]?.registrationNo) || 'गाड़ी';
    const isMobile = isMobileShareEnvironment();
    const canNativeShareFile = Boolean(
      state.waShareFile &&
      typeof navigator.share === 'function' &&
      typeof navigator.canShare === 'function' &&
      navigator.canShare({ files: [state.waShareFile] })
    );
    if (image) image.src = photoUrl;
    if (vehicleTag) vehicleTag.textContent = '🚗 ' + vehicle;
    if (staffTag) staffTag.textContent = '👨‍🔧 ' + (state.staffData?.staffName || state.activeStaffName || 'Staff');
    if (nativeShareBtn) nativeShareBtn.style.display = canNativeShareFile ? 'inline-flex' : 'none';
    if (copyAgainBtn) copyAgainBtn.style.display = isMobile ? 'none' : 'inline-flex';
    if (openChatBtnText) {
      openChatBtnText.textContent = isMobile
        ? (canNativeShareFile ? 'सिर्फ WhatsApp ऐप खोलें' : 'WhatsApp ऐप खोलें')
        : 'WhatsApp खोलें (Open WhatsApp)';
    }
    if (modal) modal.style.display = 'flex';
    if (isMobile) {
      if (copyTitle) {
        copyTitle.textContent = canNativeShareFile
          ? 'WhatsApp ग्रुप में फोटो भेजने के लिए तैयार!'
          : 'फोटो सेव हो चुकी है!';
      }
      if (copyNotice) {
        copyNotice.textContent = canNativeShareFile
          ? 'नीचे "WhatsApp पर फोटो शेयर करें" बटन दबाएं और अपना WhatsApp ग्रुप चुनकर सीधे फोटो भेजें।'
          : 'यह ब्राउज़र डायरेक्ट फोटो शेयर सपोर्ट नहीं करता। नीचे "फोटो डाउनलोड" दबाएं और WhatsApp ऐप से भेजें।';
      }
      return;
    }
    const copied = await copyWhatsAppImageToClipboard(state.waShareBlob);
    if (copyTitle) {
      copyTitle.textContent = copied ? 'सफाई फोटो कॉपी हो चुकी है!' : 'फोटो WhatsApp में भेजें';
    }
    if (copyNotice) {
      copyNotice.textContent = copied
        ? 'फोटो कॉपी हो चुकी है। WhatsApp चैट में Paste (Ctrl+V) करें और भेजें।'
        : 'WhatsApp खोलकर फोटो पेस्ट करें। अगर पेस्ट उपलब्ध न हो, तो फोटो डाउनलोड करके अटैच करें।';
    }
  }

  async function shareWaModalImageNative() {
    try {
      if (!state.waShareFile && state.waSharePhotoUrl) {
        const photo = await fetchCleaningPhotoFile(state.waSharePhotoUrl, state.waShareJob?.vehicle || state.waShareJob?.registration_no);
        state.waShareBlob = photo.blob;
        state.waShareFile = photo.file;
      }
      if (state.waShareFile && typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [state.waShareFile] })) {
        await navigator.share({
          files: [state.waShareFile],
          text: state.waShareCaption || ''
        });
        closeWhatsAppImageModal();
        return;
      }
      showToast('इस ब्राउज़र में डायरेक्ट फोटो शेयर उपलब्ध नहीं है। फोटो डाउनलोड करके भेजें।', 'warning');
    } catch (err) {
      if (err && err.name === 'AbortError') return;
      showToast('फोटो शेयर नहीं हो सकी। कृपया फोटो डाउनलोड करके WhatsApp से भेजें।', 'warning');
    }
  }
  window.shareWaModalImageNative = shareWaModalImageNative;

  async function shareDccPhotoToWhatsApp(vehicleId) {
    const job = (state.dccJobs || []).find(item => String(item.vehicleId || item.vehicle_id) === String(vehicleId));
    if (!job || !(job.photoUrl || job.photo_url)) {
      showToast('सफाई की भेजी गई फोटो नहीं मिली।', 'warning');
      return;
    }
    await shareCleaningPhotoToWhatsApp(job, job.photoUrl || job.photo_url);
  }
  window.shareDccPhotoToWhatsApp = shareDccPhotoToWhatsApp;

  function closeWhatsAppImageModal() {
    const modal = document.getElementById('whatsAppImageShareModal');
    if (modal) modal.style.display = 'none';
  }
  window.closeWhatsAppImageModal = closeWhatsAppImageModal;
  window.closeWhatsAppImageShareModal = closeWhatsAppImageModal;

  function proceedToWhatsAppChat() {
    const isMobile = isMobileShareEnvironment();
    const url = isMobile ? 'https://wa.me/' : 'https://web.whatsapp.com/';
    window.open(url, '_blank', 'noopener');
    showToast(
      isMobile
        ? 'WhatsApp खुल रहा है। ग्रुप/चैट चुनकर डाउनलोड की गई फोटो भेजें।'
        : 'WhatsApp चैट में फोटो Paste करें और Send दबाएं।',
      'info'
    );
    closeWhatsAppImageModal();
  }
  window.proceedToWhatsAppChat = proceedToWhatsAppChat;

  async function copyWaModalImageAgain() {
    const copied = await copyWhatsAppImageToClipboard(state.waShareBlob);
    showToast(copied ? 'फोटो क्लिपबोर्ड में कॉपी हो गई।' : 'क्लिपबोर्ड कॉपी नहीं हुई। फोटो डाउनलोड करके भेजें।', copied ? 'success' : 'warning');
  }
  window.copyWaModalImageAgain = copyWaModalImageAgain;

  function downloadWaModalImage() {
    if (!state.waSharePhotoUrl) return;
    const anchor = document.createElement('a');
    anchor.href = state.waSharePhotoUrl;
    anchor.download = 'CWP_Cleaning_Proof_' + Date.now() + '.jpg';
    anchor.target = '_blank';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
  }
  window.downloadWaModalImage = downloadWaModalImage;

  function escapeHtml(str) {
    if (!str) return '';
    return String(str).replace(/[&<>"']/g, m => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    })[m]);
  }

  // 12. Non-DCC Job Actions (Lifecycle: assigned -> enrolled -> in_progress -> completed)
  async function enrollJob(jobId) {
    if (!jobId) return;
    try {
      const res = await apiCall('enrollSpecialJob', { jobId, staffId: state.activeStaffId });
      if (res && res.success === true && res.job && res.job.status === 'enrolled') {
        showToast('जॉब नामांकित (Enrolled) हो गई!', 'success');
        await loadStaffJobs();
      } else {
        const errMsg = (res && res.error) ? res.error : 'जॉब नामांकन विफल रहा। कृपया पुनः प्रयास करें।';
        showToast(errMsg, 'error');
      }
    } catch (err) {
      showToast('नामांकन त्रुटि: ' + (err && err.message ? err.message : 'Network error'), 'error');
    }
  }
  window.enrollJob = enrollJob;

  function openStartJobModal(jobId) {
    state.photoDraft.before = [];
    resetJobPhotoPicker('start');
    prewarmSoftPunchGps();
    state.currentJobAction = { jobId, type: 'start' };
    const summaryEl = document.getElementById('startJobCustomerSummary');
    if (summaryEl) summaryEl.textContent = formatSpecialJobSummary(findSpecialJobById(jobId));
    const modal = document.getElementById('startSpecialJobModal');
    if (modal) {
      modal.classList.add('is-active');
      modal.style.display = 'flex';
    } else {
      submitStartSpecialJobDirect(jobId);
    }
  }
  window.openStartJobModal = openStartJobModal;

  function closeStartSpecialJobModal() {
    const modal = document.getElementById('startSpecialJobModal');
    if (modal) {
      modal.classList.remove('is-active');
      modal.style.display = 'none';
    }
    state.currentJobAction = null;
  }
  window.closeStartSpecialJobModal = closeStartSpecialJobModal;

  async function submitStartSpecialJob() {
    if (!state.currentJobAction) return;
    const { jobId } = state.currentJobAction;
    if (await submitStartSpecialJobDirect(jobId)) closeStartSpecialJobModal();
  }
  window.submitStartSpecialJob = submitStartSpecialJob;

  async function submitStartSpecialJobDirect(jobId) {
    try {
      const punchLoc = await captureSoftPunchLocation();
      const res = await apiCall('startSpecialJob', Object.assign({
        jobId,
        staffId: state.activeStaffId,
        photos: state.photoDraft.before
      }, punchLoc));
      if (res && res.success) {
        showToast('काम शुरू हो गया (In Progress)', 'success');
        await loadStaffJobs();
        return true;
      } else {
        showToast((res && res.error) || 'शुरू करने में त्रुटि', 'error');
        return false;
      }
    } catch (err) {
      showToast('शुरू करने में त्रुटि: ' + err.message, 'error');
      return false;
    }
  }

  function openCompleteJobModal(jobId) {
    state.photoDraft.after = [];
    resetJobPhotoPicker('complete');
    prewarmSoftPunchGps();
    const summaryEl = document.getElementById('completeJobCustomerSummary');
    if (summaryEl) summaryEl.textContent = formatSpecialJobSummary(findSpecialJobById(jobId));
    const notesInp = document.getElementById('completeJobNotes');
    if (notesInp) notesInp.value = '';
    const edit = document.getElementById('completeJobEditStage');
    const confirm = document.getElementById('completeJobConfirmStage');
    const success = document.getElementById('completeJobSuccessStage');
    if (edit) edit.hidden = false;
    if (confirm) confirm.hidden = true;
    if (success) success.hidden = true;
    state.currentJobAction = { jobId, type: 'complete' };
    const modal = document.getElementById('completeSpecialJobModal');
    if (modal) {
      modal.classList.add('is-active');
      modal.style.display = 'flex';
    } else {
      confirmCompleteSpecialJobDirect(jobId);
    }
  }
  window.openCompleteJobModal = openCompleteJobModal;

  function closeCompleteSpecialJobModal() {
    const modal = document.getElementById('completeSpecialJobModal');
    if (modal) {
      modal.classList.remove('is-active');
      modal.style.display = 'none';
    }
    state.currentJobAction = null;
  }
  window.closeCompleteSpecialJobModal = closeCompleteSpecialJobModal;

  async function submitCompleteSpecialJob() {
    if (!state.currentJobAction) return;
    if (!state.photoDraft.after.length) {
      showToast('काम पूरा करने के लिए कम से कम एक बाद की फोटो जोड़ें।', 'error');
      return;
    }
    const edit = document.getElementById('completeJobEditStage');
    const confirm = document.getElementById('completeJobConfirmStage');
    const summary = document.getElementById('completeJobConfirmSummary');
    const photos = document.getElementById('completeJobConfirmPhotos');
    if (summary) summary.textContent = `${state.photoDraft.after.length} फोटो · ${document.getElementById('completeJobNotes')?.value.trim() || 'कोई टिप्पणी नहीं'}`;
    if (photos) photos.innerHTML = state.photoDraft.after.map((photo, i) => `<img src="${photo.dataUrl}" alt="After photo ${i + 1}" style="width:72px;height:60px;object-fit:cover;border-radius:8px;">`).join('');
    if (edit) edit.hidden = true;
    if (confirm) confirm.hidden = false;
  }
  window.submitCompleteSpecialJob = submitCompleteSpecialJob;
  window.confirmCompleteSpecialJob = async function () {
    if (!state.currentJobAction) return;
    const { jobId } = state.currentJobAction;
    const button = document.getElementById('btnConfirmCompleteJob');
    if (button) button.disabled = true;
    await confirmCompleteSpecialJobDirect(jobId);
    if (button) button.disabled = false;
  };

  async function confirmCompleteSpecialJobDirect(jobId) {
    try {
      const punchLoc = await captureSoftPunchLocation();
      const res = await apiCall('completeSpecialJob', Object.assign({
        jobId,
        staffId: state.activeStaffId,
        outcome: 'completed',
        photos: state.photoDraft.after.map(({ base64, mimeType }) => ({ base64, mimeType })),
        notes: document.getElementById('completeJobNotes')?.value.trim() || ''
      }, punchLoc));
      if (res && res.success) {
        showToast('काम सफलता से पूरा हुआ! ✓', 'success');
        const confirm = document.getElementById('completeJobConfirmStage');
        const success = document.getElementById('completeJobSuccessStage');
        if (confirm) confirm.hidden = true;
        if (success) success.hidden = false;
        await loadStaffJobs();
        window.setTimeout(closeCompleteSpecialJobModal, 1100);
      } else {
        const error = document.getElementById('completeJobConfirmError');
        if (error) { error.textContent = (res && res.error) || 'पूरा करने में त्रुटि'; error.hidden = false; }
        showToast((res && res.error) || 'पूरा करने में त्रुटि', 'error');
      }
    } catch (err) {
      showToast('त्रुटि: ' + err.message, 'error');
    }
  }

  function openCancelJobModal(jobId) {
    state.currentJobAction = { jobId, type: 'cancel' };
    prewarmSoftPunchGps();
    const summaryEl = document.getElementById('cancelJobCustomerSummary');
    if (summaryEl) summaryEl.textContent = formatSpecialJobSummary(findSpecialJobById(jobId));
    const reasonSel = document.getElementById('cancelJobReasonSelect');
    if (reasonSel) reasonSel.value = '';
    const remarksInp = document.getElementById('cancelJobRemarksInput');
    if (remarksInp) remarksInp.value = '';
    const errEl = document.getElementById('cancelJobErrorMsg');
    if (errEl) { errEl.textContent = ''; errEl.style.display = 'none'; }
    const modal = document.getElementById('cancelSpecialJobModal');
    if (modal) {
      modal.classList.add('is-active');
      modal.style.display = 'flex';
    }
  }
  window.openCancelJobModal = openCancelJobModal;

  function closeCancelSpecialJobModal() {
    const modal = document.getElementById('cancelSpecialJobModal');
    if (modal) {
      modal.classList.remove('is-active');
      modal.style.display = 'none';
    }
    state.currentJobAction = null;
  }
  window.closeCancelSpecialJobModal = closeCancelSpecialJobModal;

  async function submitCancelSpecialJob() {
    if (!state.currentJobAction) return;
    const { jobId } = state.currentJobAction;
    const reasonSel = document.getElementById('cancelJobReasonSelect');
    const remarksInp = document.getElementById('cancelJobRemarksInput');
    const errEl = document.getElementById('cancelJobErrorMsg');
    const reason = (reasonSel ? reasonSel.value : '').trim();
    const remarks = (remarksInp ? remarksInp.value : '').trim();

    if (!reason) {
      if (errEl) {
        errEl.textContent = 'कृपया एक कारण चुनें।';
        errEl.style.display = 'block';
      }
      return;
    }
    if (errEl) { errEl.textContent = ''; errEl.style.display = 'none'; }

    const submitBtn = document.getElementById('btnSubmitCancelJob');
    if (submitBtn) submitBtn.disabled = true;
    try {
      const punchLoc = await captureSoftPunchLocation();
      const res = await apiCall('failServiceJob', Object.assign({
        jobId,
        staffId: state.activeStaffId,
        reason,
        failureReason: reason,
        remarks,
        failureRemarks: remarks
      }, punchLoc));
      if (res && res.success) {
        showToast('अपवाद रिपोर्ट दर्ज हो गई ✓', 'info');
        closeCancelSpecialJobModal();
        await loadStaffJobs();
      } else {
        const msg = (res && res.error) || 'अपवाद दर्ज करने में त्रुटि';
        if (errEl) { errEl.textContent = msg; errEl.style.display = 'block'; }
        showToast(msg, 'error');
      }
    } catch (err) {
      if (errEl) { errEl.textContent = err.message; errEl.style.display = 'block'; }
      showToast('त्रुटि: ' + err.message, 'error');
    } finally {
      if (submitBtn) submitBtn.disabled = false;
    }
  }
  window.submitCancelSpecialJob = submitCancelSpecialJob;

  // 13. Camera & Proof helpers
  function openCleaningCamera(jobId) {
    const job = (state.dccJobs || []).find((item, index) => String(item.dccJobId || item.id || item.job_id || item.vehicleId) === String(jobId) || String(index) === String(jobId));
    if (!job) {
      showToast('यह रूट स्टॉप नहीं मिला। सूची रीफ़्रेश करके फिर प्रयास करें।', 'error');
      return;
    }
    state.currentJobAction = { jobId: job.dccJobId || job.id || job.job_id, vehicleId: job.vehicleId || job.vehicle_id || job.vehicles?.[0]?.id, customerId: job.customerId || job.customer_id, job, type: 'dcc_proof' };
    state.cleaningPhotoBase64 = '';
    const video = document.getElementById('cleaningCameraFeed');
    const preview = document.getElementById('cameraPreviewImg');
    const captureView = document.getElementById('cameraCaptureView');
    const reviewView = document.getElementById('cameraReviewView');
    const uploadingView = document.getElementById('cameraUploadingView');
    const fileInput = document.getElementById('cameraNativeFileInput');
    const carNotPresentCheck = document.getElementById('cameraCarNotPresentCheck');
    const nonCompletionBox = document.getElementById('cameraNonCompletionReasonBox');
    if (carNotPresentCheck) carNotPresentCheck.checked = false;
    if (nonCompletionBox) nonCompletionBox.style.display = 'none';
    if (typeof window.handleCarNotPresentToggle === 'function') window.handleCarNotPresentToggle(carNotPresentCheck);
    if (video) video.style.display = 'block';
    if (preview) preview.removeAttribute('src');
    if (captureView) captureView.style.display = 'block';
    if (reviewView) reviewView.style.display = 'none';
    if (uploadingView) uploadingView.style.display = 'none';
    if (fileInput) fileInput.value = '';
    const customer = document.getElementById('cameraModalCustName');
    const vehicle = document.getElementById('cameraModalVehInfo');
    if (customer) customer.textContent = job.customerName || job.customer_name || job.name || 'कार सफाई फोटो';
    if (vehicle) vehicle.textContent = job.vehicle || job.registration_no || job.vehicles?.[0]?.registrationNo || 'गाड़ी नंबर';
    const status = document.getElementById('cameraGuideText');
    if (status) status.textContent = 'पूरी गाड़ी को फ्रेम में रखें';
    const modal = document.getElementById('cleaningCameraModal');
    if (modal) {
      modal.classList.add('is-active');
      modal.style.display = 'flex';
    }
    prewarmSoftPunchGps();
    startCleaningCamera();
  }
  window.openCleaningCamera = openCleaningCamera;

  async function startCleaningCamera() {
    stopCleaningCamera();
    const video = document.getElementById('cleaningCameraFeed');
    const guide = document.getElementById('cameraGuideText');
    const fallback = document.getElementById('lblCameraFallback');
    if (!video) return;
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      if (guide) guide.textContent = 'कैमरा उपलब्ध नहीं है। फ़ोन कैमरा से फोटो चुनें।';
      if (fallback) fallback.style.display = 'inline-flex';
      return;
    }
    try {
      try {
        state.cameraStream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: state.cameraFacingMode } },
          audio: false
        });
      } catch (constraintErr) {
        if (constraintErr && (constraintErr.name === 'OverconstrainedError' || constraintErr.name === 'ConstraintNotSatisfiedError')) {
          state.cameraStream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        } else {
          throw constraintErr;
        }
      }
      video.srcObject = state.cameraStream;
      video.style.display = 'block';
      await video.play();
      if (guide) guide.textContent = 'पूरी गाड़ी को फ्रेम में रखें';
      if (fallback) fallback.style.display = 'inline-flex';
    } catch (err) {
      video.srcObject = null;
      video.style.display = 'none';
      if (guide) guide.textContent = err && (err.name === 'NotAllowedError' || err.name === 'PermissionDeniedError')
        ? 'कैमरा अनुमति बंद है। अनुमति दें या फ़ोन कैमरा से फोटो चुनें।'
        : 'कैमरा शुरू नहीं हुआ। फ़ोन कैमरा से फोटो चुनें।';
      if (fallback) fallback.style.display = 'inline-flex';
    }
  }

  function stopCleaningCamera() {
    if (state.cameraStream) state.cameraStream.getTracks().forEach(track => track.stop());
    state.cameraStream = null;
    const video = document.getElementById('cleaningCameraFeed');
    if (video) video.srcObject = null;
  }

  function closeCleaningCameraModal() {
    stopCleaningCamera();
    const modal = document.getElementById('cleaningCameraModal');
    if (modal) {
      modal.classList.remove('is-active');
      modal.style.display = 'none';
    }
    state.currentJobAction = null;
  }
  window.closeCleaningCameraModal = closeCleaningCameraModal;

  function openVehiclePhotoModal(photoUrl, title) {
    const modal = document.getElementById('imageModal');
    const img = document.getElementById('imageModalImg');
    const newTab = document.getElementById('imageModalOpenNewTab');
    const titleEl = document.getElementById('imageModalTitleText');
    const noPhotoBox = document.getElementById('imageModalNoPhoto');
    if (!modal) return;
    if (titleEl) {
      titleEl.innerHTML = '<span class="material-symbols-outlined" style="font-size: 18px; vertical-align: middle; margin-right: 6px;" aria-hidden="true">directions_car</span>' + escapeHtml(title || 'Vehicle Photo');
    }
    if (photoUrl) {
      if (img) {
        img.src = photoUrl;
        img.style.display = 'block';
      }
      if (noPhotoBox) noPhotoBox.style.display = 'none';
      if (newTab) {
        newTab.href = photoUrl;
        newTab.style.display = 'inline-block';
      }
    } else {
      if (img) img.style.display = 'none';
      if (noPhotoBox) noPhotoBox.style.display = 'block';
      if (newTab) newTab.style.display = 'none';
    }
    modal.style.display = 'flex';
  }
  window.openVehiclePhotoModal = openVehiclePhotoModal;

  function closeImageModal() {
    const modal = document.getElementById('imageModal');
    if (modal) modal.style.display = 'none';
  }
  window.closeImageModal = closeImageModal;

  function snapCleaningPhoto() {
    const video = document.getElementById('cleaningCameraFeed');
    if (!video || !video.videoWidth || !video.videoHeight) {
      showToast('कैमरा तैयार नहीं है। फ़ोन कैमरा से फोटो चुनें।', 'warning');
      return;
    }
    const maxWidth = 1600;
    const scale = Math.min(1, maxWidth / video.videoWidth);
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
    state.cleaningPhotoBase64 = canvas.toDataURL('image/jpeg', 0.82).split(',')[1];
    state.cleaningPhotoMimeType = 'image/jpeg';
    showCleaningPhotoReview('data:image/jpeg;base64,' + state.cleaningPhotoBase64);
  }
  window.snapCleaningPhoto = snapCleaningPhoto;
  function showCleaningPhotoReview(dataUrl) {
    const preview = document.getElementById('cameraPreviewImg');
    const captureView = document.getElementById('cameraCaptureView');
    const reviewView = document.getElementById('cameraReviewView');
    if (preview) preview.src = dataUrl;
    if (captureView) captureView.style.display = 'none';
    if (reviewView) reviewView.style.display = 'block';
    const job = state.currentJobAction && state.currentJobAction.job || {};
    const car = document.getElementById('reviewCarTag');
    const cust = document.getElementById('reviewCustTag');
    const staff = document.getElementById('reviewStaffTag');
    const time = document.getElementById('reviewTimeTag');
    if (car) car.textContent = job.vehicle || job.registration_no || job.vehicles?.[0]?.registrationNo || 'गाड़ी';
    if (cust) cust.textContent = job.customerName || job.customer_name || job.name || 'ग्राहक';
    if (staff) staff.textContent = state.activeStaffName || 'स्टाफ';
    if (time) time.textContent = new Date().toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
    stopCleaningCamera();
  }
  function retakeCleaningPhoto() {
    state.cleaningPhotoBase64 = '';
    const captureView = document.getElementById('cameraCaptureView');
    const reviewView = document.getElementById('cameraReviewView');
    const preview = document.getElementById('cameraPreviewImg');
    if (captureView) captureView.style.display = 'block';
    if (reviewView) reviewView.style.display = 'none';
    if (preview) preview.removeAttribute('src');
    startCleaningCamera();
  }
  window.retakeCleaningPhoto = retakeCleaningPhoto;
  function flipCleaningCamera() {
    state.cameraFacingMode = state.cameraFacingMode === 'environment' ? 'user' : 'environment';
    startCleaningCamera();
  }
  window.flipCleaningCamera = flipCleaningCamera;

  function handleCarNotPresentToggle(input) {
    const checked = Boolean(input && input.checked);
    const row = document.getElementById('cameraCarNotPresentTagRow');
    const badge = document.getElementById('cameraCarNotPresentBadge');
    const reasonBox = document.getElementById('cameraNonCompletionReasonBox');
    const confirmLabel = document.getElementById('btnConfirmCleanPhotoLabel');
    if (row) row.classList.toggle('is-checked', checked);
    if (badge) badge.style.display = checked ? 'inline-block' : 'none';
    if (reasonBox) reasonBox.style.display = checked ? 'block' : 'none';
    if (confirmLabel) confirmLabel.textContent = checked ? 'दर्ज करें: सफाई नहीं हो पाई' : 'पुष्टि करें और सहेजें';
  }
  window.handleCarNotPresentToggle = handleCarNotPresentToggle;

  async function confirmAndSaveCleaningPhoto() {
    if (!state.currentJobAction) return;
    if (state.isSavingCleaningPhoto) return;
    const { vehicleId, customerId } = state.currentJobAction;
    if (!state.cleaningPhotoBase64) {
      showToast('पहले गाड़ी या खाली पार्किंग का फोटो लें।', 'warning');
      return;
    }
    state.isSavingCleaningPhoto = true;
    const carNotPresent = Boolean(document.getElementById('cameraCarNotPresentCheck')?.checked);
    const reason = document.getElementById('cameraNonCompletionReasonSelect')?.value || '';
    const notes = document.getElementById('cameraNonCompletionNotes')?.value || '';
    const captureView = document.getElementById('cameraCaptureView');
    const reviewView = document.getElementById('cameraReviewView');
    const uploadingView = document.getElementById('cameraUploadingView');
    if (captureView) captureView.style.display = 'none';
    if (reviewView) reviewView.style.display = 'none';
    if (uploadingView) uploadingView.style.display = 'block';
    try {
      const jobForShare = state.currentJobAction.job;
      const completedAtDevice = new Date().toISOString();
      const punchLoc = await captureSoftPunchLocation();
      const res = await apiCall('recordDailyCleanWithPhoto', Object.assign({
        vehicleId,
        customerId,
        staffId: state.activeStaffId,
        photoBase64: state.cleaningPhotoBase64,
        mimeType: state.cleaningPhotoMimeType,
        completedAtDevice,
        carNotPresent,
        tag: carNotPresent ? 'car_not_present' : null,
        status: carNotPresent ? 'car_not_present' : 'completed',
        notes: [carNotPresent ? reason : '', notes].filter(Boolean).join(': ')
      }, punchLoc));
      if (res && res.success) {
        showToast(carNotPresent
          ? 'खाली पार्किंग का फोटो और कारण दर्ज हुआ।'
          : res.photoReplaced ? 'नई फोटो सर्वर पर सेव हुई और पुरानी फोटो बदल दी गई।' : 'सफाई पूरी हुई और फोटो प्रमाण सुरक्षित हुआ।', 'success');
        const uploadedPhoto = res.photoUrl || `data:${state.cleaningPhotoMimeType};base64,${state.cleaningPhotoBase64}`;
        const preloadedPhoto = buildCleaningPhotoFileFromBase64(
          state.cleaningPhotoBase64,
          state.cleaningPhotoMimeType,
          jobForShare && (jobForShare.vehicle || jobForShare.registration_no)
        );
        const sharedJob = Object.assign({}, jobForShare, {
          status: carNotPresent ? 'car_not_available' : 'completed',
          carNotAvailable: carNotPresent,
          carNotPresent,
          completedAt: (res && res.completedAt) || completedAtDevice
        });
        window.setTimeout(() => shareCleaningPhotoToWhatsApp(sharedJob, uploadedPhoto, { automatic: true, preloadedPhoto }), 400);
        state.cleaningPhotoBase64 = '';
        const nativeInp = document.getElementById('cameraNativeFileInput');
        if (nativeInp) nativeInp.value = '';
        closeCleaningCameraModal();
        await loadStaffJobs();
      } else {
        if (uploadingView) uploadingView.style.display = 'none';
        if (reviewView) reviewView.style.display = 'block';
        showToast((res && res.error) || 'फोटो सेव नहीं हुआ। फिर प्रयास करें।', 'error');
        return;
      }
    } catch (err) {
      if (uploadingView) uploadingView.style.display = 'none';
      if (reviewView) reviewView.style.display = 'block';
      showToast('फोटो सहेजने में त्रुटि: ' + err.message, 'error');
      return;
    } finally {
      if (uploadingView && uploadingView.style.display === 'block' && state.cleaningPhotoBase64) closeCleaningCameraModal();
      state.isSavingCleaningPhoto = false;
    }
  }
  window.confirmAndSaveCleaningPhoto = confirmAndSaveCleaningPhoto;

  function processSelectedImageFile(file, onSuccess) {
    if (!file) return;
    const fType = String(file.type || '').toLowerCase();
    const fName = String(file.name || '').toLowerCase();
    const isImageLike = !fType || fType.startsWith('image/') || /\.(jpe?g|png|webp|heic|heif)$/i.test(fName);
    if (!isImageLike) {
      showToast('कृपया एक मान्य फोटो फ़ाइल (JPEG/PNG/WebP) चुनें।', 'error');
      return;
    }

    const renderToJpeg = (srcUrl, revokeFn) => {
      const image = new Image();
      image.onload = function () {
        try {
          const maxDim = Math.max(image.width || 1, image.height || 1);
          const scale = Math.min(1, 1280 / maxDim);
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, Math.round(image.width * scale));
          canvas.height = Math.max(1, Math.round(image.height * scale));
          canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
          onSuccess(dataUrl);
        } finally {
          if (revokeFn) revokeFn();
        }
      };
      image.onerror = () => {
        if (revokeFn) revokeFn();
        showToast('फोटो खोला नहीं जा सका। दूसरा फोटो चुनें।', 'error');
      };
      image.src = srcUrl;
    };

    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      const objUrl = URL.createObjectURL(file);
      renderToJpeg(objUrl, () => URL.revokeObjectURL(objUrl));
      return;
    }

    const reader = new FileReader();
    reader.onload = () => renderToJpeg(reader.result, null);
    reader.onerror = () => showToast('फोटो पढ़ा नहीं जा सका। फिर प्रयास करें।', 'error');
    reader.readAsDataURL(file);
  }

  function handleNativeCameraFile(input) {
    const targetEl = input && input.target ? input.target : input;
    const file = targetEl && targetEl.files && targetEl.files[0];
    if (!file) return;
    processSelectedImageFile(file, (dataUrl) => {
      state.cleaningPhotoBase64 = dataUrl.split(',')[1];
      state.cleaningPhotoMimeType = 'image/jpeg';
      showCleaningPhotoReview(dataUrl);
    });
    if (targetEl && 'value' in targetEl) targetEl.value = '';
  }
  window.handleNativeCameraFile = handleNativeCameraFile;
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && state.cameraStream) stopCleaningCamera();
  });
  function resetJobPhotoPicker(type) {
    const prefix = type === 'start' ? 'startJob' : 'completeJob';
    const input = document.getElementById(type === 'start' ? 'startJobPhotoInput' : 'completeJobPhotoInput');
    const preview = document.getElementById(`${prefix}PhotosPreview`);
    const count = document.getElementById(`${prefix}PhotoCountHint`);
    const draft = type === 'start' ? state.photoDraft.before : state.photoDraft.after;
    if (input) input.value = '';
    if (preview) preview.innerHTML = '';
    if (count) count.textContent = `0 / 2 फोटो चुनी गई`;
    draft.length = 0;
  }
  function handleStaffJobPhotoSelect(input, type) {
    const targetEl = input && input.target ? input.target : input;
    const file = targetEl && targetEl.files && targetEl.files[0];
    if (!file) return;
    const draft = type === 'start' ? state.photoDraft.before : state.photoDraft.after;
    if (draft.length >= 2) {
      showToast('अधिकतम 2 फोटो चुनी जा सकती हैं।', 'error');
      if (targetEl) targetEl.value = '';
      return;
    }
    processSelectedImageFile(file, (dataUrl) => {
      if (draft.length >= 2) return;
      draft.push({ base64: dataUrl.split(',')[1], mimeType: 'image/jpeg', dataUrl });
      const prefix = type === 'start' ? 'startJob' : 'completeJob';
      const preview = document.getElementById(`${prefix}PhotosPreview`);
      const count = document.getElementById(`${prefix}PhotoCountHint`);
      if (preview) preview.innerHTML = draft.map((photo, i) => `<div style="position:relative"><img src="${photo.dataUrl}" alt="${type} photo ${i + 1}" style="width:76px;height:64px;object-fit:cover;border-radius:8px"><button type="button" aria-label="Remove photo ${i + 1}" onclick="removeStaffJobPhoto('${type}',${i})" style="position:absolute;right:2px;top:2px;border:0;border-radius:50%;background:#111827;color:white;width:22px;height:22px">×</button></div>`).join('');
      if (count) count.textContent = `${draft.length} / 2 फोटो चुनी गई`;
    });
    if (targetEl && 'value' in targetEl) targetEl.value = '';
  }
  window.removeStaffJobPhoto = function (type, index) {
    const draft = type === 'start' ? state.photoDraft.before : state.photoDraft.after;
    draft.splice(index, 1);
    const prefix = type === 'start' ? 'startJob' : 'completeJob';
    const preview = document.getElementById(`${prefix}PhotosPreview`);
    const count = document.getElementById(`${prefix}PhotoCountHint`);
    if (preview) preview.innerHTML = draft.map((photo, i) => `<div style="position:relative"><img src="${photo.dataUrl}" alt="${type} photo ${i + 1}" style="width:76px;height:64px;object-fit:cover;border-radius:8px"><button type="button" aria-label="Remove photo ${i + 1}" onclick="removeStaffJobPhoto('${type}',${i})" style="position:absolute;right:2px;top:2px;border:0;border-radius:50%;background:#111827;color:white;width:22px;height:22px">×</button></div>`).join('');
    if (count) count.textContent = `${draft.length} / 2 फोटो चुनी गई`;
  };
  function handleStartJobPhotoSelect(input) { handleStaffJobPhotoSelect(input, 'start'); }
  window.handleStartJobPhotoSelect = handleStartJobPhotoSelect;
  function handleCompleteJobPhotoSelect(input) { handleStaffJobPhotoSelect(input, 'complete'); }
  window.handleCompleteJobPhotoSelect = handleCompleteJobPhotoSelect;
  function returnToCompleteJobEdit() {
    const edit = document.getElementById('completeJobEditStage');
    const confirm = document.getElementById('completeJobConfirmStage');
    if (edit) edit.hidden = false;
    if (confirm) confirm.hidden = true;
  }
  window.returnToCompleteJobEdit = returnToCompleteJobEdit;

  // 14. Search
  function handleStaffSearch(query) {
    state.searchQuery = (query || '').trim();
    const clearBtn = document.getElementById('btnStaffSearchClear');
    if (clearBtn) clearBtn.style.display = state.searchQuery ? 'inline-flex' : 'none';
    applyFiltersAndRender();
  }
  window.handleStaffSearch = handleStaffSearch;

  function clearStaffSearch() {
    const input = document.getElementById('staffSearchInput');
    const clearBtn = document.getElementById('btnStaffSearchClear');
    if (input) input.value = '';
    if (clearBtn) clearBtn.style.display = 'none';
    state.searchQuery = '';
    applyFiltersAndRender();
  }
  window.clearStaffSearch = clearStaffSearch;

  // 15. Address & Other Modals
  function closeAddressModal() {
    const modal = document.getElementById('addressViewModal') || document.getElementById('addressModal');
    if (modal) {
      modal.classList.remove('is-active');
      modal.style.display = 'none';
    }
  }
  window.closeAddressModal = closeAddressModal;

  function handleStaticBackdropClick(event, modalId) {
    if (!event || event.target !== event.currentTarget) return;
    const modal = document.getElementById(modalId);
    if (!modal) return;
    modal.classList.remove('is-active');
    modal.style.display = 'none';
  }
  window.handleStaticBackdropClick = handleStaticBackdropClick;

  function copyLocationAddress(text) {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text);
      showToast('पता कॉपी किया गया', 'success');
    }
  }
  window.copyLocationAddress = copyLocationAddress;

  // 16. Language & Theme Settings
  function updateSettingsPrefButtons() {
    const lang = (localStorage.getItem('cwp_lang') || 'hi').toLowerCase();
    const isEn = lang.startsWith('en');
    const btnLangHi = document.getElementById('btnPrefLangHi');
    const btnLangEn = document.getElementById('btnPrefLangEn');
    if (btnLangHi) btnLangHi.classList.toggle('active', !isEn);
    if (btnLangEn) btnLangEn.classList.toggle('active', isEn);

    const theme = localStorage.getItem('cwp_theme') || 'light';
    const isDark = (theme === 'dark');
    const btnLight = document.getElementById('btnPrefThemeLight');
    const btnDark = document.getElementById('btnPrefThemeDark');
    if (btnLight) btnLight.classList.toggle('active', !isDark);
    if (btnDark) btnDark.classList.toggle('active', isDark);

    document.body.classList.toggle('dark-theme', isDark);
    document.body.classList.toggle('theme-dark', isDark);
  }
  window.updateSettingsPrefButtons = updateSettingsPrefButtons;

  function setAppThemeMode(theme) {
    state.theme = theme;
    localStorage.setItem('cwp_theme', theme);
    updateSettingsPrefButtons();
    try { window.dispatchEvent(new CustomEvent('cwp:staff-portal-shown', { detail: { staffId: state.activeStaffId } })); } catch (_) {}
  }
  window.setAppThemeMode = setAppThemeMode;

  function selectAppLanguage(lang, event) {
    state.lang = lang;
    localStorage.setItem('cwp_lang', lang);
    updateSettingsPrefButtons();
    if (typeof window.updateLabels === 'function') {
      window.updateLabels();
    }
  }
  window.selectAppLanguage = selectAppLanguage;

  // 17. Telemetry & Ping Response Loop (GPS Heartbeat + Real-Time SSE)
  let telemetryTimer = null;
  let pingEventSource = null;
  let visibilityListenerAttached = false;
  const inFlightPingIds = new Set();

  function cacheGpsCoords(coords) {
    if (!coords || !Number.isFinite(coords.latitude) || !Number.isFinite(coords.longitude)) return null;
    const entry = {
      latitude: coords.latitude,
      longitude: coords.longitude,
      accuracy: Number.isFinite(coords.accuracy) ? coords.accuracy : null,
      capturedAt: Date.now()
    };
    state.lastKnownGps = entry;
    return entry;
  }

  function prewarmSoftPunchGps() {
    if (!navigator.geolocation) return;
    if (state.lastKnownGps && (Date.now() - state.lastKnownGps.capturedAt) < 60000) return;
    if (state.gpsPrewarmPromise) return;

    state.gpsPrewarmPromise = new Promise((resolve) => {
      try {
        navigator.geolocation.getCurrentPosition(
          (pos) => resolve({ ok: true, entry: cacheGpsCoords(pos && pos.coords) }),
          (err) => resolve({ ok: false, err }),
          { enableHighAccuracy: true, timeout: 6000, maximumAge: 30000 }
        );
      } catch (err) {
        resolve({ ok: false, err });
      }
    }).finally(() => {
      state.gpsPrewarmPromise = null;
    });
  }

  async function captureSoftPunchLocation(maxWaitMs = 2000) {
    const now = Date.now();
    if (state.lastKnownGps && (now - state.lastKnownGps.capturedAt) < 90000) {
      return {
        punchLatitude: state.lastKnownGps.latitude,
        punchLongitude: state.lastKnownGps.longitude,
        punchAccuracyMeters: state.lastKnownGps.accuracy,
        punchLocationStatus: 'captured'
      };
    }

    if (!navigator.geolocation) {
      return {
        punchLatitude: null,
        punchLongitude: null,
        punchAccuracyMeters: null,
        punchLocationStatus: 'gps_unsupported'
      };
    }

    const probePromise = state.gpsPrewarmPromise || new Promise((resolve) => {
      try {
        navigator.geolocation.getCurrentPosition(
          (pos) => resolve({ ok: true, entry: cacheGpsCoords(pos && pos.coords) }),
          (err) => resolve({ ok: false, err }),
          { enableHighAccuracy: true, timeout: maxWaitMs, maximumAge: 60000 }
        );
      } catch (err) {
        resolve({ ok: false, err });
      }
    });

    const timeoutPromise = new Promise((resolve) => {
      window.setTimeout(() => resolve({ ok: false, timedOut: true }), maxWaitMs);
    });

    const result = await Promise.race([probePromise, timeoutPromise]);
    if (result && result.ok && result.entry) {
      return {
        punchLatitude: result.entry.latitude,
        punchLongitude: result.entry.longitude,
        punchAccuracyMeters: result.entry.accuracy,
        punchLocationStatus: 'captured'
      };
    }

    if (state.lastKnownGps && (Date.now() - state.lastKnownGps.capturedAt) < 300000) {
      return {
        punchLatitude: state.lastKnownGps.latitude,
        punchLongitude: state.lastKnownGps.longitude,
        punchAccuracyMeters: state.lastKnownGps.accuracy,
        punchLocationStatus: 'cached_fallback'
      };
    }

    let status = 'gps_unavailable';
    if (result && result.timedOut) status = 'gps_timeout';
    else if (result && result.err && result.err.code === 1) status = 'gps_denied';
    else if (result && result.err && result.err.code === 3) status = 'gps_timeout';

    return {
      punchLatitude: null,
      punchLongitude: null,
      punchAccuracyMeters: null,
      punchLocationStatus: status
    };
  }

  function getCurrentGpsPosition() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        const err = new Error('Geolocation not supported');
        err.code = 'UNSUPPORTED';
        return reject(err);
      }
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 0
      });
    });
  }

  function hideGpsPromptBanner() {
    const existing = document.getElementById('cwpStaffGpsBanner');
    if (existing) existing.remove();
  }

  function showGpsPromptBanner(err, fromPing = false) {
    if (!state.activeStaffId || !state.token) return;
    const isEn = state.lang === 'en';
    const isDenied = err && err.code === 1;

    let banner = document.getElementById('cwpStaffGpsBanner');
    if (!banner) {
      banner = document.createElement('div');
      banner.id = 'cwpStaffGpsBanner';
      banner.setAttribute('role', 'alert');
      banner.style.cssText = 'position:fixed; top:12px; left:50%; transform:translateX(-50%); width:calc(100% - 24px); max-width:460px; background:#fffbeb; color:#92400e; border:1.5px solid #f59e0b; border-radius:14px; padding:12px 14px; z-index:99998; box-shadow:0 8px 24px rgba(15,23,42,0.18); display:flex; align-items:flex-start; gap:10px; font-family:inherit;';
      document.body.appendChild(banner);
    }

    const titleText = fromPing
      ? (isEn ? 'Admin requested your live location' : 'एडमिन ने आपकी लाइव लोकेशन मांगी है')
      : (isEn ? 'GPS / Location is turned off' : 'GPS / लोकेशन बंद है');

    const descText = isDenied
      ? (isEn
          ? 'Location permission is blocked. Allow Location in browser settings, then tap Retry.'
          : 'लोकेशन अनुमति ब्लॉक है। ब्राउज़र सेटिंग में Location अनुमति दें, फिर Retry दबाएं।')
      : (isEn
          ? 'Please turn ON device GPS/Location so live tracking and pings work.'
          : 'कृपया अपने फोन का GPS / Location ऑन करें ताकि लाइव ट्रैकिंग और पिंग काम कर सके।');

    const btnLabel = isEn ? 'Turn On GPS / Retry' : 'GPS ऑन करें / पुनः प्रयास';

    banner.innerHTML = `
      <span class="material-symbols-outlined" style="font-size:22px; color:#d97706; flex-shrink:0; margin-top:2px;" aria-hidden="true">location_off</span>
      <div style="flex:1; min-width:0;">
        <div style="font-size:13px; font-weight:700; color:#78350f; margin-bottom:2px;">${escapeHtml(titleText)}</div>
        <div style="font-size:12px; line-height:1.35; color:#92400e; margin-bottom:8px;">${escapeHtml(descText)}</div>
        <div style="display:flex; align-items:center; gap:8px;">
          <button type="button" id="btnStaffRetryGps" style="background:#d97706; color:#fff; border:none; border-radius:8px; padding:6px 12px; font-size:12px; font-weight:600; cursor:pointer; display:inline-flex; align-items:center; gap:4px;">
            <span class="material-symbols-outlined" style="font-size:15px;" aria-hidden="true">my_location</span>
            <span>${escapeHtml(btnLabel)}</span>
          </button>
        </div>
      </div>
      <button type="button" id="btnStaffDismissGps" aria-label="Close" style="background:transparent; border:none; color:#92400e; font-size:18px; line-height:1; cursor:pointer; padding:2px 4px;">&times;</button>
    `;

    const retryBtn = document.getElementById('btnStaffRetryGps');
    if (retryBtn) {
      retryBtn.onclick = async () => {
        retryBtn.disabled = true;
        await requestGpsAndSync(true);
        if (document.body.contains(retryBtn)) retryBtn.disabled = false;
      };
    }
    const dismissBtn = document.getElementById('btnStaffDismissGps');
    if (dismissBtn) {
      dismissBtn.onclick = hideGpsPromptBanner;
    }
  }

  async function fulfillPingsWithGps(pings, notifyOnSuccess = false) {
    if (!state.activeStaffId || !state.token || !Array.isArray(pings) || pings.length === 0) return;

    const freshPings = pings.filter((p) => p && p.id && !inFlightPingIds.has(p.id));
    if (freshPings.length === 0) return;

    freshPings.forEach((p) => inFlightPingIds.add(p.id));
    try {
      const pos = await getCurrentGpsPosition();
      hideGpsPromptBanner();
      cacheGpsCoords(pos.coords);
      const { latitude, longitude, accuracy, speed, heading } = pos.coords;

      let responded = false;
      for (const ping of freshPings) {
        const res = await apiCall('respondToLocationPing', {
          pingId: ping.id,
          latitude,
          longitude,
          accuracy,
          speed,
          heading
        });
        if (res && res.success) responded = true;
      }

      if (responded && notifyOnSuccess) {
        const msg = state.lang === 'en'
          ? 'Location ping received — GPS coordinates sent.'
          : 'लोकेशन पिंग प्राप्त — आपकी GPS लोकेशन भेजी गई।';
        showToast(msg, 'success');
      }
    } catch (err) {
      showGpsPromptBanner(err, true);
    } finally {
      freshPings.forEach((p) => inFlightPingIds.delete(p.id));
    }
  }

  async function checkPendingPings(notifyOnSuccess = false) {
    if (!state.activeStaffId || !state.token) return;
    try {
      const res = await apiCall('getPendingStaffPings');
      if (res && res.success && Array.isArray(res.pings) && res.pings.length > 0) {
        await fulfillPingsWithGps(res.pings, notifyOnSuccess);
      }
    } catch (_) {}
  }

  async function requestGpsAndSync(userTriggered = false) {
    if (!state.activeStaffId || !state.token) return;
    try {
      const pos = await getCurrentGpsPosition();
      hideGpsPromptBanner();
      cacheGpsCoords(pos.coords);
      const { latitude, longitude, accuracy, speed, heading } = pos.coords;
      state.lastHeartbeat = Date.now();
      await apiCall('recordStaffHeartbeat', {
        latitude,
        longitude,
        accuracy,
        speed,
        heading,
        triggerType: userTriggered ? 'manual_gps_retry' : 'heartbeat'
      });
      await checkPendingPings(userTriggered);
      if (userTriggered) {
        const msg = state.lang === 'en'
          ? 'GPS enabled and location updated.'
          : 'GPS चालू हो गया और लोकेशन अपडेट हो गई।';
        showToast(msg, 'success');
      }
    } catch (err) {
      showGpsPromptBanner(err, userTriggered);
    }
  }

  async function sendHeartbeat() {
    await requestGpsAndSync(false);
  }

  function handleVisibilityChange() {
    if (document.visibilityState === 'visible' && state.activeStaffId && state.token) {
      checkPendingPings(true);
      loadStaffJobs({ silent: true });
      if (!state.lastHeartbeat || (Date.now() - state.lastHeartbeat) >= 30000) {
        sendHeartbeat();
      }
    }
  }

  function startPingSseStream() {
    if (typeof EventSource === 'undefined') return;
    if (typeof navigator !== 'undefined' && navigator.userAgent && navigator.userAgent.indexOf('Headless') !== -1) return;
    if (!state.activeStaffId || !state.token) return;

    if (pingEventSource) {
      try { pingEventSource.close(); } catch (_) {}
      pingEventSource = null;
    }

    try {
      const sseUrl = `/api/staff-ping-stream?staffId=${encodeURIComponent(state.activeStaffId)}&token=${encodeURIComponent(state.token)}`;
      pingEventSource = new EventSource(sseUrl);
      pingEventSource.onmessage = (event) => {
        try {
          const data = JSON.parse(event.data);
          if (data && data.type === 'LOCATION_PING' && Array.isArray(data.pings) && data.pings.length > 0) {
            fulfillPingsWithGps(data.pings, true);
          }
        } catch (_) {}
      };
    } catch (_) {}
  }

  function stopTelemetryLoop() {
    stopJobSyncLoop();
    if (telemetryTimer) {
      clearInterval(telemetryTimer);
      telemetryTimer = null;
    }
    if (pingEventSource) {
      try { pingEventSource.close(); } catch (_) {}
      pingEventSource = null;
    }
    if (visibilityListenerAttached) {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      visibilityListenerAttached = false;
    }
    hideGpsPromptBanner();
  }

  function startTelemetryLoop() {
    stopTelemetryLoop();
    sendHeartbeat();
    telemetryTimer = setInterval(sendHeartbeat, 60000);
    startJobSyncLoop();
    startPingSseStream();
    if (!visibilityListenerAttached) {
      document.addEventListener('visibilitychange', handleVisibilityChange);
      visibilityListenerAttached = true;
    }
  }

  // 18. Auto-initialization on load
  document.addEventListener('DOMContentLoaded', async () => {
    updateSettingsPrefButtons();

    // Check existing authentication
    if (state.activeStaffId && state.token) {
      showStaffPortal();
      await loadStaffJobs();
      startTelemetryLoop();
    } else {
      hideStaffPortal();
    }

    // Attach search input event listener
    const searchInput = document.getElementById('staffSearchInput');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => handleStaffSearch(e.target.value));
    }

    // Attach login form event listener if exists
    const loginForm = document.getElementById('staffAuthForm');
    if (loginForm) {
      loginForm.addEventListener('submit', handleStaffAuthSubmit);
    }
  });

  // Phase 7 — Staff PWA Workforce Self-Scope Helpers (no payroll/settlement exposure)
  window.CWP_STAFF_WORKFORCE = {
    async fetchToday() {
      const res = await fetch('/api/v1/workforce/me/today', { credentials: 'same-origin' });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error((json.error && json.error.message) || 'Failed to load today');
      return json.data;
    },
    async fetchAssignments(date) {
      const qs = date ? `?date=${encodeURIComponent(date)}` : '';
      const res = await fetch(`/api/v1/workforce/me/assignments${qs}`, { credentials: 'same-origin' });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error((json.error && json.error.message) || 'Failed to load assignments');
      return json.data.assignments || [];
    },
    async acceptAssignment(assignmentId) {
      const m = document.cookie.match(/(?:^|;\s*)cwp_csrf=([^;]+)/);
      const csrf = m ? decodeURIComponent(m[1]) : '';
      const headers = { 'Content-Type': 'application/json' };
      if (csrf) headers['X-CSRF-Token'] = csrf;
      const res = await fetch(`/api/v1/workforce/me/assignments/${encodeURIComponent(assignmentId)}/accept`, {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body: '{}'
      });
      const json = await res.json();
      if (!res.ok || !json.success) throw new Error((json.error && json.error.message) || 'Failed to accept assignment');
      return json.data.assignment;
    }
  };

})(window, document);

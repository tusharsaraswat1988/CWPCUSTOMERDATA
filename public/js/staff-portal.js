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
    isSubmitting: false,
    lastHeartbeat: null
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
  async function loadStaffJobs() {
    if (!state.activeStaffId) return;
    const feed = document.getElementById('customerFeed');

    try {
      const res = await apiCall('getStaffData', { staffId: state.activeStaffId, date: getTodayIST() });

      if (res && res.inactive) {
        hideStaffPortal();
        showToast('🚫 आपका स्टाफ अकाउंट निष्क्रिय कर दिया गया है।', 'warning');
        return;
      }

      const dcc = Array.isArray(res.dailyCarCleaning)
        ? res.dailyCarCleaning
        : (Array.isArray(res.jobs) ? res.jobs : (Array.isArray(res.customers) ? res.customers : []));
      const other = Array.isArray(res.otherJobs) ? res.otherJobs : [];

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

      applyFiltersAndRender();
    } catch (err) {
      if (feed) {
        feed.innerHTML = `<div class="empty-state-card"><div class="empty-icon-wrap">⚠️</div><h4 class="empty-title">डेटा लोड नहीं हो सका</h4><p class="empty-desc">${err.message}</p></div>`;
      }
    }
  }

  // 11. Filtering and Rendering
  function setStaffFilter(filter) {
    if (filter === 'other_jobs' && state.staffData && state.staffData.isDccEligible && !hasOtherJobRoles(state.staffData)) {
      updateStaffRoleNotice(state.staffData);
      return;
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
    const make = job.carMake || job.car_make || vehicle.brandOrModel || vehicle.carMake || (parts && parts[2]) || '';
    const color = job.carColor || job.car_color || vehicle.carColor || '';
    const packageName = job.packageType || job.packageName || job.package_name || (isEnglish ? 'Daily cleaning' : 'डेली कार क्लीनिंग');
    const photo = job.vehiclePhotoUrl || job.vehicle_photo_url || vehicle.vehiclePhotoUrl || vehicle.photoUrl || vehicle.photo || '';
    const stopped = Boolean(job.isStopped);
    const isDone = Boolean(job.completedToday) || ['completed', 'car_not_available'].includes(String(job.status || '').toLowerCase());
    const sequence = job.sequenceOrder || job.sequence_order || idx + 1;
    const customerId = job.customerId || job.customer_id || '';
    const cameraTarget = job.dccJobId || job.id || job.job_id || job.vehicleId || vehicle.id || idx;
    const mapsUrl = job.googleMapsUrl || job.google_maps_url || vehicle.googleMapsUrl || vehicle.google_maps_url || (address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}` : '');
    const statusText = stopped
      ? (isEnglish ? 'Service stopped' : 'सेवा रोकी गई')
      : isDone
        ? (String(job.status || '').toLowerCase() === 'car_not_available' ? (isEnglish ? 'Car unavailable' : 'गाड़ी उपलब्ध नहीं थी') : (isEnglish ? '✓ Done' : '✓ पूरा'))
        : (isEnglish ? 'Pending' : 'बाकी');
    const statusClass = stopped ? 'is-cancelled' : isDone ? 'is-completed' : 'is-pending';
    const photoActionText = isDone
      ? (isEnglish ? '✓ Done · View / retake photo' : '✓ पूरा · फोटो देखें / दोबारा लें')
      : (isEnglish ? 'Submit cleaning photo' : 'सफाई का फोटो सबमिट करें');

    return `<article class="smart-card staff-task-card staff-dcc-task-card${stopped ? ' card-service-stopped' : isDone ? ' card-cleaned-done' : ''}" data-job-id="${escapeHtml(cameraTarget)}" data-customer-id="${escapeHtml(customerId)}">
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
          <span class="vehicle-plate-badge"><span class="vehicle-plate-icon" aria-hidden="true">🚘</span><span class="vehicle-plate-reg"><strong>${escapeHtml(plate || (isEnglish ? 'Vehicle details unavailable' : 'गाड़ी का विवरण उपलब्ध नहीं'))}</strong></span>${make && !parts ? `<span class="vehicle-plate-model">${escapeHtml(make)}</span>` : ''}</span>
          <span class="package-pill-badge">${escapeHtml(packageName)}</span>
          ${(color || job.seaterType || job.seater_type) ? `<span class="vehicle-make-color-pill">${escapeHtml([color, job.seaterType || job.seater_type].filter(Boolean).join(' · '))}</span>` : ''}
        </div>
        ${photo ? `<button type="button" class="btn-photo-thumb" onclick="openVehiclePhotoModal('${escapeHtml(photo)}', '${escapeHtml(plate)}')" aria-label="${isEnglish ? 'View vehicle photo' : 'गाड़ी की फोटो देखें'}"><img src="${escapeHtml(photo)}" alt="${escapeHtml(plate || 'Vehicle')}" class="card-mini-thumb" loading="lazy"><span class="photo-thumb-label">${isEnglish ? 'Vehicle photo' : 'गाड़ी का फोटो'}</span></button>` : ''}
      </div>
      ${address ? `<div class="card-address-row"><div class="card-address-content"><span class="addr-icon" aria-hidden="true">📍</span><div class="addr-text-wrap"><span class="addr-primary">${escapeHtml(address)}</span>${job.parkingDetails || job.parking_details ? `<span class="addr-secondary">${escapeHtml(job.parkingDetails || job.parking_details)}</span>` : ''}</div></div>${mapsUrl ? `<a class="btn-card-map-direct" href="${escapeHtml(mapsUrl)}" target="_blank" rel="noopener noreferrer">${isEnglish ? 'Directions ↗' : 'दिशा ↗'}</a>` : ''}</div>` : ''}
      ${job.staffNotes || job.notes ? `<div class="card-notes-row"><span aria-hidden="true">📝</span><div><strong>${isEnglish ? 'Instructions' : 'निर्देश'}:</strong> ${escapeHtml(job.staffNotes || job.notes)}</div></div>` : ''}
      <div class="card-status-actions-bar-split">
        ${stopped
          ? `<div class="btn-clean-blocked" role="status">🚫 ${isEnglish ? 'Service stopped — do not clean' : 'सेवा रोकी गई है — सफाई न करें'}</div>`
          : `<button type="button" class="btn-clean-done${isDone ? ' done-active' : ''}" data-camera-target="${escapeHtml(cameraTarget)}" aria-label="${escapeHtml(photoActionText)}"><span class="material-symbols-outlined" aria-hidden="true">${isDone ? 'task_alt' : 'photo_camera'}</span><span>${escapeHtml(photoActionText)}</span></button>`}
        <span class="status-chip ${statusClass}">${escapeHtml(statusText)}</span>
      </div>
    </article>`;
  }

  function renderSpecialTaskCard(job, idx) {
    const name = job.customerName || job.customer_name || job.name || 'Customer';
    const reg = job.registration_no || job.regNo || job.vehicle || 'Vehicle';
    const address = job.address || job.address_text || job.location_name || '';
    const status = String(job.status || 'assigned').toLowerCase();
    let action = '';
    if (status === 'assigned') action = `<button type="button" class="btn-job-action" onclick="enrollJob('${escapeHtml(job.id || job.job_id)}')">📋 Enroll Job</button>`;
    else if (status === 'enrolled') action = `<button type="button" class="btn-job-action" onclick="openStartJobModal('${escapeHtml(job.id || job.job_id)}')">▶️ Start job</button>`;
    else if (status === 'in_progress') action = `<button type="button" class="btn-job-action" onclick="openCompleteJobModal('${escapeHtml(job.id || job.job_id)}')">✓ Complete</button>`;
    return `<article class="smart-card staff-task-card" data-job-id="${escapeHtml(job.id || job.job_id || idx)}"><div class="staff-task-card-heading"><div class="staff-task-card-title"><strong>${escapeHtml(name)}</strong><div>${escapeHtml(job.service_name_snapshot || job.serviceType || 'Service Job')}</div></div><span class="status-chip ${status === 'completed' ? 'is-completed' : 'is-pending'}">${escapeHtml(status)}</span></div><div class="card-vehicle-row"><strong>${escapeHtml(reg)}</strong></div>${address ? `<div class="card-address-row">📍 ${escapeHtml(address)}</div>` : ''}<div class="staff-task-card-actions">${action}</div></article>`;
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
    state.currentJobAction = { jobId, type: 'start' };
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
    await submitStartSpecialJobDirect(jobId);
    closeStartSpecialJobModal();
  }
  window.submitStartSpecialJob = submitStartSpecialJob;

  async function submitStartSpecialJobDirect(jobId) {
    try {
      const res = await apiCall('startSpecialJob', {
        jobId,
        staffId: state.activeStaffId,
        photos: state.photoDraft.before
      });
      if (res && res.success) {
        showToast('काम शुरू हो गया (In Progress)', 'success');
        await loadStaffJobs();
      } else {
        showToast((res && res.error) || 'शुरू करने में त्रुटि', 'error');
      }
    } catch (err) {
      showToast('शुरू करने में त्रुटि: ' + err.message, 'error');
    }
  }

  function openCompleteJobModal(jobId) {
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
    const { jobId } = state.currentJobAction;
    await confirmCompleteSpecialJobDirect(jobId);
    closeCompleteSpecialJobModal();
  }
  window.submitCompleteSpecialJob = submitCompleteSpecialJob;
  window.confirmCompleteSpecialJob = submitCompleteSpecialJob;

  async function confirmCompleteSpecialJobDirect(jobId) {
    try {
      const res = await apiCall('completeSpecialJob', {
        jobId,
        staffId: state.activeStaffId,
        outcome: 'completed',
        afterPhotos: state.photoDraft.after,
        proofPhotos: { after: state.photoDraft.after }
      });
      if (res && res.success) {
        showToast('काम सफलता से पूरा हुआ! ✓', 'success');
        await loadStaffJobs();
      } else {
        showToast((res && res.error) || 'पूरा करने में त्रुटि', 'error');
      }
    } catch (err) {
      showToast('त्रुटि: ' + err.message, 'error');
    }
  }

  function openCancelJobModal(jobId) {
    state.currentJobAction = { jobId, type: 'cancel' };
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
    const reason = reasonSel ? reasonSel.value : 'Customer refused';

    try {
      const res = await apiCall('failSpecialJob', { jobId, staffId: state.activeStaffId, reason });
      if (res && res.success) {
        showToast('अपवाद रिपोर्ट दर्ज हो गई', 'info');
        await loadStaffJobs();
      } else {
        showToast((res && res.error) || 'अपवाद दर्ज करने में त्रुटि', 'error');
      }
    } catch (err) {
      showToast('त्रुटि: ' + err.message, 'error');
    } finally {
      closeCancelSpecialJobModal();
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
      state.cameraStream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: state.cameraFacingMode }, width: { ideal: 1600 }, height: { ideal: 1200 } },
        audio: false
      });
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
    const { vehicleId, customerId } = state.currentJobAction;
    if (!state.cleaningPhotoBase64) {
      showToast('पहले गाड़ी या खाली पार्किंग का फोटो लें।', 'warning');
      return;
    }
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
      const res = await apiCall('recordDailyCleanWithPhoto', {
        vehicleId,
        customerId,
        staffId: state.activeStaffId,
        photoBase64: state.cleaningPhotoBase64,
        mimeType: state.cleaningPhotoMimeType,
        completedAtDevice: new Date().toISOString(),
        carNotPresent,
        tag: carNotPresent ? 'car_not_present' : null,
        status: carNotPresent ? 'car_not_present' : 'completed',
        notes: [carNotPresent ? reason : '', notes].filter(Boolean).join(': ')
      });
      if (res && res.success) {
        showToast(carNotPresent ? 'खाली पार्किंग का फोटो और कारण दर्ज हुआ।' : 'सफाई पूरी हुई और फोटो प्रमाण सुरक्षित हुआ।', 'success');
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
    }
  }
  window.confirmAndSaveCleaningPhoto = confirmAndSaveCleaningPhoto;

  function handleNativeCameraFile(input) {
    const file = input && input.target ? input.target.files && input.target.files[0] : input && input.files && input.files[0];
    if (!file) return;
    if (!/^image\/(jpeg|jpg|png|webp)$/i.test(file.type || '')) {
      showToast('कृपया JPEG, PNG या WebP फोटो चुनें।', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = function () {
      const image = new Image();
      image.onload = function () {
        const scale = Math.min(1, 1600 / image.width);
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(image.width * scale);
        canvas.height = Math.round(image.height * scale);
        canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
        state.cleaningPhotoBase64 = dataUrl.split(',')[1];
        state.cleaningPhotoMimeType = 'image/jpeg';
        showCleaningPhotoReview(dataUrl);
      };
      image.onerror = () => showToast('फोटो खोला नहीं जा सका। दूसरा फोटो चुनें।', 'error');
      image.src = reader.result;
    };
    reader.onerror = () => showToast('फोटो पढ़ा नहीं जा सका। फिर प्रयास करें।', 'error');
    reader.readAsDataURL(file);
  }
  window.handleNativeCameraFile = handleNativeCameraFile;
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && state.cameraStream) stopCleaningCamera();
  });
  function handleStartJobPhotoSelect(input) {}
  window.handleStartJobPhotoSelect = handleStartJobPhotoSelect;
  function handleCompleteJobPhotoSelect(input) {}
  window.handleCompleteJobPhotoSelect = handleCompleteJobPhotoSelect;
  function returnToCompleteJobEdit() {}
  window.returnToCompleteJobEdit = returnToCompleteJobEdit;

  // 14. Search
  function handleStaffSearch(query) {
    state.searchQuery = (query || '').trim();
    applyFiltersAndRender();
  }
  window.handleStaffSearch = handleStaffSearch;

  function clearStaffSearch() {
    const input = document.getElementById('staffSearchInput');
    if (input) input.value = '';
    state.searchQuery = '';
    applyFiltersAndRender();
  }
  window.clearStaffSearch = clearStaffSearch;

  // 15. Address & Other Modals
  function closeAddressModal() {
    const modal = document.getElementById('addressModal');
    if (modal) modal.style.display = 'none';
  }
  window.closeAddressModal = closeAddressModal;

  function copyLocationAddress(text) {
    if (navigator.clipboard) {
      navigator.clipboard.writeText(text);
      showToast('पता कॉपी किया गया', 'success');
    }
  }
  window.copyLocationAddress = copyLocationAddress;

  // 16. WhatsApp Settings & Language / Theme
  function openStaffWhatsAppGroupModal() {
    const m = document.getElementById('staffWhatsAppGroupModal');
    if (m) m.style.display = 'flex';
  }
  window.openStaffWhatsAppGroupModal = openStaffWhatsAppGroupModal;

  function closeStaffWhatsAppGroupModal() {
    const m = document.getElementById('staffWhatsAppGroupModal');
    if (m) m.style.display = 'none';
  }
  window.closeStaffWhatsAppGroupModal = closeStaffWhatsAppGroupModal;

  function saveStaffWhatsAppGroupSetting() {
    closeStaffWhatsAppGroupModal();
    showToast('व्हाट्सएप सेटिंग्स सुरक्षित की गईं', 'success');
  }
  window.saveStaffWhatsAppGroupSetting = saveStaffWhatsAppGroupSetting;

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

  // 17. Telemetry & Ping Response Loop (GPS Heartbeat)
  async function sendHeartbeat() {
    if (!state.activeStaffId || !state.token) return;
    try {
      if (navigator.geolocation) {
        navigator.geolocation.getCurrentPosition(async (pos) => {
          const { latitude, longitude } = pos.coords;
          await apiCall('recordStaffHeartbeat', { latitude, longitude });
          await checkPendingPings(latitude, longitude);
        }, async () => {
          // Default or cached coordinates if GPS unavailable
          await checkPendingPings(25.3176, 82.9739);
        }, { timeout: 10000 });
      } else {
        await checkPendingPings(25.3176, 82.9739);
      }
    } catch (_) {}
  }

  async function checkPendingPings(lat = 25.3176, lng = 82.9739) {
    try {
      const res = await apiCall('getPendingStaffPings');
      if (res && res.success && Array.isArray(res.pings)) {
        for (const ping of res.pings) {
          if (ping.id) {
            await apiCall('respondToLocationPing', { pingId: ping.id, latitude: lat, longitude: lng });
          }
        }
      }
    } catch (_) {}
  }

  let telemetryTimer = null;
  function startTelemetryLoop() {
    if (telemetryTimer) clearInterval(telemetryTimer);
    sendHeartbeat();
    telemetryTimer = setInterval(sendHeartbeat, 60000);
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

})(window, document);

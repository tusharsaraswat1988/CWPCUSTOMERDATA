/**
 * Staff Portal Attendance Module (Check-In Gate & Check-Out Geofence Flow)
 */
(function () {
  'use strict';

  const PENDING_QUEUE_KEY = 'cwp_pending_attendance_v1';
  const CACHE_KEY = 'cwp_attendance_status_cache_v1';

  const attState = {
    mode: 'checkin', // 'checkin' | 'checkout'
    facingMode: 'user',
    stream: null,
    capturedBase64: null,
    gps: null, // { lat, lng, accuracy }
    gpsError: null,
    outsideConfirmed: false,
    todayDate: null,
    record: null,
    checkinLocations: [],
    checkoutLocations: [],
    clockTimer: null
  };

  function isEn() {
    return typeof window.cwpGetStaffLang === 'function' && window.cwpGetStaffLang() === 'en';
  }

  function getDeviceId() {
    let devId = localStorage.getItem('cwp_device_id');
    if (!devId) {
      devId = 'dev-' + Math.random().toString(36).slice(2, 10);
      localStorage.setItem('cwp_device_id', devId);
    }
    return devId;
  }

  function haversineMeters(lat1, lon1, lat2, lon2) {
    const R = 6371000;
    const toRad = Math.PI / 180;
    const dLat = (lat2 - lat1) * toRad;
    const dLon = (lon2 - lon1) * toRad;
    const a = Math.sin(dLat / 2) ** 2 +
      Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) ** 2;
    return Math.round(R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(Math.max(0, 1 - a))));
  }

  function formatIstTime(isoStr) {
    if (!isoStr) return '—';
    try {
      return new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
      }).format(new Date(isoStr));
    } catch (_) {
      return '—';
    }
  }

  function formatNowIstDate() {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric'
    }).format(new Date());
  }

  function formatNowIstClock() {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
      hour12: true
    }).format(new Date());
  }

  function getTodayIsoIst() {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  }

  function getPendingQueue() {
    try {
      return JSON.parse(localStorage.getItem(PENDING_QUEUE_KEY) || '[]');
    } catch (_) {
      return [];
    }
  }

  function savePendingQueue(q) {
    try {
      localStorage.setItem(PENDING_QUEUE_KEY, JSON.stringify(q));
    } catch (_) {}
  }

  function hasPendingCheckInToday() {
    const today = getTodayIsoIst();
    return getPendingQueue().some((item) => item.type === 'checkin' && item.date === today);
  }

  function hasPendingCheckOutToday() {
    const today = getTodayIsoIst();
    return getPendingQueue().some((item) => item.type === 'checkout' && item.date === today);
  }

  async function flushPendingAttendance() {
    if (!navigator.onLine || typeof window.cwpStaffApiCall !== 'function') return;
    const queue = getPendingQueue();
    if (!queue.length) return;
    const remaining = [];
    for (const item of queue) {
      try {
        const action = item.type === 'checkin' ? 'submitStaffCheckIn' : 'submitStaffCheckOut';
        const res = await window.cwpStaffApiCall(action, item.payload);
        if (!res || !res.success) {
          remaining.push(item);
        }
      } catch (_) {
        remaining.push(item);
      }
    }
    savePendingQueue(remaining);
    if (remaining.length < queue.length) {
      await refreshAttendanceStatus();
    }
  }

  function renderAttendanceUI() {
    const gate = document.getElementById('staffAttendanceGate');
    const jobsPanel = document.getElementById('staffJobsPanel');
    const bottomNav = document.getElementById('staffBottomNav');
    const bar = document.getElementById('staffAttendanceStatusBar');
    const barTitle = document.getElementById('attBarTitle');
    const barSub = document.getElementById('attBarSub');
    const btnOut = document.getElementById('btnStartCheckOut');
    const btnOutText = document.getElementById('btnStartCheckOutText');

    const rec = attState.record;
    const checkedIn = Boolean((rec && rec.checkin_at) || hasPendingCheckInToday());
    const checkedOut = Boolean((rec && rec.checkout_at) || hasPendingCheckOutToday());

    document.body.classList.toggle('staff-attendance-locked', !checkedIn);

    if (!checkedIn) {
      if (gate) gate.style.display = 'block';
      if (jobsPanel) jobsPanel.style.display = 'none';
      if (bottomNav) {
        bottomNav.hidden = true;
        bottomNav.classList.add('is-hidden');
        bottomNav.style.display = 'none';
      }
      if (bar) bar.style.display = 'none';

      const en = isEn();
      const badgeEl = document.getElementById('attGateBadgeText');
      const titleEl = document.getElementById('attGateTitle');
      const subEl = document.getElementById('attGateSubtitle');
      const dateLbl = document.getElementById('attGateDateLabel');
      const timeLbl = document.getElementById('attGateTimeLabel');
      const devLbl = document.getElementById('attGateDevLabel');
      const startBtnTxt = document.getElementById('btnStartCheckInText');
      if (badgeEl) badgeEl.textContent = en ? 'Morning Check-In' : 'सुबह की हाजिरी (Morning Check-In)';
      if (titleEl) titleEl.textContent = en ? 'Check-In before starting work today' : 'आज का काम शुरू करने से पहले Check-In करें';
      if (subEl) subEl.textContent = en ? 'Live selfie photo, current location, and time will be recorded.' : 'लाइव सेल्फी फोटो, वर्तमान लोकेशन और समय दर्ज होगा।';
      if (dateLbl) dateLbl.textContent = en ? 'Date' : 'तारीख';
      if (timeLbl) timeLbl.textContent = en ? 'Time' : 'समय';
      if (devLbl) devLbl.textContent = en ? 'Device' : 'डिवाइस';
      if (startBtnTxt) startBtnTxt.textContent = en ? 'Take Check-In Photo & Start' : 'Check-In फोटो लें और शुरू करें';

      const dateEl = document.getElementById('attGateDateVal');
      const timeEl = document.getElementById('attGateTimeVal');
      const devEl = document.getElementById('attGateDevVal');
      if (dateEl) dateEl.textContent = formatNowIstDate();
      if (timeEl) timeEl.textContent = formatNowIstClock();
      if (devEl) devEl.textContent = getDeviceId().slice(-8).toUpperCase();

      if (!attState.clockTimer) {
        attState.clockTimer = setInterval(() => {
          const tEl = document.getElementById('attGateTimeVal');
          if (tEl) tEl.textContent = formatNowIstClock();
        }, 1000);
      }
      return;
    }

    if (attState.clockTimer) {
      clearInterval(attState.clockTimer);
      attState.clockTimer = null;
    }

    if (gate) gate.style.display = 'none';
    if (jobsPanel) {
      jobsPanel.style.display = document.body.classList.contains('staff-active-profile') ? 'none' : '';
    }
    if (bottomNav) {
      bottomNav.hidden = false;
      bottomNav.classList.remove('is-hidden');
      bottomNav.style.display = 'flex';
    }
    if (bar) bar.style.display = 'flex';

    const inTime = rec && rec.checkin_at ? formatIstTime(rec.checkin_at) : (isEn() ? 'Queued (Offline)' : 'ऑफ़लाइन सेव');
    if (barTitle) barTitle.textContent = `Check-In: ${inTime}`;

    if (checkedOut) {
      const outTime = rec && rec.checkout_at ? formatIstTime(rec.checkout_at) : (isEn() ? 'Queued' : 'सेव');
      if (barSub) barSub.textContent = `Check-Out: ${outTime}`;
      if (btnOut) {
        btnOut.disabled = true;
        btnOut.classList.add('is-done');
      }
      if (btnOutText) btnOutText.textContent = isEn() ? 'Checked Out ✓' : 'Check-Out पूर्ण ✓';
    } else {
      if (barSub) barSub.textContent = isEn() ? 'On Duty • Tap Check-Out when leaving' : 'ड्यूटी चालू • छुट्टी के समय Check-Out करें';
      if (btnOut) {
        btnOut.disabled = false;
        btnOut.classList.remove('is-done');
      }
      if (btnOutText) btnOutText.textContent = 'Check-Out';
    }
  }

  async function refreshAttendanceStatus() {
    if (typeof window.cwpStaffApiCall !== 'function') return;
    try {
      const res = await window.cwpStaffApiCall('getStaffAttendanceStatus', {});
      if (res && res.success) {
        attState.todayDate = res.todayDate;
        attState.record = res.record || null;
        attState.checkinLocations = res.checkinLocations || [];
        attState.checkoutLocations = res.checkoutLocations || [];
        try {
          localStorage.setItem(CACHE_KEY, JSON.stringify({
            date: res.todayDate,
            record: attState.record,
            checkinLocations: attState.checkinLocations,
            checkoutLocations: attState.checkoutLocations
          }));
        } catch (_) {}
      }
    } catch (_) {
      try {
        const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
        if (cached && cached.date === getTodayIsoIst()) {
          attState.record = cached.record;
          attState.checkinLocations = cached.checkinLocations || [];
          attState.checkoutLocations = cached.checkoutLocations || [];
        }
      } catch (__) {}
    }
    renderAttendanceUI();
  }

  function stopStream() {
    if (attState.stream) {
      attState.stream.getTracks().forEach((t) => t.stop());
      attState.stream = null;
    }
  }

  function setCameraError(msg) {
    const video = document.getElementById('attCameraVideo');
    const errBox = document.getElementById('attCameraErrorBox');
    const errText = document.getElementById('attCameraErrorText');
    const retryText = document.getElementById('btnAttRetryCamText');
    if (msg) {
      if (video) video.style.display = 'none';
      if (errBox) errBox.style.display = 'flex';
      if (errText) errText.textContent = msg;
      if (retryText) retryText.textContent = isEn() ? 'Retry Camera' : 'पुनः प्रयास करें';
    } else {
      if (video) video.style.display = 'block';
      if (errBox) errBox.style.display = 'none';
    }
  }

  async function startCameraStream() {
    stopStream();
    setCameraError(null);
    const video = document.getElementById('attCameraVideo');
    if (!video || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      const msg = isEn() ? 'Camera not supported on this device or browser' : 'इस डिवाइस या ब्राउज़र पर कैमरा उपलब्ध नहीं है';
      setCameraError(msg);
      if (window.showToast) window.showToast(msg, 'error');
      return;
    }
    try {
      attState.stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: attState.facingMode } },
        audio: false
      });
      video.srcObject = attState.stream;
      await video.play();
    } catch (err) {
      try {
        attState.stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
        video.srcObject = attState.stream;
        await video.play();
      } catch (e2) {
        const msg = (isEn() ? 'Camera permission denied: ' : 'कैमरा अनुमति नहीं मिली: ') + (e2.message || '');
        setCameraError(msg);
        if (window.showToast) window.showToast(msg, 'error');
      }
    }
  }

  function fetchAttendanceGps() {
    const pill = document.getElementById('attGpsStatusPill');
    const text = document.getElementById('attGpsStatusText');
    attState.gps = null;
    attState.gpsError = null;
    if (pill) pill.className = 'staff-att-gps-pill is-loading';
    if (text) text.textContent = isEn() ? 'Fetching live GPS location...' : 'लाइव GPS लोकेशन ली जा रही है...';

    if (!navigator.geolocation) {
      attState.gpsError = 'Geolocation unsupported';
      if (pill) pill.className = 'staff-att-gps-pill is-error';
      if (text) text.textContent = isEn() ? 'GPS not supported' : 'GPS उपलब्ध नहीं';
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        attState.gps = {
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracy: Math.round(pos.coords.accuracy || 0)
        };
        if (pill) pill.className = 'staff-att-gps-pill is-ready';
        if (text) {
          text.textContent = isEn()
            ? `GPS Locked (±${attState.gps.accuracy}m)`
            : `लोकेशन मिल गई (±${attState.gps.accuracy}m)`;
        }
      },
      (err) => {
        attState.gpsError = err.message || 'GPS denied';
        if (pill) pill.className = 'staff-att-gps-pill is-error';
        if (text) text.textContent = isEn() ? 'GPS unavailable — allow Location' : 'GPS बंद है — लोकेशन चालू करें';
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
    );
  }

  window.openAttendanceCamera = function (mode) {
    attState.mode = mode === 'checkout' ? 'checkout' : 'checkin';
    attState.capturedBase64 = null;
    attState.outsideConfirmed = false;

    const modal = document.getElementById('attendanceCameraModal');
    const title = document.getElementById('attModalTitle');
    const sub = document.getElementById('attModalSub');
    const capBtnText = document.getElementById('btnAttCaptureText');
    const capView = document.getElementById('attCameraCaptureView');
    const revView = document.getElementById('attCameraReviewView');
    const alertBox = document.getElementById('attOutsideAlertBox');

    if (title) {
      title.textContent = attState.mode === 'checkout'
        ? (isEn() ? 'Check-Out Live Photo' : 'Check-Out लाइव फोटो')
        : (isEn() ? 'Morning Check-In Live Photo' : 'सुबह की Check-In फोटो');
    }
    if (sub) {
      sub.textContent = isEn()
        ? 'Take a live camera photo (gallery upload not allowed)'
        : 'लाइव कैमरा से फोटो लें (गैलरी की अनुमति नहीं है)';
    }
    if (capBtnText) {
      capBtnText.textContent = isEn() ? 'Capture Photo' : 'फोटो खींचें';
    }
    if (capView) capView.style.display = 'block';
    if (revView) revView.style.display = 'none';
    if (alertBox) alertBox.style.display = 'none';
    if (modal) modal.style.display = 'flex';

    fetchAttendanceGps();
    startCameraStream();
  };

  window.closeAttendanceCamera = function () {
    stopStream();
    const modal = document.getElementById('attendanceCameraModal');
    if (modal) modal.style.display = 'none';
  };

  window.switchAttendanceCameraFacing = function (retryOnly) {
    if (!retryOnly) {
      attState.facingMode = attState.facingMode === 'user' ? 'environment' : 'user';
    }
    startCameraStream();
  };

  window.captureAttendancePhoto = function () {
    const video = document.getElementById('attCameraVideo');
    if (!video || !video.videoWidth) {
      if (window.showToast) window.showToast(isEn() ? 'Camera is still loading...' : 'कैमरा लोड हो रहा है...', 'info');
      return;
    }

    const canvas = document.createElement('canvas');
    const maxW = 720;
    const scale = Math.min(1, maxW / video.videoWidth);
    canvas.width = Math.round(video.videoWidth * scale);
    canvas.height = Math.round(video.videoHeight * scale);
    canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);

    const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
    attState.capturedBase64 = dataUrl;
    stopStream();

    const preview = document.getElementById('attPreviewImg');
    const capView = document.getElementById('attCameraCaptureView');
    const revView = document.getElementById('attCameraReviewView');
    const alertBox = document.getElementById('attOutsideAlertBox');
    const alertMsg = document.getElementById('attOutsideAlertMsg');
    const confirmText = document.getElementById('btnAttConfirmText');

    if (preview) preview.src = dataUrl;
    if (capView) capView.style.display = 'none';
    if (revView) revView.style.display = 'block';

    // Check geofence on Check-Out
    attState.outsideConfirmed = false;
    if (alertBox) alertBox.style.display = 'none';

    if (attState.mode === 'checkout' && attState.checkoutLocations.length > 0 && attState.gps) {
      let nearest = null;
      let minDist = Infinity;
      let inside = false;
      for (const loc of attState.checkoutLocations) {
        const d = haversineMeters(attState.gps.lat, attState.gps.lng, Number(loc.latitude), Number(loc.longitude));
        const rad = Number(loc.radius_meters || 50);
        if (d < minDist) {
          minDist = d;
          nearest = loc;
        }
        if (d <= rad) inside = true;
      }

      if (!inside && nearest) {
        attState.outsideConfirmed = true;
        if (alertBox) alertBox.style.display = 'flex';
        if (alertMsg) {
          alertMsg.textContent = isEn()
            ? `You are ${minDist}m away from "${nearest.name}" (allowed ${nearest.radius_meters || 50}m). Are you sure you want to Check-Out here?`
            : `यह जगह कंपनी की तय लोकेशन (${nearest.name}) से ${minDist} मीटर दूर है। क्या आप यहीं Check-Out करना चाहते हैं?`;
        }
        if (confirmText) {
          confirmText.textContent = isEn() ? 'Okay, Check-Out Here' : 'ठीक है, यहीं Check-Out करें';
        }
        return;
      }
    }

    if (confirmText) {
      confirmText.textContent = attState.mode === 'checkout'
        ? (isEn() ? 'Confirm Check-Out' : 'Check-Out दर्ज करें')
        : (isEn() ? 'Confirm Check-In' : 'Check-In दर्ज करें');
    }
  };

  window.retakeAttendancePhoto = function () {
    attState.capturedBase64 = null;
    const capView = document.getElementById('attCameraCaptureView');
    const revView = document.getElementById('attCameraReviewView');
    if (revView) revView.style.display = 'none';
    if (capView) capView.style.display = 'block';
    startCameraStream();
  };

  window.submitAttendanceCapture = async function () {
    if (!attState.capturedBase64) return;
    if (!attState.gps) {
      if (window.showToast) window.showToast(isEn() ? 'Please allow GPS location first' : 'कृपया पहले GPS लोकेशन चालू करें', 'error');
      fetchAttendanceGps();
      return;
    }

    const btn = document.getElementById('btnAttConfirmSubmit');
    if (btn) btn.disabled = true;

    const payload = {
      photoBase64: attState.capturedBase64,
      mimeType: 'image/jpeg',
      latitude: attState.gps.lat,
      longitude: attState.gps.lng,
      accuracyMeters: attState.gps.accuracy,
      deviceId: getDeviceId(),
      outsideConfirmed: attState.outsideConfirmed
    };

    const action = attState.mode === 'checkout' ? 'submitStaffCheckOut' : 'submitStaffCheckIn';

    try {
      if (!navigator.onLine) throw new Error('OFFLINE');
      const res = await window.cwpStaffApiCall(action, payload);
      if (res && res.success) {
        attState.record = res.record;
        window.closeAttendanceCamera();
        renderAttendanceUI();
        if (window.showToast) {
          window.showToast(
            attState.mode === 'checkout'
              ? (isEn() ? 'Check-Out recorded!' : 'Check-Out सफलतापूर्वक दर्ज!')
              : (isEn() ? 'Morning Check-In recorded!' : 'सुबह की हाजिरी दर्ज हो गई!'),
            'success'
          );
        }
      } else {
        throw new Error((res && res.error) || 'Failed');
      }
    } catch (err) {
      if (!navigator.onLine || err.message === 'OFFLINE') {
        const q = getPendingQueue();
        q.push({ type: attState.mode, date: getTodayIsoIst(), payload });
        savePendingQueue(q);
        window.closeAttendanceCamera();
        renderAttendanceUI();
        if (window.showToast) window.showToast(isEn() ? 'Saved offline — will sync when online' : 'ऑफ़लाइन सेव किया गया — नेटवर्क आते ही सिंक होगा', 'info');
      } else {
        if (window.showToast) window.showToast(err.message || 'Attendance failed', 'error');
      }
    } finally {
      if (btn) btn.disabled = false;
    }
  };

  function hydrateAttendanceFromCache() {
    try {
      const cached = JSON.parse(localStorage.getItem(CACHE_KEY) || 'null');
      if (cached && cached.date === getTodayIsoIst()) {
        attState.todayDate = cached.date;
        attState.record = cached.record || null;
        attState.checkinLocations = cached.checkinLocations || [];
        attState.checkoutLocations = cached.checkoutLocations || [];
      } else {
        attState.record = null;
      }
    } catch (_) {
      attState.record = null;
    }
    renderAttendanceUI();
  }

  window.addEventListener('cwp:staff-portal-shown', () => {
    hydrateAttendanceFromCache();
    flushPendingAttendance().then(refreshAttendanceStatus);
  });

  window.addEventListener('cwp:staff-portal-hidden', () => {
    document.body.classList.remove('staff-attendance-locked');
    if (attState.clockTimer) {
      clearInterval(attState.clockTimer);
      attState.clockTimer = null;
    }
    stopStream();
  });

  window.addEventListener('online', () => {
    flushPendingAttendance();
  });
})();

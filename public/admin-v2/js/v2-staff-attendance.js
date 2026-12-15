/**
 * CWP ADMIN V2 — STAFF ATTENDANCE & LOCATIONS MODULE
 * Manages the Attendance (Check-In / Out) and Attendance Locations sub-tabs
 * inside #v2View_staff.
 */
(function (window) {
  'use strict';

  const state = {
    activeSubTab: 'directory',
    logs: [],
    locations: [],
    staffList: [],
    initialized: false
  };

  function getApi() {
    return window.CWP_ADMIN_V2 && window.CWP_ADMIN_V2.api;
  }

  function toast(msg, type) {
    const t = window.CWP_ADMIN_V2 && window.CWP_ADMIN_V2.toast;
    if (t && typeof t[type] === 'function') t[type](msg);
    else if (t && typeof t.info === 'function') t.info(msg);
  }

  function esc(str) {
    return String(str === null || str === undefined ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getTodayIst() {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  }

  function formatIstTime(iso) {
    if (!iso) return '—';
    try {
      return new Intl.DateTimeFormat('en-IN', {
        timeZone: 'Asia/Kolkata',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
      }).format(new Date(iso));
    } catch (_) {
      return '—';
    }
  }

  function formatIstDate(dateStr) {
    if (!dateStr) return '—';
    const d = String(dateStr).slice(0, 10);
    return d;
  }

  function switchSubTab(tabName) {
    state.activeSubTab = tabName;
    document.querySelectorAll('#v2StaffSubTabs .cwp-v2-staff-subtab').forEach((btn) => {
      const isMatch = btn.getAttribute('data-staff-subtab') === tabName;
      btn.classList.toggle('is-active', isMatch);
      btn.setAttribute('aria-selected', isMatch ? 'true' : 'false');
    });

    const dirPanel = document.getElementById('v2StaffDirectoryPanel');
    const attPanel = document.getElementById('v2StaffAttendancePanel');
    const locPanel = document.getElementById('v2StaffLocationsPanel');

    if (dirPanel) dirPanel.style.display = tabName === 'directory' ? 'block' : 'none';
    if (attPanel) attPanel.style.display = tabName === 'attendance' ? 'block' : 'none';
    if (locPanel) locPanel.style.display = tabName === 'locations' ? 'block' : 'none';

    if (tabName === 'attendance') {
      loadStaffDropdown();
      loadAttendanceLogs();
    } else if (tabName === 'locations') {
      loadAttendanceLocations();
    }
  }

  async function loadStaffDropdown() {
    const api = getApi();
    if (!api) return;
    try {
      const res = await api.request('getStaffList', {});
      const list = (res && (res.staff || res.staffList)) || (Array.isArray(res) ? res : []);
      state.staffList = list;
      const sel = document.getElementById('v2AttStaffFilter');
      if (sel) {
        const cur = sel.value || 'all';
        sel.innerHTML = '<option value="all">Staff: All</option>' +
          list.map((s) => `<option value="${esc(s.id)}">${esc(s.name)} (${esc(s.id)})</option>`).join('');
        sel.value = cur;
      }
    } catch (_) {}
  }

  async function loadAttendanceLogs() {
    const api = getApi();
    if (!api) return;
    const startEl = document.getElementById('v2AttStartDate');
    const endEl = document.getElementById('v2AttEndDate');
    const staffEl = document.getElementById('v2AttStaffFilter');
    const geoEl = document.getElementById('v2AttGeofenceFilter');

    const today = getTodayIst();
    if (startEl && !startEl.value) startEl.value = today;
    if (endEl && !endEl.value) endEl.value = today;

    const tbody = document.getElementById('v2AttTableBody');
    if (tbody) tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:24px;color:#64748b;">Loading attendance logs...</td></tr>';

    try {
      const res = await api.request('adminGetStaffAttendance', {
        startDate: (startEl && startEl.value) || today,
        endDate: (endEl && endEl.value) || today,
        staffId: (staffEl && staffEl.value) || 'all',
        geofenceFilter: (geoEl && geoEl.value) || 'all'
      });
      if (!res || !res.success) throw new Error((res && res.error) || 'Failed to load attendance');

      state.logs = res.logs || [];
      const sum = res.summary || {};
      const setTxt = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v !== undefined ? String(v) : '—'; };
      setTxt('v2AttKpiIn', sum.checkedInCount || 0);
      setTxt('v2AttKpiOut', sum.checkedOutCount || 0);
      setTxt('v2AttKpiOutside', sum.outsideAlertCount || 0);
      setTxt('v2AttKpiLeave', sum.leaveOrAbsentCount || 0);

      renderAttendanceTable();
    } catch (err) {
      if (tbody) tbody.innerHTML = `<tr><td colspan="6" style="text-align:center;padding:24px;color:#dc2626;">${esc(err.message)}</td></tr>`;
    }
  }

  function renderPunchCell(row, prefix) {
    const time = row[`${prefix}_at`];
    const photo = row[`${prefix}_photo_url`];
    const lat = row[`${prefix}_lat`];
    const lng = row[`${prefix}_lng`];
    const devId = row[`${prefix}_device_id`];
    const devMismatch = row[`${prefix}_device_mismatch`];

    if (!time) {
      return '<span style="color:#94a3b8;font-size:12px;">Not punched</span>';
    }

    const hasCoords = lat !== null && lat !== undefined && lng !== null && lng !== undefined;
    const mapHref = hasCoords ? `https://www.google.com/maps?q=${encodeURIComponent(lat + ',' + lng)}` : '#';

    return `
      <div class="cwp-v2-att-punch-cell">
        ${photo ? `<img src="${esc(photo)}" alt="${prefix} photo" class="cwp-v2-att-thumb" data-att-photo="${esc(photo)}" title="Click to view photo" />` : '<div class="cwp-v2-att-no-photo">No Photo</div>'}
        <div class="cwp-v2-att-punch-meta">
          <div class="cwp-v2-att-time">${esc(formatIstTime(time))}</div>
          ${hasCoords ? `<a href="${mapHref}" target="_blank" rel="noopener" class="cwp-v2-att-coords">${Number(lat).toFixed(4)}, ${Number(lng).toFixed(4)}</a>` : '<span style="font-size:11px;color:#94a3b8;">No GPS</span>'}
          ${devId ? `<div class="cwp-v2-att-dev ${devMismatch ? 'is-mismatch' : ''}">${devMismatch ? 'Device Changed' : 'Same Device'} (${esc(String(devId).slice(-6))})</div>` : ''}
        </div>
      </div>
    `;
  }

  function renderLocationStatusCell(row) {
    if (!row.checkout_at) {
      return '<span class="cwp-v2-att-badge is-neutral">Awaiting Check-Out</span>';
    }
    if (row.checkout_geofence_status === 'inside') {
      return '<span class="cwp-v2-att-badge is-green">In Location</span>';
    }
    if (row.checkout_geofence_status === 'not_configured') {
      return '<span class="cwp-v2-att-badge is-neutral">No Zone Set</span>';
    }
    const dist = row.checkout_distance_m !== null && row.checkout_distance_m !== undefined
      ? `${Math.round(Number(row.checkout_distance_m))}m`
      : 'Outside';
    return `
      <button type="button" class="cwp-v2-att-alert-btn" data-att-outside-idx="${esc(row.id)}" title="Click to view outside location &amp; distance">
        <span class="material-symbols-outlined" style="font-size:15px;">warning</span>
        <span>Alert (${esc(dist)})</span>
      </button>
    `;
  }

  function renderAttendanceTable() {
    const tbody = document.getElementById('v2AttTableBody');
    if (!tbody) return;
    if (!state.logs.length) {
      tbody.innerHTML = '<tr><td colspan="6" style="text-align:center;padding:28px;color:#64748b;">No attendance records found for the selected filter.</td></tr>';
      return;
    }

    tbody.innerHTML = state.logs.map((row) => {
      const dateStr = formatIstDate(row.attendance_date);
      return `
        <tr>
          <td style="font-weight:600;white-space:nowrap;">${esc(dateStr)}</td>
          <td>
            <div style="font-weight:700;color:#0f172a;">${esc(row.staff_name || row.staff_id)}</div>
            <div style="font-size:11px;color:#64748b;">${esc(row.staff_code || row.staff_id)}${row.staff_designation ? ' • ' + esc(row.staff_designation) : ''}</div>
          </td>
          <td>
            <select class="cwp-v2-staff-filter-select cwp-v2-att-status-sel" data-att-status-staff="${esc(row.staff_id)}" data-att-status-date="${esc(dateStr)}" style="height:28px;font-size:12px;">
              <option value="present" ${row.status === 'present' ? 'selected' : ''}>Present</option>
              <option value="half_day" ${row.status === 'half_day' ? 'selected' : ''}>Half-Day</option>
              <option value="on_leave" ${row.status === 'on_leave' ? 'selected' : ''}>On Leave</option>
              <option value="absent" ${row.status === 'absent' ? 'selected' : ''}>Absent</option>
              <option value="weekly_off" ${row.status === 'weekly_off' ? 'selected' : ''}>Weekly Off</option>
            </select>
          </td>
          <td>${renderPunchCell(row, 'checkin')}</td>
          <td>${renderPunchCell(row, 'checkout')}</td>
          <td>${renderLocationStatusCell(row)}</td>
        </tr>
      `;
    }).join('');
  }

  function openOutsideLocationModal(logId) {
    const row = state.logs.find((r) => String(r.id) === String(logId));
    if (!row) return;
    const dist = row.checkout_distance_m !== null && row.checkout_distance_m !== undefined
      ? `${Math.round(Number(row.checkout_distance_m))} meters`
      : 'Unknown distance';
    const locName = row.checkout_location_name || 'Defined Company Location';
    const lat = row.checkout_lat;
    const lng = row.checkout_lng;
    const mapUrl = (lat && lng) ? `https://www.google.com/maps?q=${encodeURIComponent(lat + ',' + lng)}` : null;

    const existing = document.getElementById('v2AttOutsideInspector');
    if (existing) existing.remove();

    const modal = document.createElement('div');
    modal.id = 'v2AttOutsideInspector';
    modal.className = 'cwp-v2-att-modal-backdrop';
    modal.innerHTML = `
      <div class="cwp-v2-att-modal-box">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px;">
          <h3 style="margin:0;font-size:16px;font-weight:700;color:#b45309;display:flex;align-items:center;gap:6px;">
            <span class="material-symbols-outlined">warning</span>
            <span>Outside Location Check-Out</span>
          </h3>
          <button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-sm" onclick="document.getElementById('v2AttOutsideInspector').remove()">Close</button>
        </div>
        <div style="font-size:13px;line-height:1.6;color:#1e293b;">
          <div><strong>Staff:</strong> ${esc(row.staff_name || row.staff_id)} (${esc(formatIstDate(row.attendance_date))})</div>
          <div><strong>Nearest Defined Location:</strong> ${esc(locName)}</div>
          <div><strong>Distance Outside:</strong> <span style="color:#dc2626;font-weight:700;">${esc(dist)}</span></div>
          <div><strong>Check-Out Time:</strong> ${esc(formatIstTime(row.checkout_at))}</div>
          <div><strong>Coordinates:</strong> ${lat && lng ? `${Number(lat).toFixed(6)}, ${Number(lng).toFixed(6)}` : 'Unavailable'}</div>
        </div>
        <div style="margin-top:16px;display:flex;justify-content:flex-end;gap:8px;">
          ${mapUrl ? `<a href="${mapUrl}" target="_blank" rel="noopener" class="cwp-v2-btn cwp-v2-btn-primary cwp-v2-btn-sm"><span class="material-symbols-outlined" style="font-size:16px;">map</span><span>Open in Google Maps</span></a>` : ''}
        </div>
      </div>
    `;
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });
    document.body.appendChild(modal);
  }

  function openPhotoModal(url) {
    const existing = document.getElementById('v2AttPhotoInspector');
    if (existing) existing.remove();
    const modal = document.createElement('div');
    modal.id = 'v2AttPhotoInspector';
    modal.className = 'cwp-v2-att-modal-backdrop';
    modal.innerHTML = `
      <div class="cwp-v2-att-modal-box" style="max-width:480px;text-align:center;">
        <img src="${esc(url)}" alt="Attendance Photo" style="max-width:100%;max-height:70vh;border-radius:12px;" />
        <div style="margin-top:10px;">
          <button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-sm" onclick="document.getElementById('v2AttPhotoInspector').remove()">Close</button>
        </div>
      </div>
    `;
    modal.addEventListener('click', (e) => { if (e.target === modal) modal.remove(); });
    document.body.appendChild(modal);
  }

  async function loadAttendanceLocations() {
    const api = getApi();
    if (!api) return;
    const listEl = document.getElementById('v2AttLocList');
    if (listEl) listEl.innerHTML = '<div style="padding:16px;color:#64748b;">Loading locations...</div>';
    try {
      const res = await api.request('adminGetAttendanceLocations', {});
      state.locations = (res && res.locations) || [];
      renderLocationsList();
    } catch (err) {
      if (listEl) listEl.innerHTML = `<div style="padding:16px;color:#dc2626;">${esc(err.message)}</div>`;
    }
  }

  function renderLocationsList() {
    const listEl = document.getElementById('v2AttLocList');
    if (!listEl) return;
    if (!state.locations.length) {
      listEl.innerHTML = '<div style="padding:18px;background:#fffbeb;border:1px solid #fde68a;border-radius:10px;color:#92400e;font-size:13px;">No Check-Out location defined yet. Add at least 1 active Check-Out location on the left.</div>';
      return;
    }
    listEl.innerHTML = state.locations.map((loc) => `
      <div class="cwp-v2-att-loc-item">
        <div>
          <div style="font-weight:700;font-size:14px;color:#0f172a;">
            ${esc(loc.name)}
            ${loc.is_active ? '<span class="cwp-v2-att-badge is-green" style="margin-left:6px;">Active</span>' : '<span class="cwp-v2-att-badge is-neutral" style="margin-left:6px;">Inactive</span>'}
          </div>
          <div style="font-size:12px;color:#64748b;margin-top:2px;">
            Coords: ${Number(loc.latitude).toFixed(5)}, ${Number(loc.longitude).toFixed(5)} • Radius: <strong>${esc(loc.radius_meters)}m</strong>
          </div>
          <div style="font-size:11.5px;color:#475569;margin-top:3px;">
            Applies to: ${loc.applies_to_checkin ? 'Check-In' : ''}${loc.applies_to_checkin && loc.applies_to_checkout ? ' &amp; ' : ''}${loc.applies_to_checkout ? 'Check-Out' : ''}
          </div>
        </div>
        <div style="display:flex;gap:6px;">
          <button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-sm" data-loc-edit="${esc(loc.id)}">Edit</button>
          <button type="button" class="cwp-v2-btn cwp-v2-btn-ghost cwp-v2-btn-sm" style="color:#dc2626;" data-loc-del="${esc(loc.id)}">Delete</button>
        </div>
      </div>
    `).join('');
  }

  function resetLocationForm() {
    document.getElementById('v2AttLocId').value = '';
    document.getElementById('v2AttLocName').value = '';
    document.getElementById('v2AttLocMapsUrl').value = '';
    document.getElementById('v2AttLocLat').value = '';
    document.getElementById('v2AttLocLng').value = '';
    document.getElementById('v2AttLocRadius').value = '50';
    document.getElementById('v2AttLocCheckin').checked = false;
    document.getElementById('v2AttLocCheckout').checked = true;
    document.getElementById('v2AttLocFormTitle').textContent = 'Add Attendance Location';
    document.getElementById('v2AttLocCancelBtn').style.display = 'none';
  }

  function parseMapsLink(raw) {
    if (!raw || typeof raw !== 'string') return null;
    let text = raw.trim();
    if (!text) return null;
    try { text = decodeURIComponent(text); } catch (_) {}

    const patterns = [
      /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
      /@(-?\d+(?:\.\d+)?),\s*\+?(-?\d+(?:\.\d+)?)/,
      /[?&](?:q|ll|center|query|destination|saddr|daddr)=\s*(-?\d+(?:\.\d+)?)[,\s]+\+?(-?\d+(?:\.\d+)?)/i,
      /(?:place|search)\/(-?\d+(?:\.\d+)?)[,\s]+\+?(-?\d+(?:\.\d+)?)/i,
      /^\s*(-?\d{1,2}\.\d+)\s*[,\s]\s*\+?(-?\d{1,3}\.\d+)\s*$/
    ];

    for (const re of patterns) {
      const m = text.match(re);
      if (m) {
        const lat = Number(m[1]);
        const lng = Number(m[2]);
        if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
          return { lat: String(lat), lng: String(lng) };
        }
      }
    }
    return null;
  }

  let mapsResolveTimer = null;
  async function handleMapsLinkChange(rawVal) {
    const val = String(rawVal || '').trim();
    if (!val) return;
    const direct = parseMapsLink(val);
    if (direct) {
      document.getElementById('v2AttLocLat').value = direct.lat;
      document.getElementById('v2AttLocLng').value = direct.lng;
      return;
    }
    if (/^https?:\/\/(maps\.app\.goo\.gl|goo\.gl\/maps|(?:www\.|maps\.)?google\.com\/maps)/i.test(val)) {
      clearTimeout(mapsResolveTimer);
      mapsResolveTimer = setTimeout(async () => {
        try {
          const res = await getApi().request('adminResolveMapsUrl', { url: val });
          if (res && res.success && res.latitude !== undefined && res.longitude !== undefined) {
            document.getElementById('v2AttLocLat').value = String(res.latitude);
            document.getElementById('v2AttLocLng').value = String(res.longitude);
            toast('Coordinates extracted from Google Maps link', 'success');
          }
        } catch (err) {
          toast(err.message || 'Could not extract coordinates from this Maps link', 'error');
        }
      }, 250);
    }
  }

  function bindEvents() {
    if (state.initialized) return;
    state.initialized = true;

    const tabs = document.getElementById('v2StaffSubTabs');
    if (tabs) {
      tabs.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-staff-subtab]');
        if (btn) switchSubTab(btn.getAttribute('data-staff-subtab'));
      });
    }

    const btnRefresh = document.getElementById('v2AttBtnRefresh');
    if (btnRefresh) btnRefresh.addEventListener('click', loadAttendanceLogs);

    const btnMarkLeave = document.getElementById('v2AttBtnMarkLeave');
    if (btnMarkLeave) {
      btnMarkLeave.addEventListener('click', async () => {
        const staffId = prompt('Enter Staff ID (e.g. CWP-STF-01):');
        if (!staffId) return;
        const date = prompt('Enter Date (YYYY-MM-DD):', getTodayIst());
        if (!date) return;
        const status = prompt('Enter Status (on_leave, half_day, absent, weekly_off, present):', 'on_leave');
        if (!status) return;
        try {
          const res = await getApi().request('adminUpdateAttendanceStatus', { staffId: staffId.trim(), attendanceDate: date.trim(), status: status.trim() });
          if (res && res.success) {
            toast('Attendance status updated', 'success');
            loadAttendanceLogs();
          } else {
            toast((res && res.error) || 'Update failed', 'error');
          }
        } catch (err) {
          toast(err.message || 'Update failed', 'error');
        }
      });
    }

    const tbody = document.getElementById('v2AttTableBody');
    if (tbody) {
      tbody.addEventListener('click', (e) => {
        const alertBtn = e.target.closest('[data-att-outside-idx]');
        if (alertBtn) {
          openOutsideLocationModal(alertBtn.getAttribute('data-att-outside-idx'));
          return;
        }
        const thumb = e.target.closest('[data-att-photo]');
        if (thumb) {
          openPhotoModal(thumb.getAttribute('data-att-photo'));
        }
      });
      tbody.addEventListener('change', async (e) => {
        const sel = e.target.closest('[data-att-status-staff]');
        if (!sel) return;
        try {
          const res = await getApi().request('adminUpdateAttendanceStatus', {
            staffId: sel.getAttribute('data-att-status-staff'),
            attendanceDate: sel.getAttribute('data-att-status-date'),
            status: sel.value
          });
          if (res && res.success) toast('Status updated', 'success');
        } catch (err) {
          toast(err.message || 'Failed to update status', 'error');
        }
      });
    }

    const mapsInput = document.getElementById('v2AttLocMapsUrl');
    if (mapsInput) {
      mapsInput.addEventListener('input', () => handleMapsLinkChange(mapsInput.value));
      mapsInput.addEventListener('paste', () => {
        setTimeout(() => handleMapsLinkChange(mapsInput.value), 30);
      });
    }

    const saveLocBtn = document.getElementById('v2AttLocSaveBtn');
    if (saveLocBtn) {
      saveLocBtn.addEventListener('click', async () => {
        try {
          const res = await getApi().request('adminSaveAttendanceLocation', {
            id: document.getElementById('v2AttLocId').value || null,
            name: document.getElementById('v2AttLocName').value,
            latitude: document.getElementById('v2AttLocLat').value,
            longitude: document.getElementById('v2AttLocLng').value,
            radiusMeters: document.getElementById('v2AttLocRadius').value,
            appliesToCheckin: document.getElementById('v2AttLocCheckin').checked,
            appliesToCheckout: document.getElementById('v2AttLocCheckout').checked,
            isActive: true
          });
          if (res && res.success) {
            toast('Attendance location saved', 'success');
            state.locations = res.locations || [];
            resetLocationForm();
            renderLocationsList();
          } else {
            toast((res && res.error) || 'Failed to save location', 'error');
          }
        } catch (err) {
          toast(err.message || 'Failed to save location', 'error');
        }
      });
    }

    const cancelLocBtn = document.getElementById('v2AttLocCancelBtn');
    if (cancelLocBtn) cancelLocBtn.addEventListener('click', resetLocationForm);

    const locList = document.getElementById('v2AttLocList');
    if (locList) {
      locList.addEventListener('click', async (e) => {
        const editBtn = e.target.closest('[data-loc-edit]');
        if (editBtn) {
          const loc = state.locations.find((l) => String(l.id) === editBtn.getAttribute('data-loc-edit'));
          if (!loc) return;
          document.getElementById('v2AttLocId').value = loc.id;
          document.getElementById('v2AttLocName').value = loc.name;
          document.getElementById('v2AttLocLat').value = loc.latitude;
          document.getElementById('v2AttLocLng').value = loc.longitude;
          document.getElementById('v2AttLocRadius').value = loc.radius_meters || 50;
          document.getElementById('v2AttLocCheckin').checked = Boolean(loc.applies_to_checkin);
          document.getElementById('v2AttLocCheckout').checked = Boolean(loc.applies_to_checkout);
          document.getElementById('v2AttLocFormTitle').textContent = 'Edit Attendance Location';
          document.getElementById('v2AttLocCancelBtn').style.display = 'inline-flex';
          return;
        }
        const delBtn = e.target.closest('[data-loc-del]');
        if (delBtn) {
          if (!confirm('Delete this attendance location?')) return;
          try {
            const res = await getApi().request('adminDeleteAttendanceLocation', { id: delBtn.getAttribute('data-loc-del') });
            if (res && res.success) {
              toast('Location deleted', 'success');
              state.locations = res.locations || [];
              renderLocationsList();
            } else {
              toast((res && res.error) || 'Delete failed', 'error');
            }
          } catch (err) {
            toast(err.message || 'Delete failed', 'error');
          }
        }
      });
    }
  }

  document.addEventListener('DOMContentLoaded', bindEvents);
})(window);

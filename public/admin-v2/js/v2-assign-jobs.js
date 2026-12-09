/**
 * =========================================================================
 * CWP ADMIN V2 — ASSIGN JOBS (DAILY DISPATCH & ALLOCATION WORKSTATION)
 * =========================================================================
 * Strictly scoped to window.CWP_ADMIN_V2.assignJobs.
 * English-only Admin UI, Material Symbols only, zero mocks, zero emojis.
 * Preserves V1 business workflow & backend contracts:
 *   - getDailyCleanAssignments
 *   - assignDailyCleanCustomer
 *   - unassignDailyCleanCustomer
 *   - getStaffList
 *   - getSpecialJobs (for staff today on-demand workload count)
 */

(function (window) {
  'use strict';

  window.CWP_ADMIN_V2 = window.CWP_ADMIN_V2 || {};

  const state = {
    assignments: [],
    summary: { total: 0, assigned: 0, unassigned: 0 },
    staffList: [],
    staffMap: {},
    todaySpecialCounts: {},
    filtered: [],
    activeView: 'roster', // 'roster' | 'staff'
    searchQuery: '',
    filters: {
      status: 'unassigned', // 'all' | 'assigned' | 'unassigned' | 'exceptions' | 'inactive_staff' | 'missing_sequence' | 'missing_address'
      staff: 'all',
      location: 'all'
    },
    pagination: {
      currentPage: 1,
      pageSize: 25
    },
    modalCustomerId: null,
    modalSubscriptionId: null,
    modalVehicleId: null,
    unassignCustomerId: null,
    unassignSubscriptionId: null,
    unassignVehicleId: null,
    addressCustomerId: null,
    addressLocationId: null,
    addressSubscriptionId: null,
    addressVehicleId: null,
    isLoading: false,
    isSubmitting: false,
    hasLoadedOnce: false,
    initialized: false
  };

  let searchTimer = null;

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

  function showToast(msg, type = 'info') {
    if (window.CWP_ADMIN_V2.toast && typeof window.CWP_ADMIN_V2.toast.show === 'function') {
      window.CWP_ADMIN_V2.toast.show(msg, type, 3200);
    }
  }

  function hasAuthToken() {
    const gate = document.getElementById('v2LoginGate');
    if (gate && !gate.hidden && gate.style.display !== 'none') return false;
    const token = (window.CWP_ADMIN_V2.auth && typeof window.CWP_ADMIN_V2.auth.getToken === 'function')
      ? window.CWP_ADMIN_V2.auth.getToken()
      : (sessionStorage.getItem('cwp_admin_token') || localStorage.getItem('cwp_admin_token') || '');
    return Boolean(token && token.trim());
  }

  function isViewActive() {
    const view = document.getElementById('v2View_jobAssignment');
    return Boolean(view && view.classList.contains('is-active'));
  }

  function isStaffActive(staff) {
    if (!staff) return false;
    if (staff.isActive === false) return false;
    const act = String(staff.active ?? '').trim().toLowerCase();
    if (act === 'no' || act === 'false' || act === 'inactive') return false;
    return true;
  }

  function isStaffAvailable(staff) {
    return isStaffActive(staff) && !staff.isLocked;
  }

  function isDccEligible(staff) {
    if (!isStaffAvailable(staff)) return false;
    if (typeof staff.can_dcc === 'boolean') return staff.can_dcc;
    const caps = Array.isArray(staff.serviceCapabilities)
      ? staff.serviceCapabilities
      : (Array.isArray(staff.service_capabilities) ? staff.service_capabilities : null);
    if (Array.isArray(caps)) {
      return caps.includes('daily_car_cleaning') || caps.includes('dcc');
    }
    return false;
  }

  function getIstTodayKey() {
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
      return y && m && d ? `${y}-${m}-${d}` : new Date().toISOString().slice(0, 10);
    } catch (e) {
      return new Date().toISOString().slice(0, 10);
    }
  }

  function buildStaffMap(staffList) {
    const map = {};
    (staffList || []).forEach((s) => {
      if (s.dbId) map[String(s.dbId).toLowerCase()] = s;
      if (s.id) map[String(s.id).toLowerCase()] = s;
      if (s.staffCode) map[String(s.staffCode).toLowerCase()] = s;
      if (s.staff_code) map[String(s.staff_code).toLowerCase()] = s;
    });
    state.staffMap = map;
  }

  function resolveStaffForRow(row) {
    if (!row || !row.isAssigned) return null;
    const byId = row.staffId ? state.staffMap[String(row.staffId).toLowerCase()] : null;
    if (byId) return byId;
    const byCode = row.staffCode ? state.staffMap[String(row.staffCode).toLowerCase()] : null;
    return byCode || null;
  }

  function getRowExceptions(row) {
    const flags = [];
    if (!row.isAssigned) {
      flags.push('unassigned');
    } else {
      const staff = resolveStaffForRow(row);
      if (staff && !isStaffAvailable(staff)) {
        flags.push('inactive_staff');
      }
      if (row.sequenceOrder === null || row.sequenceOrder === undefined) {
        flags.push('missing_sequence');
      }
    }
    if (!String(row.address || '').trim() && !String(row.locality || '').trim()) {
      flags.push('missing_address');
    }
    return flags;
  }

  function computeTodaySpecialCounts(jobs) {
    const counts = {};
    const todayKey = getIstTodayKey();
    (jobs || []).forEach((j) => {
      const st = String(j.status || '').toLowerCase();
      if (st === 'cancelled') return;
      const rawDate = j.scheduledDate || j.scheduled_date || '';
      const jDate = /^\d{4}-\d{2}-\d{2}/.test(String(rawDate)) ? String(rawDate).slice(0, 10) : '';
      if (jDate !== todayKey && st !== 'in_progress') return;
      const sId = String(j.staffId || j.staff_id || '').toLowerCase();
      const sCode = String(j.staffCode || j.staff_code || '').toLowerCase();
      if (sId) counts[sId] = (counts[sId] || 0) + 1;
      if (sCode && sCode !== sId) counts[sCode] = (counts[sCode] || 0) + 1;
    });
    state.todaySpecialCounts = counts;
  }

  async function loadData(opts = {}) {
    if (!hasAuthToken()) return;
    if (state.isLoading && !opts.force) return;

    const api = window.CWP_ADMIN_V2.api;
    if (!api) return;

    state.isLoading = true;
    const tbody = document.getElementById('v2AjTableBody');
    if (tbody && !state.hasLoadedOnce && window.CWP_ADMIN_V2.ui) {
      window.CWP_ADMIN_V2.ui.renderSkeletonRows(tbody, 6, 7);
    }

    try {
      const [assignRes, staffRes, jobsRes] = await Promise.allSettled([
        api.request('getDailyCleanAssignments', {}),
        api.request('getStaffList', {}),
        api.request('getSpecialJobs', {})
      ]);

      if (assignRes.status !== 'fulfilled' || !assignRes.value || assignRes.value.success === false) {
        const errMsg = assignRes.status === 'fulfilled'
          ? (assignRes.value && assignRes.value.error) || 'Failed to fetch daily assignments'
          : (assignRes.reason && assignRes.reason.message) || 'Network error';
        throw new Error(errMsg);
      }

      const payload = assignRes.value;
      const rows = Array.isArray(payload.assignments)
        ? payload.assignments
        : (Array.isArray(payload.data) ? payload.data : []);
      state.assignments = rows;

      const assignedCount = rows.filter(r => r.isAssigned).length;
      const unassignedCount = rows.filter(r => !r.isAssigned).length;
      state.summary = {
        total: payload.summary && typeof payload.summary.total === 'number' ? payload.summary.total : rows.length,
        assigned: payload.summary && typeof payload.summary.assigned === 'number' ? payload.summary.assigned : assignedCount,
        unassigned: payload.summary && typeof payload.summary.unassigned === 'number' ? payload.summary.unassigned : unassignedCount
      };

      const staffVal = staffRes.status === 'fulfilled' ? staffRes.value : null;
      const staffArr = Array.isArray(staffVal)
        ? staffVal
        : (Array.isArray(staffVal && staffVal.staff)
          ? staffVal.staff
          : (Array.isArray(staffVal && staffVal.staffList) ? staffVal.staffList : null));
      if (staffArr) {
        state.staffList = staffArr;
        buildStaffMap(state.staffList);
      }

      if (jobsRes.status === 'fulfilled' && jobsRes.value) {
        const jobs = Array.isArray(jobsRes.value.jobs)
          ? jobsRes.value.jobs
          : (Array.isArray(jobsRes.value) ? jobsRes.value : []);
        computeTodaySpecialCounts(jobs);
      }

      state.hasLoadedOnce = true;
      populateFilterDropdowns();
      applyFiltersAndRender();
    } catch (err) {
      if (tbody && window.CWP_ADMIN_V2.ui) {
        window.CWP_ADMIN_V2.ui.renderErrorState(tbody, {
          title: 'Failed to load daily assignments',
          message: err.message || 'Unable to fetch assignments from server.',
          onRetry: () => loadData({ force: true })
        });
      }
      showToast(err.message || 'Failed to load daily assignments', 'error');
    } finally {
      state.isLoading = false;
    }
  }

  function getStaffAssignedCount(staff) {
    const dbId = String(staff.dbId || staff.id || '').toLowerCase();
    const code = String(staff.staffCode || staff.staff_code || staff.id || '').toLowerCase();
    return state.assignments.filter((r) => {
      if (!r.isAssigned) return false;
      const rId = String(r.staffId || '').toLowerCase();
      const rCode = String(r.staffCode || '').toLowerCase();
      return (dbId && rId === dbId) || (code && (rCode === code || rId === code));
    }).length;
  }

  function populateFilterDropdowns() {
    const staffSelect = document.getElementById('v2AjFilterStaff');
    if (staffSelect) {
      const currentVal = state.filters.staff;
      let html = '<option value="all">Staff: All</option><option value="unassigned">Unassigned Only</option>';
      const sortedStaff = state.staffList
        .filter(s => isDccEligible(s) || getStaffAssignedCount(s) > 0)
        .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
      sortedStaff.forEach((s) => {
        const count = getStaffAssignedCount(s);
        const key = s.dbId || s.id;
        const statusTag = !isStaffAvailable(s) ? ' [Inactive]' : (!isDccEligible(s) ? ' [Services Only]' : '');
        html += `<option value="${escapeHtml(key)}">${escapeHtml(s.name)} (${count})${statusTag}</option>`;
      });
      staffSelect.innerHTML = html;
      staffSelect.value = currentVal;
      if (staffSelect.value !== currentVal) {
        staffSelect.value = 'all';
        state.filters.staff = 'all';
      }
    }

    const locSelect = document.getElementById('v2AjFilterLocation');
    if (locSelect) {
      const currentLoc = state.filters.location;
      const locs = Array.from(new Set(
        state.assignments
          .map(r => String(r.locationName || '').trim())
          .filter(Boolean)
      )).sort((a, b) => a.localeCompare(b));
      let html = '<option value="all">Area / Location: All</option>';
      locs.forEach((loc) => {
        html += `<option value="${escapeHtml(loc)}">${escapeHtml(loc)}</option>`;
      });
      locSelect.innerHTML = html;
      locSelect.value = currentLoc;
      if (locSelect.value !== currentLoc) {
        locSelect.value = 'all';
        state.filters.location = 'all';
      }
    }
  }

  function renderKpisAndExceptions() {
    const { total, assigned, unassigned } = state.summary;
    const availStaff = state.staffList.filter(isDccEligible).length;
    const coverage = total > 0 ? Math.round((assigned / total) * 100) : 0;

    const totalPill = document.getElementById('v2AjTotalPill');
    if (totalPill) totalPill.textContent = `${total} Daily Subscribers`;

    const kpiTotal = document.getElementById('v2AjKpiTotal');
    const kpiAssigned = document.getElementById('v2AjKpiAssigned');
    const kpiUnassigned = document.getElementById('v2AjKpiUnassigned');
    const kpiStaff = document.getElementById('v2AjKpiStaff');
    const kpiCoverage = document.getElementById('v2AjKpiCoverage');
    const kpiCoverageMeta = document.getElementById('v2AjKpiCoverageMeta');
    const quickCount = document.getElementById('v2AjUnassignedQuickCount');
    const quickBtn = document.getElementById('v2AjBtnUnassignedQuick');
    const unassignedCard = document.getElementById('v2AjKpiCardUnassigned');

    if (kpiTotal) kpiTotal.textContent = String(total);
    if (kpiAssigned) kpiAssigned.textContent = String(assigned);
    if (kpiUnassigned) kpiUnassigned.textContent = String(unassigned);
    if (kpiStaff) kpiStaff.textContent = String(availStaff);
    if (kpiCoverage) kpiCoverage.textContent = `${coverage}%`;
    if (kpiCoverageMeta) kpiCoverageMeta.textContent = `${assigned} of ${total} covered`;
    if (quickCount) quickCount.textContent = String(unassigned);

    if (quickBtn) {
      quickBtn.classList.toggle('has-pending', unassigned > 0);
      quickBtn.classList.toggle('is-active', state.filters.status === 'unassigned');
    }
    if (unassignedCard) {
      unassignedCard.classList.toggle('is-warn', unassigned > 0);
    }

    // Active KPI highlight
    document.querySelectorAll('#v2AjKpiStrip .cwp-v2-aj-kpi-card').forEach((card) => {
      const mode = card.getAttribute('data-aj-kpi');
      let active = false;
      if (state.activeView === 'staff' && mode === 'staff_view') active = true;
      else if (state.activeView === 'roster') {
        if (mode === 'all' && state.filters.status === 'all') active = true;
        if (mode === 'assigned' && state.filters.status === 'assigned') active = true;
        if (mode === 'unassigned' && state.filters.status === 'unassigned') active = true;
      }
      card.classList.toggle('is-active', active);
    });

    // Real operational exceptions
    const excBar = document.getElementById('v2AjExceptionsBar');
    if (excBar) {
      let inactiveStaffCount = 0;
      let missingSeqCount = 0;
      let missingAddrCount = 0;

      state.assignments.forEach((row) => {
        const flags = getRowExceptions(row);
        if (flags.includes('inactive_staff')) inactiveStaffCount += 1;
        if (flags.includes('missing_sequence')) missingSeqCount += 1;
        if (flags.includes('missing_address')) missingAddrCount += 1;
      });

      const pills = [];
      if (unassigned > 0) {
        pills.push({ key: 'unassigned', label: `${unassigned} Unassigned` });
      }
      if (inactiveStaffCount > 0) {
        pills.push({ key: 'inactive_staff', label: `${inactiveStaffCount} Inactive/Locked Staff` });
      }
      if (missingSeqCount > 0) {
        pills.push({ key: 'missing_sequence', label: `${missingSeqCount} Missing Stop Order` });
      }
      if (missingAddrCount > 0) {
        pills.push({ key: 'missing_address', label: `${missingAddrCount} Missing Address` });
      }

      if (pills.length === 0) {
        excBar.hidden = true;
        excBar.innerHTML = '';
      } else {
        excBar.hidden = false;
        const hintHtml = state.filters.status === 'missing_address'
          ? '<span class="cwp-v2-aj-exc-hint">Click "Fix Address" or "Missing address" on any row below to add its service address.</span>'
          : (missingAddrCount > 0 && state.filters.status !== 'missing_address'
            ? '<span class="cwp-v2-aj-exc-hint">Click any badge to filter, then fix rows directly inline.</span>'
            : '');
        excBar.innerHTML = `
          <span class="cwp-v2-aj-exc-label">
            <span class="material-symbols-outlined cwp-v2-aj-icon-16" aria-hidden="true">error</span>
            <span>Attention Needed:</span>
          </span>
          ${pills.map(p => `
            <button type="button" class="cwp-v2-aj-exc-pill ${state.filters.status === p.key ? 'is-active' : ''}" data-aj-exc="${escapeHtml(p.key)}">
              ${escapeHtml(p.label)}
            </button>
          `).join('')}
          ${hintHtml}
        `;
      }
    }
  }

  function applyFiltersAndRender() {
    const q = state.searchQuery.toLowerCase().trim();
    const { status, staff, location } = state.filters;

    state.filtered = state.assignments.filter((row) => {
      const exc = getRowExceptions(row);
      if (status === 'assigned' && !row.isAssigned) return false;
      if (status === 'unassigned' && row.isAssigned) return false;
      if (status === 'exceptions' && exc.length === 0) return false;
      if (status === 'inactive_staff' && !exc.includes('inactive_staff')) return false;
      if (status === 'missing_sequence' && !exc.includes('missing_sequence')) return false;
      if (status === 'missing_address' && !exc.includes('missing_address')) return false;

      if (staff === 'unassigned') {
        if (row.isAssigned) return false;
      } else if (staff !== 'all') {
        const sNorm = String(staff).toLowerCase();
        const rId = String(row.staffId || '').toLowerCase();
        const rCode = String(row.staffCode || '').toLowerCase();
        const matchedStaff = state.staffMap[sNorm];
        const mDbId = matchedStaff ? String(matchedStaff.dbId || '').toLowerCase() : '';
        const mCode = matchedStaff ? String(matchedStaff.id || '').toLowerCase() : '';
        if (rId !== sNorm && rCode !== sNorm && (!mDbId || rId !== mDbId) && (!mCode || rCode !== mCode)) {
          return false;
        }
      }

      if (location !== 'all') {
        if (String(row.locationName || '').trim() !== location) return false;
      }

      if (q) {
        const hay = [
          row.customerName,
          row.customerNameHi,
          row.customerCode,
          row.phone,
          row.vehicleNumber,
          row.brandOrModel,
          row.packageType,
          row.locationName,
          row.address,
          row.locality,
          row.staffName,
          row.staffCode
        ].map(v => String(v || '').toLowerCase()).join(' ');
        if (!hay.includes(q)) return false;
      }

      return true;
    });

    const totalPages = Math.max(1, Math.ceil(state.filtered.length / state.pagination.pageSize));
    if (state.pagination.currentPage > totalPages) {
      state.pagination.currentPage = totalPages;
    }

    renderKpisAndExceptions();
    if (state.activeView === 'staff') {
      renderStaffWorkloadTable();
    } else {
      renderRosterTable();
    }
  }

  function renderRosterTable() {
    const tbody = document.getElementById('v2AjTableBody');
    if (!tbody) return;

    const total = state.filtered.length;
    const { currentPage, pageSize } = state.pagination;
    const startIdx = (currentPage - 1) * pageSize;
    const pageRows = state.filtered.slice(startIdx, startIdx + pageSize);

    if (total === 0) {
      if (window.CWP_ADMIN_V2.ui) {
        const isFiltered = Boolean(state.searchQuery || state.filters.status !== 'all' || state.filters.staff !== 'all' || state.filters.location !== 'all');
        tbody.innerHTML = `<tr><td colspan="7"><div class="cwp-v2-empty-state-panel">
          <span class="material-symbols-outlined cwp-v2-empty-state-icon" aria-hidden="true">assignment</span>
          <div class="cwp-v2-empty-state-title">${isFiltered ? 'No matching daily assignments' : 'No active daily cleaning subscribers'}</div>
          <div class="cwp-v2-empty-state-desc">${isFiltered ? 'Try adjusting or resetting your search and filter criteria.' : 'Active daily car cleaning subscribers will appear here.'}</div>
          ${isFiltered ? '<button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-sm" id="v2AjEmptyResetBtn">Reset Filters</button>' : ''}
        </div></td></tr>`;
        const resetBtn = document.getElementById('v2AjEmptyResetBtn');
        if (resetBtn) resetBtn.addEventListener('click', resetFilters);
      } else {
        tbody.innerHTML = '<tr><td colspan="7" class="cwp-v2-aj-empty-cell">No matching assignments found.</td></tr>';
      }
      renderPagination(0, 0, 0);
      return;
    }

    const html = pageRows.map((row) => {
      const exc = getRowExceptions(row);
      const isInactiveStaff = exc.includes('inactive_staff');
      const isMissingSeq = exc.includes('missing_sequence');
      const isMissingAddr = exc.includes('missing_address');

      let seqHtml = '<span class="cwp-v2-aj-seq-empty">--</span>';
      if (row.sequenceOrder != null) {
        seqHtml = `<span class="cwp-v2-aj-seq-pill">#${escapeHtml(row.sequenceOrder)}</span>`;
      } else if (isMissingSeq) {
        seqHtml = '<span class="cwp-v2-aj-seq-warn" title="Assigned without route stop order"><span class="material-symbols-outlined cwp-v2-aj-icon-12" aria-hidden="true">warning</span>No stop</span>';
      }

      let staffHtml = '<span class="cwp-v2-aj-status-badge is-unassigned">Unassigned</span>';
      if (row.isAssigned) {
        const initial = String(row.staffName || 'S').trim().charAt(0).toUpperCase() || 'S';
        const opCode = row.staffCode && !/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(row.staffCode) ? row.staffCode : '';
        staffHtml = `
          <div class="cwp-v2-aj-staff-pill">
            <span class="cwp-v2-aj-staff-avatar ${isInactiveStaff ? 'is-warn' : ''}">${escapeHtml(initial)}</span>
            <div>
              <div class="cwp-v2-aj-staff-name">${escapeHtml(row.staffName || 'Staff')}</div>
              ${opCode ? `<div class="cwp-v2-aj-staff-code">${escapeHtml(opCode)}</div>` : ''}
            </div>
          </div>
        `;
      }

      let statusHtml = '<span class="cwp-v2-aj-status-badge is-assigned">Assigned</span>';
      if (!row.isAssigned) {
        statusHtml = '<span class="cwp-v2-aj-status-badge is-unassigned">Unassigned</span>';
      } else if (isInactiveStaff) {
        statusHtml = '<span class="cwp-v2-aj-status-badge is-exception">Staff Inactive</span>';
      }

      const addrText = row.locality || row.address || '';
      const mapsLink = row.googleMapsUrl
        ? `<a href="${escapeHtml(row.googleMapsUrl)}" target="_blank" rel="noopener" class="cwp-v2-aj-maps-link" title="Open in Google Maps" aria-label="Open in Google Maps"><span class="material-symbols-outlined cwp-v2-aj-icon-15">location_on</span></a>`
        : '';
      const rowDataAttrs = `data-customer-id="${escapeHtml(row.customerId)}" data-subscription-id="${escapeHtml(row.subscriptionId || '')}" data-vehicle-id="${escapeHtml(row.vehicleId || '')}"`;
      const editLocIconBtn = !isMissingAddr
        ? `<button type="button" class="cwp-v2-aj-loc-edit-btn" data-aj-action="edit-address" ${rowDataAttrs} title="Edit service address" aria-label="Edit service address"><span class="material-symbols-outlined cwp-v2-aj-icon-13" aria-hidden="true">edit</span></button>`
        : '';
      const addrHtml = isMissingAddr
        ? `<button type="button" class="cwp-v2-aj-loc-fix-btn" data-aj-action="edit-address" ${rowDataAttrs} title="Add missing service address">
            <span class="material-symbols-outlined cwp-v2-aj-icon-13" aria-hidden="true">add_location_alt</span>
            <span>Missing address · Add</span>
          </button>`
        : `<div class="cwp-v2-aj-loc-addr" title="${escapeHtml(addrText)}">${escapeHtml(addrText)}</div>`;

      const fixAddrActionBtn = isMissingAddr
        ? `
          <button type="button" class="cwp-v2-aj-btn-sm is-warn" data-aj-action="edit-address" ${rowDataAttrs} title="Add missing service address">
            <span class="material-symbols-outlined cwp-v2-aj-icon-14" aria-hidden="true">add_location_alt</span>
            <span>Fix Address</span>
          </button>
        `
        : '';

      const actionsHtml = row.isAssigned
        ? `
          ${fixAddrActionBtn}
          <button type="button" class="cwp-v2-aj-btn-sm" data-aj-action="assign" ${rowDataAttrs} title="Reassign Staff">
            <span class="material-symbols-outlined cwp-v2-aj-icon-14" aria-hidden="true">sync_alt</span>
            <span>Reassign</span>
          </button>
          <button type="button" class="cwp-v2-aj-btn-sm is-danger" data-aj-action="unassign" ${rowDataAttrs} title="Unassign Cleaner">
            <span class="material-symbols-outlined cwp-v2-aj-icon-14" aria-hidden="true">person_remove</span>
          </button>
        `
        : `
          ${fixAddrActionBtn}
          <button type="button" class="cwp-v2-aj-btn-sm is-primary" data-aj-action="assign" ${rowDataAttrs} title="Assign Cleaner">
            <span class="material-symbols-outlined cwp-v2-aj-icon-14" aria-hidden="true">person_add</span>
            <span>Assign</span>
          </button>
        `;

      return `
        <tr ${rowDataAttrs}>
          <td>${seqHtml}</td>
          <td>
            <div class="cwp-v2-aj-cust-name">${escapeHtml(row.customerName || 'Subscriber')}</div>
            ${row.phone ? `<div class="cwp-v2-aj-cust-sub"><span>${escapeHtml(row.phone)}</span></div>` : ''}
          </td>
          <td>
            <div class="cwp-v2-aj-veh-plate">${escapeHtml(row.vehicleNumber || 'Unregistered')}</div>
            <div class="cwp-v2-aj-veh-pkg">${escapeHtml(row.packageType || 'Daily Clean')}</div>
          </td>
          <td>
            <div class="cwp-v2-aj-loc-row">
              ${row.locationName ? `<span class="cwp-v2-aj-loc-badge">${escapeHtml(row.locationName)}</span>` : ''}
              ${mapsLink}
              ${editLocIconBtn}
            </div>
            ${addrHtml}
          </td>
          <td>${staffHtml}</td>
          <td>${statusHtml}</td>
          <td class="cwp-v2-aj-cell-right">
            <div class="cwp-v2-aj-row-actions">${actionsHtml}</div>
          </td>
        </tr>
      `;
    }).join('');

    tbody.innerHTML = html;
    renderPagination(total, startIdx + 1, Math.min(startIdx + pageRows.length, total));
  }

  function renderPagination(total, from, to) {
    const info = document.getElementById('v2AjPageInfo');
    const prevBtn = document.getElementById('v2AjPagePrev');
    const nextBtn = document.getElementById('v2AjPageNext');
    const numbersEl = document.getElementById('v2AjPageNumbers');
    const totalPages = Math.max(1, Math.ceil(total / state.pagination.pageSize));
    const curr = state.pagination.currentPage;

    if (info) {
      info.textContent = total === 0 ? 'Showing 0 of 0 assignments' : `Showing ${from}–${to} of ${total} assignments`;
    }
    if (prevBtn) prevBtn.disabled = curr <= 1;
    if (nextBtn) nextBtn.disabled = curr >= totalPages || total === 0;

    if (numbersEl) {
      let btns = '';
      const maxButtons = 5;
      let startPage = Math.max(1, curr - 2);
      let endPage = Math.min(totalPages, startPage + maxButtons - 1);
      if (endPage - startPage + 1 < maxButtons) {
        startPage = Math.max(1, endPage - maxButtons + 1);
      }
      for (let p = startPage; p <= endPage; p += 1) {
        btns += `<button type="button" class="cwp-v2-aj-page-btn ${p === curr ? 'is-active' : ''}" data-aj-page="${p}">${p}</button>`;
      }
      numbersEl.innerHTML = btns;
    }
  }

  function renderStaffWorkloadTable() {
    const tbody = document.getElementById('v2AjStaffTableBody');
    if (!tbody) return;

    const visibleStaff = state.staffList.filter(s => isDccEligible(s) || getStaffAssignedCount(s) > 0);
    if (visibleStaff.length === 0) {
      tbody.innerHTML = '<tr><td colspan="6" class="cwp-v2-aj-empty-cell">No DCC-eligible staff records available.</td></tr>';
      return;
    }

    const sorted = [...visibleStaff].sort((a, b) => {
      const aAvail = isDccEligible(a) ? 0 : 1;
      const bAvail = isDccEligible(b) ? 0 : 1;
      if (aAvail !== bAvail) return aAvail - bAvail;
      return getStaffAssignedCount(b) - getStaffAssignedCount(a);
    });

    tbody.innerHTML = sorted.map((s) => {
      const avail = isDccEligible(s);
      const active = isStaffActive(s);
      const routeCars = getStaffAssignedCount(s);
      const dbId = String(s.dbId || s.id || '').toLowerCase();
      const displayCode = s.staffCode || s.staff_code || s.id || '';
      const code = String(displayCode).toLowerCase();
      const specToday = state.todaySpecialCounts[code] || state.todaySpecialCounts[dbId] || 0;

      let availBadge = '<span class="cwp-v2-aj-status-badge is-assigned">Active</span>';
      if (!active) {
        availBadge = '<span class="cwp-v2-aj-status-badge is-exception">Inactive</span>';
      } else if (s.isLocked) {
        availBadge = '<span class="cwp-v2-aj-status-badge is-unassigned">Locked</span>';
      } else if (!avail) {
        availBadge = '<span class="cwp-v2-aj-status-badge is-exception">Services Only</span>';
      }

      const initial = String(s.name || 'S').trim().charAt(0).toUpperCase() || 'S';
      const staffFilterKey = s.dbId || s.id;

      return `
        <tr>
          <td>
            <div class="cwp-v2-aj-staff-pill">
              <span class="cwp-v2-aj-staff-avatar ${avail ? '' : 'is-warn'}">${escapeHtml(initial)}</span>
              <div>
                <div class="cwp-v2-aj-staff-name">${escapeHtml(s.name || displayCode)}</div>
                <div class="cwp-v2-aj-staff-code">${escapeHtml(displayCode)}${s.phone ? ` • ${escapeHtml(s.phone)}` : ''}</div>
              </div>
            </div>
          </td>
          <td>${escapeHtml(s.designationName || s.role || 'Cleaner')}</td>
          <td>${availBadge}</td>
          <td><strong>${routeCars}</strong> ${routeCars === 1 ? 'car' : 'cars'}</td>
          <td><strong>${specToday}</strong> ${specToday === 1 ? 'job' : 'jobs'}</td>
          <td class="cwp-v2-aj-cell-right">
            <button type="button" class="cwp-v2-aj-btn-sm" data-aj-filter-staff="${escapeHtml(staffFilterKey)}">
              <span class="material-symbols-outlined cwp-v2-aj-icon-14" aria-hidden="true">filter_alt</span>
              <span>View Roster (${routeCars})</span>
            </button>
          </td>
        </tr>
      `;
    }).join('');
  }

  function switchView(viewName) {
    state.activeView = viewName === 'staff' ? 'staff' : 'roster';
    const rosterCard = document.getElementById('v2AjRosterCard');
    const staffCard = document.getElementById('v2AjStaffCard');
    const toolbar = document.getElementById('v2AjToolbar');
    const tabRoster = document.getElementById('v2AjTabRoster');
    const tabStaff = document.getElementById('v2AjTabStaff');

    if (rosterCard) rosterCard.hidden = state.activeView !== 'roster';
    if (staffCard) staffCard.hidden = state.activeView !== 'staff';
    if (toolbar) toolbar.hidden = state.activeView !== 'roster';

    if (tabRoster) {
      tabRoster.classList.toggle('is-active', state.activeView === 'roster');
      tabRoster.setAttribute('aria-selected', state.activeView === 'roster' ? 'true' : 'false');
    }
    if (tabStaff) {
      tabStaff.classList.toggle('is-active', state.activeView === 'staff');
      tabStaff.setAttribute('aria-selected', state.activeView === 'staff' ? 'true' : 'false');
    }

    renderKpisAndExceptions();
    if (state.activeView === 'staff') {
      renderStaffWorkloadTable();
    } else {
      renderRosterTable();
    }
  }

  function resetFilters() {
    state.searchQuery = '';
    state.filters.status = 'all';
    state.filters.staff = 'all';
    state.filters.location = 'all';
    state.pagination.currentPage = 1;

    const searchInp = document.getElementById('v2AjSearchInput');
    const clearBtn = document.getElementById('v2AjSearchClear');
    const statusSel = document.getElementById('v2AjFilterStatus');
    const staffSel = document.getElementById('v2AjFilterStaff');
    const locSel = document.getElementById('v2AjFilterLocation');

    if (searchInp) searchInp.value = '';
    if (clearBtn) clearBtn.classList.remove('is-visible');
    if (statusSel) statusSel.value = 'all';
    if (staffSel) staffSel.value = 'all';
    if (locSel) locSel.value = 'all';

    applyFiltersAndRender();
  }

  function findAssignmentRow(customerId, subscriptionId = null, vehicleId = null) {
    return state.assignments.find(r =>
      (subscriptionId && r.subscriptionId === subscriptionId && (!vehicleId || r.vehicleId === vehicleId)) ||
      (vehicleId && r.vehicleId === vehicleId) ||
      (r.customerId === customerId)
    ) || null;
  }

  function renderAssignModalSummary(row) {
    const summaryEl = document.getElementById('v2AjModalSummary');
    if (!summaryEl || !row) return;
    const currentStaffLabel = row.isAssigned
      ? `${row.staffName || 'Staff'}${row.staffCode ? ` (${row.staffCode})` : ''}${row.sequenceOrder != null ? ` • Stop #${row.sequenceOrder}` : ''}`
      : 'Unassigned';
    const hasAddr = Boolean(String(row.locality || row.address || '').trim());
    summaryEl.innerHTML = `
      <div class="cwp-v2-aj-modal-summary-row">
        <span class="cwp-v2-aj-modal-summary-label">Customer</span>
        <span class="cwp-v2-aj-modal-summary-val">${escapeHtml(row.customerName || 'Subscriber')} (${escapeHtml(row.phone || '--')})</span>
      </div>
      <div class="cwp-v2-aj-modal-summary-row">
        <span class="cwp-v2-aj-modal-summary-label">Vehicle &amp; Plan</span>
        <span class="cwp-v2-aj-modal-summary-val" style="font-weight:700; color:var(--cwp-v2-sys-primary, #0284c7);">${escapeHtml(row.vehicleNumber || 'Unregistered')} • ${escapeHtml(row.packageType || 'Daily Clean')}</span>
      </div>
      <div class="cwp-v2-aj-modal-summary-row">
        <span class="cwp-v2-aj-modal-summary-label">Location</span>
        <span class="cwp-v2-aj-modal-summary-val">
          <span>${escapeHtml(row.locationName || 'Home')} — ${escapeHtml(row.locality || row.address || 'Address not set')}</span>
          <button type="button" class="cwp-v2-aj-modal-inline-btn ${hasAddr ? '' : 'is-warn'}" data-aj-modal-edit-addr="1">
            <span>${hasAddr ? 'Edit' : 'Add Address'}</span>
          </button>
        </span>
      </div>
      <div class="cwp-v2-aj-modal-summary-row">
        <span class="cwp-v2-aj-modal-summary-label">Current Assignment</span>
        <span class="cwp-v2-aj-modal-summary-val">${escapeHtml(currentStaffLabel)}</span>
      </div>
    `;
  }

  function openAssignModal(customerId, triggerEl, subscriptionId = null, vehicleId = null) {
    const row = findAssignmentRow(customerId, subscriptionId, vehicleId);
    if (!row) return;

    state.modalCustomerId = row.customerId || customerId;
    state.modalSubscriptionId = row.subscriptionId || subscriptionId;
    state.modalVehicleId = row.vehicleId || vehicleId;

    const titleEl = document.getElementById('v2AjModalTitle');
    const subEl = document.getElementById('v2AjModalSubtitle');
    const custInput = document.getElementById('v2AjModalCustomerId');
    const subInput = document.getElementById('v2AjModalSubscriptionId');
    const vehInput = document.getElementById('v2AjModalVehicleId');
    const staffSelect = document.getElementById('v2AjModalStaffSelect');
    const errEl = document.getElementById('v2AjModalError');
    const unassignBtn = document.getElementById('v2AjModalBtnUnassign');
    const submitBtn = document.getElementById('v2AjModalBtnSubmit');

    if (titleEl) titleEl.textContent = row.isAssigned ? 'Reassign Vehicle Cleaner' : 'Assign Vehicle Cleaner';
    if (subEl) subEl.textContent = row.isAssigned ? 'Transfer vehicle to another cleaner route' : 'Allocate vehicle to a cleaner daily route';
    if (custInput) custInput.value = state.modalCustomerId;
    if (subInput) subInput.value = state.modalSubscriptionId || '';
    if (vehInput) vehInput.value = state.modalVehicleId || '';
    if (errEl) {
      errEl.hidden = true;
      errEl.textContent = '';
    }
    if (unassignBtn) unassignBtn.hidden = !row.isAssigned;
    if (submitBtn) submitBtn.disabled = false;

    renderAssignModalSummary(row);

    if (staffSelect) {
      const eligible = state.staffList.filter(isDccEligible).sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
      let optsHtml = '<option value="">-- Select Eligible Cleaner --</option>';
      eligible.forEach((s) => {
        const count = getStaffAssignedCount(s);
        const sCode = s.staffCode || s.staff_code || s.id || '';
        const sDbId = s.dbId || s.id || '';
        const isCurrent = row.isAssigned && (
          (row.staffId && sDbId && String(row.staffId).toLowerCase() === String(sDbId).toLowerCase()) ||
          (row.staffCode && sCode && String(row.staffCode).toLowerCase() === String(sCode).toLowerCase())
        );
        const val = sDbId || sCode;
        optsHtml += `<option value="${escapeHtml(val)}" ${isCurrent ? 'disabled' : ''}>${escapeHtml(s.name)} (${escapeHtml(sCode)}) — ${count} cars${isCurrent ? ' (Current)' : ''}</option>`;
      });
      staffSelect.innerHTML = optsHtml;
      staffSelect.value = '';
    }

    if (window.CWP_ADMIN_V2.overlay) {
      window.CWP_ADMIN_V2.overlay.open('v2ModalAjAssign', {
        triggerEl: triggerEl || document.activeElement,
        initialFocus: '#v2AjModalStaffSelect'
      });
    }
  }

  async function handleAssignSubmit(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (state.isSubmitting) return;

    const customerId = (document.getElementById('v2AjModalCustomerId') || {}).value || state.modalCustomerId;
    const subscriptionId = (document.getElementById('v2AjModalSubscriptionId') || {}).value || state.modalSubscriptionId;
    const vehicleId = (document.getElementById('v2AjModalVehicleId') || {}).value || state.modalVehicleId;
    const staffId = (document.getElementById('v2AjModalStaffSelect') || {}).value || '';
    const errEl = document.getElementById('v2AjModalError');
    const submitBtn = document.getElementById('v2AjModalBtnSubmit');

    if ((!customerId && !subscriptionId && !vehicleId) || !staffId) {
      if (errEl) {
        errEl.textContent = 'Please select an eligible staff cleaner.';
        errEl.hidden = false;
      }
      return;
    }

    state.isSubmitting = true;
    if (errEl) errEl.hidden = true;

    try {
      await window.CWP_ADMIN_V2.api.withLoadingButton(submitBtn, async () => {
        const res = await window.CWP_ADMIN_V2.api.request('assignDailyCleanCustomer', {
          customerId,
          subscriptionId,
          vehicleId,
          staffId
        });

        if (!res || res.success === false) {
          throw new Error((res && res.error) || 'Failed to save assignment.');
        }

        if (window.CWP_ADMIN_V2.overlay) {
          window.CWP_ADMIN_V2.overlay.close('v2ModalAjAssign');
        }
        showToast(res.message || 'Daily cleaner assigned successfully.', 'success');
        await loadData({ force: true });
        if (window.CWP_ADMIN_V2.notifications && typeof window.CWP_ADMIN_V2.notifications.refreshBadges === 'function') {
          window.CWP_ADMIN_V2.notifications.refreshBadges();
        }
      });
    } catch (err) {
      if (errEl) {
        errEl.textContent = err.message || 'Unable to assign cleaner. Please retry.';
        errEl.hidden = false;
      }
      showToast(err.message || 'Assignment failed', 'error');
    } finally {
      state.isSubmitting = false;
    }
  }

  function openAddressModal(customerId, triggerEl, subscriptionId = null, vehicleId = null) {
    const row = findAssignmentRow(customerId, subscriptionId, vehicleId);
    if (!row) return;

    state.addressCustomerId = row.customerId || customerId;
    state.addressLocationId = row.locationId || null;
    state.addressSubscriptionId = row.subscriptionId || subscriptionId;
    state.addressVehicleId = row.vehicleId || vehicleId;

    const titleEl = document.getElementById('v2AjAddrModalTitle');
    const custInput = document.getElementById('v2AjAddrCustomerId');
    const locInput = document.getElementById('v2AjAddrLocationId');
    const subInput = document.getElementById('v2AjAddrSubscriptionId');
    const vehInput = document.getElementById('v2AjAddrVehicleId');
    const summaryEl = document.getElementById('v2AjAddrSummary');
    const labelInput = document.getElementById('v2AjAddrLabel');
    const textInput = document.getElementById('v2AjAddrText');
    const mapsInput = document.getElementById('v2AjAddrMapsUrl');
    const parkingInput = document.getElementById('v2AjAddrParking');
    const errEl = document.getElementById('v2AjAddrError');
    const submitBtn = document.getElementById('v2AjAddrBtnSubmit');

    const hasExistingAddr = Boolean(String(row.address || row.locality || '').trim());
    if (titleEl) titleEl.textContent = hasExistingAddr ? 'Edit Service Address' : 'Add Missing Service Address';
    if (custInput) custInput.value = state.addressCustomerId || '';
    if (locInput) locInput.value = state.addressLocationId || '';
    if (subInput) subInput.value = state.addressSubscriptionId || '';
    if (vehInput) vehInput.value = state.addressVehicleId || '';
    if (labelInput) labelInput.value = row.locationName || 'Home';
    if (textInput) textInput.value = row.address || row.locality || '';
    if (mapsInput) mapsInput.value = row.googleMapsUrl || '';
    if (parkingInput) parkingInput.value = row.parkingDetails || '';
    if (errEl) {
      errEl.hidden = true;
      errEl.textContent = '';
    }
    if (submitBtn) submitBtn.disabled = false;

    if (summaryEl) {
      summaryEl.innerHTML = `
        <div class="cwp-v2-aj-modal-summary-row">
          <span class="cwp-v2-aj-modal-summary-label">Customer</span>
          <span class="cwp-v2-aj-modal-summary-val">${escapeHtml(row.customerName || 'Subscriber')} (${escapeHtml(row.phone || '--')})</span>
        </div>
        <div class="cwp-v2-aj-modal-summary-row">
          <span class="cwp-v2-aj-modal-summary-label">Vehicle &amp; Plan</span>
          <span class="cwp-v2-aj-modal-summary-val">${escapeHtml(row.vehicleNumber || 'Unregistered')} • ${escapeHtml(row.packageType || 'Daily Clean')}</span>
        </div>
      `;
    }

    if (window.CWP_ADMIN_V2.overlay) {
      window.CWP_ADMIN_V2.overlay.open('v2ModalAjAddress', {
        triggerEl: triggerEl || document.activeElement,
        initialFocus: '#v2AjAddrText'
      });
    }
  }

  async function handleAddressSubmit(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (state.isSubmitting) return;

    const customerId = (document.getElementById('v2AjAddrCustomerId') || {}).value || state.addressCustomerId;
    const locationId = ((document.getElementById('v2AjAddrLocationId') || {}).value || state.addressLocationId || '').trim();
    const label = ((document.getElementById('v2AjAddrLabel') || {}).value || '').trim() || 'Home';
    const addressText = ((document.getElementById('v2AjAddrText') || {}).value || '').trim();
    const googleMapsUrl = ((document.getElementById('v2AjAddrMapsUrl') || {}).value || '').trim();
    const parkingDetails = ((document.getElementById('v2AjAddrParking') || {}).value || '').trim();
    const errEl = document.getElementById('v2AjAddrError');
    const submitBtn = document.getElementById('v2AjAddrBtnSubmit');

    if (!customerId) return;
    if (!addressText) {
      if (errEl) {
        errEl.textContent = 'Please enter the full service address.';
        errEl.hidden = false;
      }
      return;
    }

    state.isSubmitting = true;
    if (errEl) errEl.hidden = true;

    try {
      await window.CWP_ADMIN_V2.api.withLoadingButton(submitBtn, async () => {
        const payload = {
          customerId,
          label,
          addressText,
          googleMapsUrl: googleMapsUrl || null,
          parkingDetails: parkingDetails || null
        };
        if (locationId) {
          payload.locationId = locationId;
        } else {
          payload.isPrimary = true;
        }

        const res = await window.CWP_ADMIN_V2.api.request('saveCustomerLocation', payload);
        if (!res || res.success === false) {
          throw new Error((res && res.error) || 'Failed to save service address.');
        }

        if (window.CWP_ADMIN_V2.overlay) {
          window.CWP_ADMIN_V2.overlay.close('v2ModalAjAddress');
        }

        await loadData({ force: true });

        if (state.filters.status === 'missing_address') {
          const remainingMissing = state.assignments.filter(r => getRowExceptions(r).includes('missing_address')).length;
          if (remainingMissing === 0) {
            state.filters.status = 'all';
            const statusSel = document.getElementById('v2AjFilterStatus');
            if (statusSel) statusSel.value = 'all';
            state.pagination.currentPage = 1;
            applyFiltersAndRender();
            showToast('Service address saved. All missing addresses resolved.', 'success');
          } else {
            showToast('Service address updated.', 'success');
          }
        } else {
          showToast('Service address updated.', 'success');
        }

        const assignModal = document.getElementById('v2ModalAjAssign');
        if (assignModal && assignModal.style.display === 'flex' && state.modalCustomerId) {
          const refreshedRow = findAssignmentRow(state.modalCustomerId, state.modalSubscriptionId, state.modalVehicleId);
          if (refreshedRow) renderAssignModalSummary(refreshedRow);
        }

        if (window.CWP_ADMIN_V2.notifications && typeof window.CWP_ADMIN_V2.notifications.refreshBadges === 'function') {
          window.CWP_ADMIN_V2.notifications.refreshBadges();
        }
      }, 'Saving...');
    } catch (err) {
      if (errEl) {
        errEl.textContent = err.message || 'Unable to save address. Please retry.';
        errEl.hidden = false;
      }
      showToast(err.message || 'Failed to save address', 'error');
    } finally {
      state.isSubmitting = false;
    }
  }

  function openUnassignModal(customerId, triggerEl, subscriptionId = null, vehicleId = null) {
    const row = findAssignmentRow(customerId, subscriptionId, vehicleId);
    if (!row) return;

    state.unassignCustomerId = row.customerId || customerId;
    state.unassignSubscriptionId = row.subscriptionId || subscriptionId;
    state.unassignVehicleId = row.vehicleId || vehicleId;

    const custInput = document.getElementById('v2AjUnassignCustId');
    const subInput = document.getElementById('v2AjUnassignSubscriptionId');
    const vehInput = document.getElementById('v2AjUnassignVehicleId');
    const promptEl = document.getElementById('v2AjUnassignPrompt');
    const reasonEl = document.getElementById('v2AjUnassignReason');
    const errEl = document.getElementById('v2AjUnassignError');
    const confirmBtn = document.getElementById('v2AjUnassignBtnConfirm');

    if (custInput) custInput.value = state.unassignCustomerId;
    if (subInput) subInput.value = state.unassignSubscriptionId || '';
    if (vehInput) vehInput.value = state.unassignVehicleId || '';

    if (promptEl) {
      const vehLabel = row.vehicleNumber ? `${row.vehicleNumber} (${row.customerName || 'Customer'})` : (row.customerName || 'this customer');
      promptEl.textContent = `Remove ${vehLabel} from ${row.staffName || 'their assigned cleaner'}'s daily cleaning route?`;
    }
    if (reasonEl) reasonEl.value = '';
    if (errEl) {
      errEl.hidden = true;
      errEl.textContent = '';
    }
    if (confirmBtn) confirmBtn.disabled = false;

    if (window.CWP_ADMIN_V2.overlay) {
      window.CWP_ADMIN_V2.overlay.open('v2ModalAjUnassign', {
        triggerEl: triggerEl || document.activeElement,
        initialFocus: '#v2AjUnassignReason'
      });
    }
  }

  async function handleUnassignConfirm(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (state.isSubmitting) return;

    const customerId = (document.getElementById('v2AjUnassignCustId') || {}).value || state.unassignCustomerId;
    const subscriptionId = (document.getElementById('v2AjUnassignSubscriptionId') || {}).value || state.unassignSubscriptionId;
    const vehicleId = (document.getElementById('v2AjUnassignVehicleId') || {}).value || state.unassignVehicleId;
    const reason = (document.getElementById('v2AjUnassignReason') || {}).value || 'Unassigned by admin';
    const errEl = document.getElementById('v2AjUnassignError');
    const confirmBtn = document.getElementById('v2AjUnassignBtnConfirm');

    if (!customerId && !subscriptionId && !vehicleId) return;

    state.isSubmitting = true;
    if (errEl) errEl.hidden = true;

    try {
      await window.CWP_ADMIN_V2.api.withLoadingButton(confirmBtn, async () => {
        const res = await window.CWP_ADMIN_V2.api.request('unassignDailyCleanCustomer', {
          customerId,
          subscriptionId,
          vehicleId,
          reason: reason.trim() || 'Unassigned by admin'
        });

        if (!res || res.success === false) {
          throw new Error((res && res.error) || 'Failed to unassign vehicle.');
        }

        if (window.CWP_ADMIN_V2.overlay) {
          window.CWP_ADMIN_V2.overlay.close('v2ModalAjUnassign');
        }
        showToast(res.message || 'Vehicle unassigned from daily route.', 'success');
        await loadData({ force: true });
        if (window.CWP_ADMIN_V2.notifications && typeof window.CWP_ADMIN_V2.notifications.refreshBadges === 'function') {
          window.CWP_ADMIN_V2.notifications.refreshBadges();
        }
      }, 'Unassigning...');
    } catch (err) {
      if (errEl) {
        errEl.textContent = err.message || 'Unable to unassign vehicle. Please retry.';
        errEl.hidden = false;
      }
      showToast(err.message || 'Unassign failed', 'error');
    } finally {
      state.isSubmitting = false;
    }
  }

  function openAddressModal(customerId, triggerEl, subscriptionId = null, vehicleId = null) {
    const row = findAssignmentRow(customerId, subscriptionId, vehicleId);
    if (!row) return;

    state.addressCustomerId = row.customerId || customerId;
    state.addressLocationId = row.locationId || null;
    state.addressSubscriptionId = row.subscriptionId || subscriptionId;
    state.addressVehicleId = row.vehicleId || vehicleId;

    const titleEl = document.getElementById('v2AjAddrModalTitle');
    const custInput = document.getElementById('v2AjAddrCustomerId');
    const locInput = document.getElementById('v2AjAddrLocationId');
    const subInput = document.getElementById('v2AjAddrSubscriptionId');
    const vehInput = document.getElementById('v2AjAddrVehicleId');
    const summaryEl = document.getElementById('v2AjAddrSummary');
    const labelInput = document.getElementById('v2AjAddrLabel');
    const textInput = document.getElementById('v2AjAddrText');
    const mapsInput = document.getElementById('v2AjAddrMapsUrl');
    const parkingInput = document.getElementById('v2AjAddrParking');
    const errEl = document.getElementById('v2AjAddrError');
    const submitBtn = document.getElementById('v2AjAddrBtnSubmit');

    const hasExistingAddr = Boolean(String(row.address || row.locality || '').trim());
    if (titleEl) titleEl.textContent = hasExistingAddr ? 'Edit Service Address' : 'Add Missing Service Address';
    if (custInput) custInput.value = state.addressCustomerId || '';
    if (locInput) locInput.value = state.addressLocationId || '';
    if (subInput) subInput.value = state.addressSubscriptionId || '';
    if (vehInput) vehInput.value = state.addressVehicleId || '';
    if (labelInput) labelInput.value = row.locationName || 'Home';
    if (textInput) textInput.value = row.address || row.locality || '';
    if (mapsInput) mapsInput.value = row.googleMapsUrl || '';
    if (parkingInput) parkingInput.value = row.parkingDetails || '';
    if (errEl) {
      errEl.hidden = true;
      errEl.textContent = '';
    }
    if (submitBtn) submitBtn.disabled = false;

    if (summaryEl) {
      summaryEl.innerHTML = `
        <div class="cwp-v2-aj-modal-summary-row">
          <span class="cwp-v2-aj-modal-summary-label">Customer</span>
          <span class="cwp-v2-aj-modal-summary-val">${escapeHtml(row.customerName || 'Subscriber')} (${escapeHtml(row.phone || '--')})</span>
        </div>
        <div class="cwp-v2-aj-modal-summary-row">
          <span class="cwp-v2-aj-modal-summary-label">Vehicle &amp; Plan</span>
          <span class="cwp-v2-aj-modal-summary-val">${escapeHtml(row.vehicleNumber || 'Unregistered')} • ${escapeHtml(row.packageType || 'Daily Clean')}</span>
        </div>
      `;
    }

    if (window.CWP_ADMIN_V2.overlay) {
      window.CWP_ADMIN_V2.overlay.open('v2ModalAjAddress', {
        triggerEl: triggerEl || document.activeElement,
        initialFocus: '#v2AjAddrText'
      });
    }
  }

  async function handleAddressSubmit(e) {
    if (e && e.preventDefault) e.preventDefault();
    if (state.isSubmitting) return;

    const customerId = (document.getElementById('v2AjAddrCustomerId') || {}).value || state.addressCustomerId;
    const locationId = ((document.getElementById('v2AjAddrLocationId') || {}).value || state.addressLocationId || '').trim();
    const label = ((document.getElementById('v2AjAddrLabel') || {}).value || '').trim() || 'Home';
    const addressText = ((document.getElementById('v2AjAddrText') || {}).value || '').trim();
    const googleMapsUrl = ((document.getElementById('v2AjAddrMapsUrl') || {}).value || '').trim();
    const parkingDetails = ((document.getElementById('v2AjAddrParking') || {}).value || '').trim();
    const errEl = document.getElementById('v2AjAddrError');
    const submitBtn = document.getElementById('v2AjAddrBtnSubmit');

    if (!customerId) return;
    if (!addressText) {
      if (errEl) {
        errEl.textContent = 'Please enter the full service address.';
        errEl.hidden = false;
      }
      return;
    }

    state.isSubmitting = true;
    if (errEl) errEl.hidden = true;

    try {
      await window.CWP_ADMIN_V2.api.withLoadingButton(submitBtn, async () => {
        const payload = {
          customerId,
          label,
          addressText,
          googleMapsUrl: googleMapsUrl || null,
          parkingDetails: parkingDetails || null
        };
        if (locationId) {
          payload.locationId = locationId;
        } else {
          payload.isPrimary = true;
        }

        const res = await window.CWP_ADMIN_V2.api.request('saveCustomerLocation', payload);
        if (!res || res.success === false) {
          throw new Error((res && res.error) || 'Failed to save service address.');
        }

        if (window.CWP_ADMIN_V2.overlay) {
          window.CWP_ADMIN_V2.overlay.close('v2ModalAjAddress');
        }

        await loadData({ force: true });

        if (state.filters.status === 'missing_address') {
          const remainingMissing = state.assignments.filter(r => getRowExceptions(r).includes('missing_address')).length;
          if (remainingMissing === 0) {
            state.filters.status = 'all';
            const statusSel = document.getElementById('v2AjFilterStatus');
            if (statusSel) statusSel.value = 'all';
            state.pagination.currentPage = 1;
            applyFiltersAndRender();
            showToast('Service address saved. All missing addresses resolved.', 'success');
          } else {
            showToast('Service address updated.', 'success');
          }
        } else {
          showToast('Service address updated.', 'success');
        }

        const assignModal = document.getElementById('v2ModalAjAssign');
        if (assignModal && assignModal.style.display === 'flex' && state.modalCustomerId) {
          const refreshedRow = findAssignmentRow(state.modalCustomerId, state.modalSubscriptionId, state.modalVehicleId);
          if (refreshedRow) renderAssignModalSummary(refreshedRow);
        }

        if (window.CWP_ADMIN_V2.notifications && typeof window.CWP_ADMIN_V2.notifications.refreshBadges === 'function') {
          window.CWP_ADMIN_V2.notifications.refreshBadges();
        }
      }, 'Saving...');
    } catch (err) {
      if (errEl) {
        errEl.textContent = err.message || 'Unable to save address. Please retry.';
        errEl.hidden = false;
      }
      showToast(err.message || 'Failed to save address', 'error');
    } finally {
      state.isSubmitting = false;
    }
  }

  function bindEvents() {
    const tabRoster = document.getElementById('v2AjTabRoster');
    const tabStaff = document.getElementById('v2AjTabStaff');
    if (tabRoster) tabRoster.addEventListener('click', () => switchView('roster'));
    if (tabStaff) tabStaff.addEventListener('click', () => switchView('staff'));

    const btnRefresh = document.getElementById('v2AjBtnRefresh');
    if (btnRefresh) btnRefresh.addEventListener('click', () => loadData({ force: true }));

    const quickUnassigned = document.getElementById('v2AjBtnUnassignedQuick');
    if (quickUnassigned) {
      quickUnassigned.addEventListener('click', () => {
        switchView('roster');
        state.filters.status = state.filters.status === 'unassigned' ? 'all' : 'unassigned';
        const statusSel = document.getElementById('v2AjFilterStatus');
        if (statusSel) statusSel.value = state.filters.status;
        state.pagination.currentPage = 1;
        applyFiltersAndRender();
      });
    }

    const kpiStrip = document.getElementById('v2AjKpiStrip');
    if (kpiStrip) {
      kpiStrip.addEventListener('click', (e) => {
        const card = e.target.closest('[data-aj-kpi]');
        if (!card) return;
        const mode = card.getAttribute('data-aj-kpi');
        if (mode === 'staff_view') {
          switchView('staff');
          return;
        }
        switchView('roster');
        state.filters.status = mode === 'assigned' ? 'assigned' : (mode === 'unassigned' ? 'unassigned' : 'all');
        const statusSel = document.getElementById('v2AjFilterStatus');
        if (statusSel) statusSel.value = state.filters.status;
        state.pagination.currentPage = 1;
        applyFiltersAndRender();
      });
    }

    const excBar = document.getElementById('v2AjExceptionsBar');
    if (excBar) {
      excBar.addEventListener('click', (e) => {
        const pill = e.target.closest('[data-aj-exc]');
        if (!pill) return;
        const key = pill.getAttribute('data-aj-exc');
        switchView('roster');
        state.filters.status = state.filters.status === key ? 'all' : key;
        const statusSel = document.getElementById('v2AjFilterStatus');
        if (statusSel) {
          statusSel.value = ['all', 'assigned', 'unassigned', 'exceptions'].includes(state.filters.status)
            ? state.filters.status
            : 'exceptions';
        }
        state.pagination.currentPage = 1;
        applyFiltersAndRender();
      });
    }

    const searchInp = document.getElementById('v2AjSearchInput');
    const searchClear = document.getElementById('v2AjSearchClear');
    if (searchInp) {
      searchInp.addEventListener('input', () => {
        const val = searchInp.value || '';
        if (searchClear) searchClear.classList.toggle('is-visible', val.length > 0);
        clearTimeout(searchTimer);
        searchTimer = setTimeout(() => {
          state.searchQuery = val;
          state.pagination.currentPage = 1;
          applyFiltersAndRender();
        }, 120);
      });
    }
    if (searchClear) {
      searchClear.addEventListener('click', () => {
        if (searchInp) searchInp.value = '';
        searchClear.classList.remove('is-visible');
        state.searchQuery = '';
        state.pagination.currentPage = 1;
        applyFiltersAndRender();
      });
    }

    const statusSel = document.getElementById('v2AjFilterStatus');
    if (statusSel) {
      statusSel.value = state.filters.status;
      statusSel.addEventListener('change', () => {
        state.filters.status = statusSel.value || 'all';
        state.pagination.currentPage = 1;
        applyFiltersAndRender();
      });
    }

    const staffSel = document.getElementById('v2AjFilterStaff');
    if (staffSel) {
      staffSel.addEventListener('change', () => {
        state.filters.staff = staffSel.value || 'all';
        state.pagination.currentPage = 1;
        applyFiltersAndRender();
      });
    }

    const locSel = document.getElementById('v2AjFilterLocation');
    if (locSel) {
      locSel.addEventListener('change', () => {
        state.filters.location = locSel.value || 'all';
        state.pagination.currentPage = 1;
        applyFiltersAndRender();
      });
    }

    const resetBtn = document.getElementById('v2AjResetFilters');
    if (resetBtn) resetBtn.addEventListener('click', resetFilters);

    const rosterBody = document.getElementById('v2AjTableBody');
    if (rosterBody) {
      rosterBody.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-aj-action]');
        if (!btn) return;
        const action = btn.getAttribute('data-aj-action');
        const customerId = btn.getAttribute('data-customer-id');
        const subscriptionId = btn.getAttribute('data-subscription-id');
        const vehicleId = btn.getAttribute('data-vehicle-id');
        if (!customerId && !subscriptionId) return;
        if (action === 'assign') openAssignModal(customerId, btn, subscriptionId, vehicleId);
        else if (action === 'unassign') openUnassignModal(customerId, btn, subscriptionId, vehicleId);
        else if (action === 'edit-address') openAddressModal(customerId, btn, subscriptionId, vehicleId);
      });
    }

    const staffBody = document.getElementById('v2AjStaffTableBody');
    if (staffBody) {
      staffBody.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-aj-filter-staff]');
        if (!btn) return;
        const staffKey = btn.getAttribute('data-aj-filter-staff');
        if (!staffKey) return;
        state.filters.staff = staffKey;
        const staffSelect = document.getElementById('v2AjFilterStaff');
        if (staffSelect) staffSelect.value = staffKey;
        state.pagination.currentPage = 1;
        switchView('roster');
        applyFiltersAndRender();
      });
    }

    const pageSizeSel = document.getElementById('v2AjPageSize');
    if (pageSizeSel) {
      pageSizeSel.addEventListener('change', () => {
        state.pagination.pageSize = parseInt(pageSizeSel.value, 10) || 25;
        state.pagination.currentPage = 1;
        renderRosterTable();
      });
    }

    const prevBtn = document.getElementById('v2AjPagePrev');
    const nextBtn = document.getElementById('v2AjPageNext');
    const pageNums = document.getElementById('v2AjPageNumbers');
    if (prevBtn) {
      prevBtn.addEventListener('click', () => {
        if (state.pagination.currentPage > 1) {
          state.pagination.currentPage -= 1;
          renderRosterTable();
        }
      });
    }
    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        const totalPages = Math.max(1, Math.ceil(state.filtered.length / state.pagination.pageSize));
        if (state.pagination.currentPage < totalPages) {
          state.pagination.currentPage += 1;
          renderRosterTable();
        }
      });
    }
    if (pageNums) {
      pageNums.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-aj-page]');
        if (!btn) return;
        const page = parseInt(btn.getAttribute('data-aj-page'), 10);
        if (page > 0) {
          state.pagination.currentPage = page;
          renderRosterTable();
        }
      });
    }

    const assignForm = document.getElementById('v2AjAssignForm');
    if (assignForm) assignForm.addEventListener('submit', handleAssignSubmit);

    const modalUnassignBtn = document.getElementById('v2AjModalBtnUnassign');
    if (modalUnassignBtn) {
      modalUnassignBtn.addEventListener('click', () => {
        const custId = state.modalCustomerId;
        const subId = state.modalSubscriptionId;
        const vehId = state.modalVehicleId;
        if (window.CWP_ADMIN_V2.overlay) {
          window.CWP_ADMIN_V2.overlay.close('v2ModalAjAssign');
        }
        if (custId || subId) openUnassignModal(custId, null, subId, vehId);
      });
    }

    const unassignForm = document.getElementById('v2AjUnassignForm');
    if (unassignForm) unassignForm.addEventListener('submit', handleUnassignConfirm);

    const addrForm = document.getElementById('v2AjAddressForm');
    if (addrForm) addrForm.addEventListener('submit', handleAddressSubmit);

    const assignSummary = document.getElementById('v2AjModalSummary');
    if (assignSummary) {
      assignSummary.addEventListener('click', (e) => {
        const btn = e.target.closest('[data-aj-modal-edit-addr]');
        if (!btn) return;
        if (!state.modalCustomerId && !state.modalSubscriptionId) return;
        openAddressModal(state.modalCustomerId, btn, state.modalSubscriptionId, state.modalVehicleId);
      });
    }

    window.addEventListener('cwp-v2:tab-changed', (e) => {
      if (e && e.detail && e.detail.tab === 'jobAssignment') {
        loadData({ force: !state.hasLoadedOnce });
      }
    });

    window.addEventListener('cwp-v2:live-data-updated', () => {
      if (isViewActive() && !state.isSubmitting && !state.isLoading) {
        loadData();
      }
    });
  }

  function init() {
    if (state.initialized) {
      if (isViewActive()) loadData();
      return;
    }
    state.initialized = true;
    bindEvents();
    if (isViewActive()) {
      loadData({ force: true });
    }
  }

  window.CWP_ADMIN_V2.assignJobs = {
    init,
    loadData,
    switchView,
    resetFilters,
    openAssignModal,
    openUnassignModal,
    openAddressModal,
    getState: () => state
  };
})(window);

/**
 * CWP Admin V2 — Phase 7 Workforce, Operations & Payroll Suite Controller
 * Integrates with /api/v1/workforce/* and /api/v1/payroll/* while preserving
 * existing v2-staff.js and v2-staff-attendance.js modules.
 */
(function (window) {
  'use strict';
  window.CWP_ADMIN_V2 = window.CWP_ADMIN_V2 || {};

  const state = {
    initialized: false,
    subTab: 'dashboard',
    staff: [],
    attendance: [],
    unassignedAlerts: [],
    workload: [],
    compensationRules: [],
    payrollRuns: [],
    selectedRunAudit: []
  };

  function getCsrfToken() {
    const m = document.cookie.match(/(?:^|;\s*)cwp_csrf=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : '';
  }

  async function apiCall(base, path, options = {}) {
    const headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
    if (options.method && options.method !== 'GET') {
      const csrf = getCsrfToken();
      if (csrf) headers['X-CSRF-Token'] = csrf;
    }
    const res = await fetch(`${base}${path}`, {
      credentials: 'same-origin',
      ...options,
      headers
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error((json.error && json.error.message) || 'Workforce/Payroll API error');
    }
    return json.data;
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  async function loadAll() {
    const results = await Promise.allSettled([
      apiCall('/api/v1/workforce', '/staff'),
      apiCall('/api/v1/workforce', '/attendance'),
      apiCall('/api/v1/workforce', '/unassigned-alerts'),
      apiCall('/api/v1/workforce', '/workload'),
      apiCall('/api/v1/payroll', '/compensation-rules'),
      apiCall('/api/v1/payroll', '/runs')
    ]);
    if (results[0].status === 'fulfilled') state.staff = results[0].value.staff || [];
    if (results[1].status === 'fulfilled') state.attendance = results[1].value.records || [];
    if (results[2].status === 'fulfilled') state.unassignedAlerts = results[2].value.alerts || [];
    if (results[3].status === 'fulfilled') state.workload = results[3].value.workload || [];
    if (results[4].status === 'fulfilled') state.compensationRules = results[4].value.rules || [];
    if (results[5].status === 'fulfilled') state.payrollRuns = results[5].value.runs || [];
    render();
  }

  function renderKpis() {
    const el = document.getElementById('v2WfKpis');
    if (!el) return;
    const activeCount = state.staff.filter((s) => s.status === 'active').length;
    const presentCount = state.attendance.filter((a) => a.status === 'present' || a.status === 'late').length;
    const alertCount = state.unassignedAlerts.length;
    const runCount = state.payrollRuns.length;
    el.innerHTML = [
      `<div class="cwp-v2-pay-kpi"><div class="kpi-label">Active Workforce</div><div class="kpi-val">${activeCount}</div></div>`,
      `<div class="cwp-v2-pay-kpi"><div class="kpi-label">Attendance Logged</div><div class="kpi-val">${presentCount}</div></div>`,
      `<div class="cwp-v2-pay-kpi"><div class="kpi-label">Unassigned Alerts</div><div class="kpi-val">${alertCount}</div></div>`,
      `<div class="cwp-v2-pay-kpi"><div class="kpi-label">Payroll Runs</div><div class="kpi-val">${runCount}</div></div>`
    ].join('');
  }

  function renderBody() {
    const container = document.getElementById('v2WfBody');
    if (!container) return;

    if (state.subTab === 'dashboard' || state.subTab === 'directory') {
      const rows = state.staff.map((s) => `
        <tr>
          <td>${esc(s.staffCode)}</td>
          <td>${esc(s.fullName)}</td>
          <td>${esc(s.designationCode)}</td>
          <td>${esc(s.employmentType)}</td>
          <td><span class="cwp-v2-wf-badge ${s.status === 'active' ? 'is-ok' : 'is-warn'}">${esc(s.status)}</span></td>
          <td>${esc(s.joiningDate || '—')}</td>
        </tr>`).join('');
      container.innerHTML = `<table class="cwp-v2-wf-table"><thead><tr><th>Code</th><th>Name</th><th>Designation</th><th>Type</th><th>Status</th><th>Joining</th></tr></thead><tbody>${rows || '<tr><td colspan="6">No workforce records loaded.</td></tr>'}</tbody></table>`;
      return;
    }

    if (state.subTab === 'attendance') {
      const rows = state.attendance.map((a) => `
        <tr>
          <td>${esc(a.attendanceDate)}</td>
          <td>${esc(a.staffId)}</td>
          <td><span class="cwp-v2-wf-badge">${esc(a.status)}</span></td>
          <td>${esc(a.workedHours || 0)}h</td>
          <td>${esc(a.verificationStatus || 'pending')}</td>
        </tr>`).join('');
      container.innerHTML = `<table class="cwp-v2-wf-table"><thead><tr><th>Date</th><th>Staff</th><th>Status</th><th>Hours</th><th>Verification</th></tr></thead><tbody>${rows || '<tr><td colspan="5">No attendance records.</td></tr>'}</tbody></table>`;
      return;
    }

    if (state.subTab === 'operations') {
      const rows = state.unassignedAlerts.map((u) => `
        <tr>
          <td>${esc(u.id)}</td>
          <td>${esc(u.scheduledDate)}</td>
          <td>${esc(u.serviceType)}</td>
          <td><span class="cwp-v2-wf-badge is-warn">Unassigned</span></td>
        </tr>`).join('');
      container.innerHTML = `<table class="cwp-v2-wf-table"><thead><tr><th>Work ID</th><th>Date</th><th>Service</th><th>Alert</th></tr></thead><tbody>${rows || '<tr><td colspan="4">No unassigned job alerts.</td></tr>'}</tbody></table>`;
      return;
    }

    if (state.subTab === 'compensation') {
      const rows = state.compensationRules.map((r) => `
        <tr>
          <td>${esc(r.ruleName)}</td>
          <td>${esc(r.modelType)}</td>
          <td>v${esc(r.versionNumber)}</td>
          <td>₹${esc(r.baseAmount)} / ₹${esc(r.perUnitRate)}</td>
          <td>${esc(r.effectiveFrom)}</td>
        </tr>`).join('');
      container.innerHTML = `<table class="cwp-v2-wf-table"><thead><tr><th>Rule</th><th>Model</th><th>Version</th><th>Base / Unit</th><th>Effective From</th></tr></thead><tbody>${rows || '<tr><td colspan="5">No compensation rules configured.</td></tr>'}</tbody></table>`;
      return;
    }

    if (state.subTab === 'payroll' || state.subTab === 'audit') {
      const rows = state.payrollRuns.map((r) => `
        <tr>
          <td>${esc(r.periodCode)}</td>
          <td>${esc(r.startDate)} → ${esc(r.endDate)}</td>
          <td><span class="cwp-v2-wf-badge">${esc(r.status)}</span></td>
          <td>₹${esc(r.totalNetPayable)}</td>
          <td>₹${esc(r.totalSettled)}</td>
          <td>₹${esc(r.outstanding)}</td>
        </tr>`).join('');
      container.innerHTML = `<table class="cwp-v2-wf-table"><thead><tr><th>Period</th><th>Dates</th><th>Status</th><th>Net Payable</th><th>Settled</th><th>Outstanding</th></tr></thead><tbody>${rows || '<tr><td colspan="6">No payroll runs.</td></tr>'}</tbody></table>`;
    }
  }

  function render() {
    renderKpis();
    document.querySelectorAll('#v2View_workforcePayroll button[data-wf-subtab]').forEach((btn) => {
      btn.classList.toggle('is-active', btn.getAttribute('data-wf-subtab') === state.subTab);
    });
    renderBody();
  }

  function bindEvents() {
    const view = document.getElementById('v2View_workforcePayroll');
    if (!view) return;
    view.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-wf-subtab]');
      if (btn) {
        state.subTab = btn.getAttribute('data-wf-subtab');
        render();
      }
    });
  }

  function init() {
    if (state.initialized) return;
    state.initialized = true;
    bindEvents();
    loadAll().catch(() => {});
  }

  window.addEventListener('cwp-v2:tab-changed', (e) => {
    if (e && e.detail && e.detail.tab === 'workforcePayroll') {
      init();
      loadAll().catch(() => {});
    }
  });

  window.CWP_ADMIN_V2.workforcePayroll = {
    init,
    loadAll,
    getState: () => state
  };
})(window);

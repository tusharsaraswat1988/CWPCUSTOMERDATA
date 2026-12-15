/**
 * CWP Admin V2 — Phase 5 Contracts Management Controller
 * Integrates with /api/v1/contracts/* for DCC & Solar AMC lifecycle,
 * suspension/resume, renewal/amendment, staff assignment history,
 * inspection/service history, entitlement reconciliation, and customer summary.
 */
(function (window) {
  'use strict';
  window.CWP_ADMIN_V2 = window.CWP_ADMIN_V2 || {};

  const state = {
    initialized: false,
    contracts: [],
    selectedContract: null,
    selectedReconciliation: null,
    filterStatus: '',
    filterType: '',
    search: ''
  };

  function getCsrfToken() {
    const m = document.cookie.match(/(?:^|;\s*)cwp_csrf=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : '';
  }

  async function apiV1(path, options = {}) {
    const headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
    if (options.method && options.method !== 'GET') {
      const csrf = getCsrfToken();
      if (csrf) headers['X-CSRF-Token'] = csrf;
    }
    const res = await fetch(`/api/v1/contracts${path}`, {
      credentials: 'same-origin',
      ...options,
      headers
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error((json.error && json.error.message) || 'Contract API request failed');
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

  function toast(msg, type) {
    if (window.CWP_ADMIN_V2.toast && typeof window.CWP_ADMIN_V2.toast.show === 'function') {
      window.CWP_ADMIN_V2.toast.show(msg, type || 'info');
    }
  }

  async function loadContracts() {
    const params = new URLSearchParams();
    if (state.filterStatus) params.set('status', state.filterStatus);
    if (state.filterType) params.set('contractType', state.filterType);
    const qs = params.toString() ? `?${params.toString()}` : '';
    const data = await apiV1(qs, { method: 'GET' });
    state.contracts = Array.isArray(data.contracts) ? data.contracts : [];
    renderList();
  }

  function renderList() {
    const tbody = document.getElementById('v2ContractsTableBody');
    if (!tbody) return;
    const q = state.search.trim().toLowerCase();
    const rows = state.contracts.filter((c) => {
      if (!q) return true;
      return (
        String(c.contractNumber || '').toLowerCase().includes(q) ||
        String(c.customerId || '').toLowerCase().includes(q) ||
        String(c.contractType || '').toLowerCase().includes(q) ||
        String(c.status || '').toLowerCase().includes(q)
      );
    });

    if (rows.length === 0) {
      tbody.innerHTML = '<tr><td colspan="7" class="cwp-v2-contracts-empty">No contracts match the current filters.</td></tr>';
      return;
    }

    tbody.innerHTML = rows.map((c) => `
      <tr data-contract-id="${esc(c.id)}">
        <td><strong>${esc(c.contractNumber)}</strong></td>
        <td>${esc(c.contractType)}</td>
        <td><span class="cwp-v2-badge cwp-v2-contract-status-${esc(c.status)}">${esc(c.status)}</span></td>
        <td>${esc(c.customerId)}</td>
        <td>${esc(c.startDate)} → ${esc(c.endDate)}</td>
        <td>${esc(c.serviceFrequency)}</td>
        <td>
          <button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-sm" data-action="inspect" data-id="${esc(c.id)}">Details</button>
        </td>
      </tr>
    `).join('');
  }

  async function openContractDetail(contractId) {
    const data = await apiV1(`/${encodeURIComponent(contractId)}`, { method: 'GET' });
    state.selectedContract = data.contract;
    state.selectedReconciliation = data.reconciliation;
    renderDetail();
  }

  function renderDetail() {
    const panel = document.getElementById('v2ContractsDetailPanel');
    if (!panel || !state.selectedContract) return;
    const c = state.selectedContract;
    const rec = state.selectedReconciliation;
    const staffHist = (c.staffAssignmentHistory || []).map((s) =>
      `<li>${esc(s.effectiveFrom)} · <strong>${esc(s.assignmentType)}</strong> → ${esc(s.staffId)} (${esc(s.reason || '')})</li>`
    ).join('') || '<li>No staff assignments recorded.</li>';
    const timeline = (c.auditHistory || []).map((a) =>
      `<li>${esc(a.createdAt)} · <strong>${esc(a.eventType)}</strong> (${esc(a.fromStatus || '—')} → ${esc(a.toStatus || '—')}) by ${esc(a.actor)}</li>`
    ).join('') || '<li>No timeline events.</li>';
    const inspections = (c.inspectionHistory || []).map((i) =>
      `<li>${esc(i.inspectedAt)} · Panels: ${esc(i.panelCountChecked)} · kW: ${esc(i.preCleanOutputKw)} → ${esc(i.postCleanOutputKw)}</li>`
    ).join('') || '<li>No inspection records.</li>';

    panel.hidden = false;
    panel.innerHTML = `
      <div class="cwp-v2-contracts-detail-head">
        <div>
          <h3>${esc(c.contractNumber)} (${esc(c.contractType)})</h3>
          <p>Status: <strong>${esc(c.status)}</strong> · Validity: ${esc(c.startDate)} to ${esc(c.endDate)}</p>
        </div>
        <div class="cwp-v2-contracts-actions">
          <button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-sm" data-detail-action="suspend">Suspend</button>
          <button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-sm" data-detail-action="resume">Resume</button>
          <button type="button" class="cwp-v2-btn cwp-v2-btn-primary cwp-v2-btn-sm" data-detail-action="renew">Renew</button>
        </div>
      </div>
      <div class="cwp-v2-contracts-detail-grid">
        <div><h4>Reconciliation</h4><p>${rec && rec.consistent ? 'Consistent (0 anomalies)' : 'Anomalies detected'}</p></div>
        <div><h4>Staff Assignment History</h4><ul>${staffHist}</ul></div>
        <div><h4>Inspection / Service History</h4><ul>${inspections}</ul></div>
        <div><h4>Contract Timeline</h4><ul>${timeline}</ul></div>
      </div>
    `;
  }

  async function handleDetailAction(action) {
    if (!state.selectedContract) return;
    const id = encodeURIComponent(state.selectedContract.id);
    if (action === 'suspend') {
      await apiV1(`/${id}/suspend`, { method: 'POST', body: JSON.stringify({ reason: 'Admin V2 suspension' }) });
      toast('Contract suspended', 'success');
    } else if (action === 'resume') {
      await apiV1(`/${id}/resume`, { method: 'POST', body: JSON.stringify({ reason: 'Admin V2 resume' }) });
      toast('Contract resumed', 'success');
    } else if (action === 'renew') {
      await apiV1(`/${id}/renew`, { method: 'POST', body: JSON.stringify({ idempotencyKey: `ui-renew-${Date.now()}` }) });
      toast('Contract renewed', 'success');
    }
    await loadContracts();
    await openContractDetail(state.selectedContract.id);
  }

  function bindEvents() {
    const statusSel = document.getElementById('v2ContractsStatusFilter');
    const typeSel = document.getElementById('v2ContractsTypeFilter');
    const searchInp = document.getElementById('v2ContractsSearchInput');
    const refreshBtn = document.getElementById('v2ContractsRefreshBtn');
    const tbody = document.getElementById('v2ContractsTableBody');
    const detailPanel = document.getElementById('v2ContractsDetailPanel');

    if (statusSel) statusSel.addEventListener('change', () => { state.filterStatus = statusSel.value; loadContracts().catch((e) => toast(e.message, 'error')); });
    if (typeSel) typeSel.addEventListener('change', () => { state.filterType = typeSel.value; loadContracts().catch((e) => toast(e.message, 'error')); });
    if (searchInp) searchInp.addEventListener('input', () => { state.search = searchInp.value; renderList(); });
    if (refreshBtn) refreshBtn.addEventListener('click', () => loadContracts().catch((e) => toast(e.message, 'error')));
    if (tbody) {
      tbody.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-action="inspect"]');
        if (btn) openContractDetail(btn.getAttribute('data-id')).catch((err) => toast(err.message, 'error'));
      });
    }
    if (detailPanel) {
      detailPanel.addEventListener('click', (e) => {
        const btn = e.target.closest('button[data-detail-action]');
        if (btn) handleDetailAction(btn.getAttribute('data-detail-action')).catch((err) => toast(err.message, 'error'));
      });
    }
  }

  function init() {
    if (state.initialized) return;
    state.initialized = true;
    bindEvents();
    loadContracts().catch(() => {});
  }

  window.addEventListener('cwp-v2:tab-changed', (e) => {
    if (e && e.detail && e.detail.tab === 'contracts') {
      init();
      loadContracts().catch(() => {});
    }
  });

  window.CWP_ADMIN_V2.contracts = {
    init,
    loadContracts,
    openContractDetail,
    fetchCustomerContracts: () => apiV1('/my', { method: 'GET' }),
    getState: () => state
  };
})(window);

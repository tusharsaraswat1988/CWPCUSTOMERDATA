/**
 * CWP Admin V2 — Phase 6 Finance Suite Controller (GST Invoices, Receivables, Refunds & Reconciliation)
 * Integrates with /api/v1/finance/* while preserving Phase 1A v2-payments.js.
 */
(function (window) {
  'use strict';
  window.CWP_ADMIN_V2 = window.CWP_ADMIN_V2 || {};

  const state = {
    initialized: false,
    subTab: 'invoices',
    invoices: [],
    receivables: null,
    ledger: [],
    reconciliation: null,
    filterBu: '',
    filterStatus: ''
  };

  function getCsrfToken() {
    const m = document.cookie.match(/(?:^|;\s*)cwp_csrf=([^;]+)/);
    return m ? decodeURIComponent(m[1]) : '';
  }

  async function apiFin(path, options = {}) {
    const headers = Object.assign({ 'Content-Type': 'application/json' }, options.headers || {});
    if (options.method && options.method !== 'GET') {
      const csrf = getCsrfToken();
      if (csrf) headers['X-CSRF-Token'] = csrf;
    }
    const res = await fetch(`/api/v1/finance${path}`, {
      credentials: 'same-origin',
      ...options,
      headers
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error((json.error && json.error.message) || 'Finance API error');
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

  function fmtInr(v) {
    return '₹' + Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }

  async function loadAll() {
    const qs = state.filterBu ? `?businessUnitId=${encodeURIComponent(state.filterBu)}` : '';
    const [invRes, recRes, ledRes, reconRes] = await Promise.all([
      apiFin(`/invoices${qs}`),
      apiFin(`/receivables${qs}`),
      apiFin(`/ledger${qs}`),
      apiFin(`/reconcile${qs}`)
    ]);
    state.invoices = invRes.invoices || [];
    state.receivables = recRes;
    state.ledger = ledRes.entries || [];
    state.reconciliation = reconRes;
    render();
  }

  function render() {
    const kpiBox = document.getElementById('v2FinKpis');
    const bodyBox = document.getElementById('v2FinContent');
    if (!kpiBox || !bodyBox) return;

    const rec = state.receivables || { totalOutstanding: 0, advanceBalance: 0, ageing: {} };
    const recon = state.reconciliation || { consistent: true, exceptions: [], legacyUnverifiedBookings: [] };

    kpiBox.innerHTML = `
      <div class="cwp-v2-pay-kpi"><div class="cwp-v2-pay-kpi-label">Outstanding Receivables</div><div class="cwp-v2-pay-kpi-val">${esc(fmtInr(rec.totalOutstanding))}</div></div>
      <div class="cwp-v2-pay-kpi"><div class="cwp-v2-pay-kpi-label">Unallocated Advances</div><div class="cwp-v2-pay-kpi-val">${esc(fmtInr(rec.advanceBalance))}</div></div>
      <div class="cwp-v2-pay-kpi"><div class="cwp-v2-pay-kpi-label">Issued Invoices</div><div class="cwp-v2-pay-kpi-val">${esc(state.invoices.length)}</div></div>
      <div class="cwp-v2-pay-kpi"><div class="cwp-v2-pay-kpi-label">Reconciliation Exceptions</div><div class="cwp-v2-pay-kpi-val">${esc(recon.exceptions.length)}</div></div>
    `;

    if (state.subTab === 'invoices') {
      const rows = state.invoices.map((inv) => `
        <tr>
          <td><strong>${esc(inv.invoiceNumber)}</strong></td>
          <td>${esc(inv.docType)}</td>
          <td>${esc(inv.customerId)}</td>
          <td>${esc(inv.issueDate)}</td>
          <td>${esc(fmtInr(inv.totalAmount))}</td>
          <td>${esc(fmtInr(inv.outstandingBalance))}</td>
          <td><button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-sm" data-print-inv="${esc(inv.id)}">Print PDF</button></td>
        </tr>
      `).join('') || '<tr><td colspan="7" class="cwp-v2-contracts-empty">No invoices issued yet.</td></tr>';
      bodyBox.innerHTML = `<table class="cwp-v2-table"><thead><tr><th>Invoice #</th><th>Type</th><th>Customer</th><th>Date</th><th>Total</th><th>Outstanding</th><th>PDF</th></tr></thead><tbody>${rows}</tbody></table>`;
    } else if (state.subTab === 'ageing') {
      const a = rec.ageing || {};
      bodyBox.innerHTML = `
        <div class="cwp-v2-fin-ageing-grid">
          <div><span>Current:</span> <strong>${esc(fmtInr(a.current))}</strong></div>
          <div><span>1–30 Days:</span> <strong>${esc(fmtInr(a.days_1_30))}</strong></div>
          <div><span>31–60 Days:</span> <strong>${esc(fmtInr(a.days_31_60))}</strong></div>
          <div><span>61–90 Days:</span> <strong>${esc(fmtInr(a.days_61_90))}</strong></div>
          <div><span>90+ Days:</span> <strong>${esc(fmtInr(a.days_90_plus))}</strong></div>
        </div>
      `;
    } else if (state.subTab === 'ledger') {
      const rows = state.ledger.map((e) => `
        <tr>
          <td>${esc(e.transactionRef)}</td>
          <td>${esc(e.entryType)}</td>
          <td>${esc(e.direction)}</td>
          <td>${esc(fmtInr(e.amount))}</td>
          <td>${esc(e.effectiveDate)}</td>
          <td>${esc(e.actor)}</td>
        </tr>
      `).join('') || '<tr><td colspan="6" class="cwp-v2-contracts-empty">No ledger entries.</td></tr>';
      bodyBox.innerHTML = `<table class="cwp-v2-table"><thead><tr><th>Txn Ref</th><th>Type</th><th>Dir</th><th>Amount</th><th>Effective Date</th><th>Actor</th></tr></thead><tbody>${rows}</tbody></table>`;
    } else {
      bodyBox.innerHTML = `<p>Reconciliation Status: <strong>${recon.consistent ? 'Consistent' : 'Exceptions Detected'}</strong> · Legacy Unverified Pending: ${esc(recon.legacyUnverifiedBookings.length)}</p>`;
    }
  }

  function printInvoicePdf(invoiceId) {
    const inv = state.invoices.find((i) => i.id === invoiceId);
    if (!inv) return;
    const snap = inv.immutableSnapshot || {};
    const w = window.open('', '_blank', 'width=800,height=600');
    if (!w) return;
    w.document.write(`<html><head><title>${esc(inv.invoiceNumber)}</title></head><body><h2>${esc(inv.invoiceNumber)} (${esc(inv.docType)})</h2><p>Date: ${esc(inv.issueDate)} | Total: ${esc(fmtInr(inv.totalAmount))}</p><p>Taxable: ${esc(fmtInr(snap.taxableValue))} | CGST: ${esc(fmtInr(snap.cgstAmount))} | SGST: ${esc(fmtInr(snap.sgstAmount))} | IGST: ${esc(fmtInr(snap.igstAmount))}</p><script>window.print();</script></body></html>`);
    w.document.close();
  }

  function bindEvents() {
    const view = document.getElementById('v2View_financeSuite');
    if (!view) return;
    view.addEventListener('click', (e) => {
      const tabBtn = e.target.closest('button[data-fin-subtab]');
      if (tabBtn) {
        state.subTab = tabBtn.getAttribute('data-fin-subtab');
        render();
        return;
      }
      const printBtn = e.target.closest('button[data-print-inv]');
      if (printBtn) {
        printInvoicePdf(printBtn.getAttribute('data-print-inv'));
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
    if (e && e.detail && e.detail.tab === 'financeSuite') {
      init();
      loadAll().catch(() => {});
    }
  });

  window.CWP_ADMIN_V2.financeSuite = {
    init,
    loadAll,
    fetchCustomerFinance: () => apiFin('/my', { method: 'GET' }),
    getState: () => state
  };
})(window);

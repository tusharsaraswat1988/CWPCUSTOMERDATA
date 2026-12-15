/**
 * CWP Admin V2 — Phase 1A Payments, Accounts & Customer Credit Controller
 */
(function (window) {
  'use strict';
  window.CWP_ADMIN_V2 = window.CWP_ADMIN_V2 || {};

  const state = {
    initialized: false,
    businessUnits: [],
    receivingAccounts: [],
    customers: [],
    payments: [],
    kpis: {},
    selectedBusinessUnit: 'all',
    selectedStatus: 'all',
    onlyUnallocated: false,
    search: '',
    activeDetailPayment: null
  };

  function apiReq(action, payload) {
    return window.CWP_ADMIN_V2.api.request(action, payload || {});
  }

  function toast(msg, type) {
    if (window.CWP_ADMIN_V2.toast && typeof window.CWP_ADMIN_V2.toast.show === 'function') {
      window.CWP_ADMIN_V2.toast.show(msg, type || 'info');
    }
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function fmtInr(v) {
    return '₹' + Number(v || 0).toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  }

  function todayIst() {
    return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
  }

  function openModal(id) {
    if (window.CWP_ADMIN_V2.overlay && typeof window.CWP_ADMIN_V2.overlay.open === 'function') {
      window.CWP_ADMIN_V2.overlay.open(id);
    } else {
      const el = document.getElementById(id);
      if (el) { el.style.display = 'flex'; el.setAttribute('aria-hidden', 'false'); }
    }
  }

  function closeModal(id) {
    if (window.CWP_ADMIN_V2.overlay && typeof window.CWP_ADMIN_V2.overlay.close === 'function') {
      window.CWP_ADMIN_V2.overlay.close(id);
    } else {
      const el = document.getElementById(id);
      if (el) { el.style.display = 'none'; el.setAttribute('aria-hidden', 'true'); }
    }
  }

  async function loadAll() {
    const buParam = state.selectedBusinessUnit !== 'all' ? state.selectedBusinessUnit : null;
    const [bootRes, payRes] = await Promise.all([
      apiReq('getFinanceBootstrap', { businessUnitId: buParam }),
      apiReq('getPayments', {
        businessUnitId: buParam,
        verificationStatus: state.selectedStatus !== 'all' ? state.selectedStatus : null,
        onlyUnallocated: state.onlyUnallocated,
        search: state.search
      })
    ]);
    state.businessUnits = bootRes.businessUnits || [];
    state.receivingAccounts = bootRes.receivingAccounts || [];
    state.kpis = bootRes.kpis || {};
    state.payments = payRes.payments || [];
    renderKpis();
    renderFilters();
    renderTable();
  }

  function renderKpis() {
    const k = state.kpis || {};
    const set = (id, val) => { const el = document.getElementById(id); if (el) el.textContent = val; };
    set('v2PayKpiConfirmed', fmtInr(k.confirmed_collections));
    set('v2PayKpiConfirmedSub', `${k.confirmed_count || 0} confirmed receipt(s)`);
    set('v2PayKpiPending', fmtInr(k.pending_verification_amount));
    set('v2PayKpiPendingSub', `${k.pending_verification_count || 0} awaiting verification`);
    set('v2PayKpiCredit', fmtInr(k.unallocated_credit_amount));
    set('v2PayKpiCreditSub', `${k.unallocated_credit_count || 0} payment(s) with credit`);
    set('v2PayKpiLegacy', fmtInr(k.legacy_unverified_amount));
    set('v2PayKpiLegacySub', `${k.legacy_unverified_count || 0} legacy (excluded)`);
  }

  function renderFilters() {
    const buSel = document.getElementById('v2PayFilterBu');
    if (buSel) {
      const cur = state.selectedBusinessUnit;
      buSel.innerHTML = '<option value="all">All Business Units</option>' +
        state.businessUnits.map(b => `<option value="${esc(b.id)}">${esc(b.code)} — ${esc(b.name)}</option>`).join('');
      buSel.value = cur;
    }
  }

  function statusBadge(st) {
    if (st === 'confirmed') return '<span class="cwp-v2-pay-badge is-confirmed">Confirmed</span>';
    if (st === 'pending_verification') return '<span class="cwp-v2-pay-badge is-pending">Pending Verification</span>';
    if (st === 'rejected') return '<span class="cwp-v2-pay-badge is-rejected">Rejected</span>';
    if (st === 'reversed') return '<span class="cwp-v2-pay-badge is-reversed">Reversed</span>';
    return esc(st);
  }

  function renderTable() {
    const tbody = document.getElementById('v2PayTableBody');
    if (!tbody) return;
    if (!state.payments.length) {
      tbody.innerHTML = '<tr><td colspan="9" style="text-align:center; padding:28px; color:#64748b;">No payment records found for the selected filters.</td></tr>';
      return;
    }
    tbody.innerHTML = state.payments.map(p => {
      const creditHtml = Number(p.unallocated_credit_amount || 0) > 0
        ? `<span class="cwp-v2-pay-badge is-credit">${fmtInr(p.unallocated_credit_amount)} credit</span>`
        : '<span style="color:#64748b;">Fully allocated</span>';
      return `
        <tr>
          <td><strong>${esc(p.receipt_number)}</strong><div style="font-size:11px; color:#64748b;">${esc(p.business_unit_code)}</div></td>
          <td>${esc(p.customer_name)}<div style="font-size:11px; color:#64748b;">${esc(p.customer_phone || '')}</div></td>
          <td><strong>${fmtInr(p.amount)}</strong></td>
          <td><span style="text-transform:uppercase; font-weight:600;">${esc(p.payment_mode)}</span>${p.reference_no ? `<div style="font-size:11px; color:#64748b;">Ref: ${esc(p.reference_no)}</div>` : ''}</td>
          <td>${esc(p.effective_receiving_account_name)}</td>
          <td>${esc(String(p.effective_payment_date || '').slice(0, 10))}</td>
          <td>${statusBadge(p.verification_status)}</td>
          <td>${creditHtml}</td>
          <td>
            <button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-xs" data-pay-detail="${esc(p.id)}">Manage</button>
          </td>
        </tr>
      `;
    }).join('');
  }

  async function ensureCustomersLoaded() {
    if (state.customers.length > 0) return;
    const res = await apiReq('getAllCustomers', {});
    state.customers = (res && res.customers) || [];
  }

  async function openRecordPaymentModal(prefill = {}) {
    await ensureCustomersLoaded();
    if (!state.businessUnits.length) await loadAll();

    const custSel = document.getElementById('v2PayRecCustomer');
    const buSel = document.getElementById('v2PayRecBusinessUnit');
    const acctSel = document.getElementById('v2PayRecAccount');
    const bkSel = document.getElementById('v2PayRecBooking');
    const dateEl = document.getElementById('v2PayRecDate');
    const amtEl = document.getElementById('v2PayRecAmount');
    const refEl = document.getElementById('v2PayRecRef');
    const notesEl = document.getElementById('v2PayRecNotes');

    if (custSel) {
      custSel.innerHTML = '<option value="">Select customer…</option>' +
        state.customers.filter(c => !c.is_lead).map(c => `<option value="${esc(c.id)}">${esc(c.name)} (${esc(c.phone || c.customer_code || '')})</option>`).join('');
      if (prefill.customerId) custSel.value = prefill.customerId;
    }
    if (buSel) {
      buSel.innerHTML = state.businessUnits.filter(b => b.is_active).map(b => `<option value="${esc(b.id)}">${esc(b.code)} — ${esc(b.name)}</option>`).join('');
    }
    populateAccountsForSelectedBu();
    if (dateEl) dateEl.value = todayIst();
    if (amtEl) amtEl.value = prefill.amount || '';
    if (refEl) refEl.value = '';
    if (notesEl) notesEl.value = '';
    if (bkSel) bkSel.innerHTML = '<option value="">Leave Unallocated (Customer Credit)</option>';
    if (custSel && custSel.value) {
      await loadBookingsForCustomerSelect(custSel.value, prefill.bookingId || null);
    }
    openModal('v2ModalRecordPayment');
  }

  function populateAccountsForSelectedBu() {
    const buId = document.getElementById('v2PayRecBusinessUnit')?.value;
    const acctSel = document.getElementById('v2PayRecAccount');
    if (!acctSel) return;
    const filtered = state.receivingAccounts.filter(a => a.is_active && (!buId || a.business_unit_id === buId));
    acctSel.innerHTML = filtered.map(a => `<option value="${esc(a.id)}">${esc(a.name)} (${esc(a.account_type.toUpperCase())})</option>`).join('');
  }

  async function loadBookingsForCustomerSelect(customerId, selectedBookingId = null) {
    const bkSel = document.getElementById('v2PayRecBooking');
    if (!bkSel) return;
    bkSel.innerHTML = '<option value="">Leave Unallocated (Customer Credit)</option>';
    if (!customerId) return;
    try {
      const res = await apiReq('getBookings', { customerId });
      const list = (res && res.bookings) || [];
      list.filter(b => b.status !== 'cancelled').forEach(b => {
        const opt = document.createElement('option');
        opt.value = b.id;
        opt.textContent = `${b.package_name || b.service_name || 'Booking'} — Total ${fmtInr(b.total_amount)} (Due ${fmtInr(b.due_amount ?? b.total_amount)})`;
        bkSel.appendChild(opt);
      });
      if (selectedBookingId) bkSel.value = selectedBookingId;
    } catch (_) {}
  }

  async function handleRecordSubmit(e) {
    e.preventDefault();
    const customerId = document.getElementById('v2PayRecCustomer')?.value;
    const businessUnitId = document.getElementById('v2PayRecBusinessUnit')?.value;
    const receivingAccountId = document.getElementById('v2PayRecAccount')?.value;
    const paymentMode = document.getElementById('v2PayRecMode')?.value;
    const paymentDate = document.getElementById('v2PayRecDate')?.value;
    const amount = Number(document.getElementById('v2PayRecAmount')?.value || 0);
    const referenceNo = document.getElementById('v2PayRecRef')?.value || '';
    const notes = document.getElementById('v2PayRecNotes')?.value || '';
    const bookingId = document.getElementById('v2PayRecBooking')?.value || '';

    const allocations = [];
    if (bookingId) {
      const allocInput = Number(document.getElementById('v2PayRecAllocAmount')?.value || amount);
      if (allocInput > 0) allocations.push({ bookingId, amount: Math.min(amount, allocInput) });
    }

    try {
      await apiReq('recordPayment', {
        customerId,
        businessUnitId,
        receivingAccountId,
        paymentMode,
        paymentDate,
        amount,
        referenceNo,
        notes,
        bookingId: bookingId || null,
        allocations
      });
      toast('Payment recorded in immutable subledger.', 'success');
      closeModal('v2ModalRecordPayment');
      await loadAll();
    } catch (err) {
      toast(err.message || 'Failed to record payment', 'error');
    }
  }

  async function openPaymentDetailModal(paymentId) {
    const res = await apiReq('getPaymentDetails', { paymentId });
    state.activeDetailPayment = res;
    const p = res.payment;
    const body = document.getElementById('v2PayDetailBody');
    if (!body) return;

    const allocRows = (res.allocations || []).map(a => `
      <div style="display:flex; justify-content:space-between; align-items:center; padding:8px; border:1px solid #e2e8f0; border-radius:8px; margin-bottom:6px;">
        <div>
          <strong>${fmtInr(a.allocated_amount)}</strong> &rarr; Booking (${esc(a.booking_id.slice(0, 8))})
          <div style="font-size:11px; color:#64748b;">Status: ${esc(a.status)} &bull; By ${esc(a.allocated_by)}</div>
        </div>
        ${a.status === 'active' ? `<button type="button" class="cwp-v2-btn cwp-v2-btn-danger cwp-v2-btn-xs" data-rev-alloc="${esc(a.id)}">Reverse Alloc</button>` : ''}
      </div>
    `).join('') || '<div style="color:#64748b; font-size:12.5px;">No allocations yet (100% unallocated customer credit).</div>';

    const openBookings = (res.customerBookings || []).filter(b => b.status !== 'cancelled' && Number(b.due_amount || 0) > 0);
    const allocFormHtml = (p.verification_status === 'confirmed' && Number(p.unallocated_credit_amount) > 0 && openBookings.length > 0)
      ? `<div style="margin-top:10px; padding:10px; background:#eff6ff; border-radius:8px;">
           <div style="font-weight:600; font-size:12.5px; margin-bottom:6px;">Allocate Unallocated Credit (${fmtInr(p.unallocated_credit_amount)})</div>
           <div style="display:flex; gap:8px; flex-wrap:wrap;">
             <select id="v2PayAllocBookingSel" class="cwp-v2-select" style="flex:2;">
               ${openBookings.map(b => `<option value="${esc(b.id)}">${esc(b.package_name || b.service_name || 'Booking')} (Due ${fmtInr(b.due_amount)})</option>`).join('')}
             </select>
             <input type="number" id="v2PayAllocAmtInput" class="cwp-v2-input" style="flex:1;" step="0.01" min="0.01" max="${esc(p.unallocated_credit_amount)}" value="${esc(p.unallocated_credit_amount)}">
             <button type="button" id="v2PayAllocSubmitBtn" class="cwp-v2-btn cwp-v2-btn-primary cwp-v2-btn-sm">Allocate</button>
           </div>
         </div>`
      : '';

    const verifyHtml = p.verification_status === 'pending_verification'
      ? `<div style="margin-top:10px; padding:10px; background:#fefce8; border:1px solid #fde047; border-radius:8px;">
           <div style="font-weight:700; font-size:12.5px; margin-bottom:6px;">Pending Verification (Staff Reported)</div>
           <div style="display:flex; gap:8px;">
             <button type="button" id="v2PayVerifyConfirmBtn" class="cwp-v2-btn cwp-v2-btn-primary cwp-v2-btn-sm">Confirm Payment</button>
             <button type="button" id="v2PayVerifyRejectBtn" class="cwp-v2-btn cwp-v2-btn-danger cwp-v2-btn-sm">Reject</button>
           </div>
         </div>`
      : '';

    const correctHtml = p.verification_status === 'confirmed'
      ? `<div style="margin-top:10px; padding:10px; background:#f8fafc; border:1px solid #cbd5e1; border-radius:8px;">
           <div style="font-weight:700; font-size:12.5px; margin-bottom:6px;">Immutable Correction / Reversal</div>
           <div style="display:flex; gap:8px; flex-wrap:wrap;">
             <select id="v2PayCorrType" class="cwp-v2-select" style="flex:1;">
               <option value="account_reclassification">Reclassify Receiving Account</option>
               <option value="date_correction">Correct Effective Date</option>
               <option value="false_confirmation_reversal">Reverse False Confirmation</option>
               <option value="bank_upi_bounce">Reverse Bank / UPI Bounce</option>
             </select>
             <select id="v2PayCorrDestAccount" class="cwp-v2-select" style="flex:1; display:none;">
               <option value="">Select destination account...</option>
               ${state.receivingAccounts
                 .filter(a => a.business_unit_id === p.business_unit_id && a.id !== p.effective_receiving_account_id && a.is_active !== false)
                 .map(a => `<option value="${esc(a.id)}">${esc(a.account_name)} (${esc(a.account_type)})</option>`)
                 .join('')}
             </select>
             <input type="text" id="v2PayCorrReason" class="cwp-v2-input" style="flex:2;" placeholder="Mandatory audit reason">
             <button type="button" id="v2PayCorrSubmitBtn" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-sm">Apply Event</button>
           </div>
         </div>`
      : '';

    body.innerHTML = `
      <div style="display:grid; grid-template-columns:1fr 1fr; gap:10px; margin-bottom:12px; font-size:13px;">
        <div><strong>Receipt:</strong> ${esc(p.receipt_number)}</div>
        <div><strong>Status:</strong> ${statusBadge(p.verification_status)}</div>
        <div><strong>Amount:</strong> ${fmtInr(p.amount)} (${esc(p.payment_mode.toUpperCase())})</div>
        <div><strong>Unallocated Credit:</strong> ${fmtInr(p.unallocated_credit_amount)}</div>
        <div><strong>Effective Account:</strong> ${esc(p.effective_receiving_account_name)}</div>
        <div><strong>Effective Date:</strong> ${esc(String(p.effective_payment_date || '').slice(0, 10))}</div>
      </div>
      <h4 style="margin:8px 0; font-size:13px;">Allocations</h4>
      ${allocRows}
      ${allocFormHtml}
      ${verifyHtml}
      ${correctHtml}
    `;
    openModal('v2ModalPaymentDetails');
  }

  function bindEvents() {
    if (state.initialized) return;
    state.initialized = true;

    document.getElementById('v2PayBtnRecord')?.addEventListener('click', () => openRecordPaymentModal());
    document.getElementById('v2PayBtnRefresh')?.addEventListener('click', () => loadAll());
    document.getElementById('v2PayFilterBu')?.addEventListener('change', (e) => { state.selectedBusinessUnit = e.target.value; loadAll(); });
    document.getElementById('v2PayFilterStatus')?.addEventListener('change', (e) => { state.selectedStatus = e.target.value; loadAll(); });
    document.getElementById('v2PayFilterUnalloc')?.addEventListener('change', (e) => { state.onlyUnallocated = e.target.checked; loadAll(); });
    document.getElementById('v2PaySearchInput')?.addEventListener('input', (e) => { state.search = e.target.value; loadAll(); });
    document.getElementById('v2PayRecBusinessUnit')?.addEventListener('change', populateAccountsForSelectedBu);
    document.getElementById('v2PayRecCustomer')?.addEventListener('change', (e) => loadBookingsForCustomerSelect(e.target.value));
    document.getElementById('v2PayRecordForm')?.addEventListener('submit', handleRecordSubmit);

    document.getElementById('v2PayTableBody')?.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-pay-detail]');
      if (btn) openPaymentDetailModal(btn.getAttribute('data-pay-detail'));
    });

    document.getElementById('v2PayDetailBody')?.addEventListener('change', (e) => {
      if (e.target.id === 'v2PayCorrType') {
        const destSel = document.getElementById('v2PayCorrDestAccount');
        if (destSel) destSel.style.display = e.target.value === 'account_reclassification' ? 'inline-block' : 'none';
      }
    });

    document.getElementById('v2PayDetailBody')?.addEventListener('click', async (e) => {
      const p = state.activeDetailPayment && state.activeDetailPayment.payment;
      if (!p) return;

      try {
        const revBtn = e.target.closest('[data-rev-alloc]');
        if (revBtn) {
          const reason = window.prompt('Reason for reversing this allocation:') || 'Admin reversal';
          await apiReq('reversePaymentAllocation', { allocationId: revBtn.getAttribute('data-rev-alloc'), reason });
          toast('Allocation reversed to unallocated credit.', 'success');
          await openPaymentDetailModal(p.id);
          await loadAll();
          return;
        }

        if (e.target.id === 'v2PayAllocSubmitBtn') {
          const bId = document.getElementById('v2PayAllocBookingSel')?.value;
          const amt = Number(document.getElementById('v2PayAllocAmtInput')?.value || 0);
          await apiReq('allocatePayment', { paymentId: p.id, allocations: [{ bookingId: bId, amount: amt }] });
          toast('Credit allocated to booking.', 'success');
          await openPaymentDetailModal(p.id);
          await loadAll();
        } else if (e.target.id === 'v2PayVerifyConfirmBtn') {
          await apiReq('verifyStaffPayment', { paymentId: p.id, action: 'confirm' });
          toast('Staff payment confirmed.', 'success');
          await openPaymentDetailModal(p.id);
          await loadAll();
        } else if (e.target.id === 'v2PayVerifyRejectBtn') {
          const reason = window.prompt('Rejection reason:') || 'Not received';
          await apiReq('verifyStaffPayment', { paymentId: p.id, action: 'reject', reason });
          toast('Staff payment rejected.', 'info');
          await openPaymentDetailModal(p.id);
          await loadAll();
        } else if (e.target.id === 'v2PayCorrSubmitBtn') {
          const eventType = document.getElementById('v2PayCorrType')?.value;
          const reason = document.getElementById('v2PayCorrReason')?.value;
          if (!reason) { toast('Audit reason is required.', 'error'); return; }
          let extra = {};
          if (eventType === 'account_reclassification') {
            const selectedAcctId = document.getElementById('v2PayCorrDestAccount')?.value;
            const acct = state.receivingAccounts.find(a => a.id === selectedAcctId && a.business_unit_id === p.business_unit_id && a.id !== p.effective_receiving_account_id);
            if (!acct) { toast('Please select a valid destination receiving account.', 'error'); return; }
            extra.effectiveReceivingAccountId = acct.id;
          } else if (eventType === 'date_correction') {
            const newDate = window.prompt('Enter corrected payment date (YYYY-MM-DD):', String(p.effective_payment_date || '').slice(0, 10));
            if (!newDate) return;
            extra.effectivePaymentDate = newDate;
          }
          await apiReq('correctOrReversePayment', { paymentId: p.id, eventType, reason, ...extra });
          toast('Correction/reversal event recorded.', 'success');
          await openPaymentDetailModal(p.id);
          await loadAll();
        }
      } catch (err) {
        toast(err.message || 'Payment operation failed.', 'error');
      }
    });
  }

  window.addEventListener('cwp-v2:tab-changed', (e) => {
    if (e && e.detail && e.detail.tab === 'payments') {
      bindEvents();
      loadAll().catch(err => toast(err.message || 'Failed to load payments', 'error'));
    }
  });

  window.CWP_ADMIN_V2.payments = {
    openRecordPaymentModal,
    reload: loadAll
  };
})(window);

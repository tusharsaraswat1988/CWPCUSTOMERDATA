import React, { useEffect, useState } from 'react';
import { Button, Dialog, StatusBadge, Textarea } from '../components/ui';
import { restRequest } from '../lib/apiClient';
import { formatDisplayCustomerCode } from '../lib/customerDisplay';

export function CustomerArchiveDialog({
  open,
  customer,
  mode = 'toggle', // 'toggle' | 'archive'
  canArchive = false,
  onClose,
  onCompleted,
}) {
  const isCurrentlyActive = customer?.isActive !== false && String(customer?.status || '').toLowerCase() !== 'inactive';
  const [selectedAction, setSelectedAction] = useState(mode === 'archive' ? 'archive' : (isCurrentlyActive ? 'deactivate' : 'reactivate'));
  const [reason, setReason] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [blockers, setBlockers] = useState(null);

  useEffect(() => {
    if (!open || !customer) return;
    const activeNow = customer.isActive !== false && String(customer.status || '').toLowerCase() !== 'inactive';
    setSelectedAction(mode === 'archive' && canArchive ? 'archive' : (activeNow ? 'deactivate' : 'reactivate'));
    setReason('');
    setError('');
    setBlockers(null);
  }, [open, customer, mode, canArchive]);

  if (!customer) return null;

  const handleConfirm = async (e) => {
    e.preventDefault();
    setError('');
    setBlockers(null);
    const trimmedReason = reason.trim();
    if (!trimmedReason) {
      setError('Please enter a reason for the audit log.');
      return;
    }

    setSubmitting(true);
    try {
      if (selectedAction === 'archive') {
        const res = await restRequest(`/api/v1/crm/customers/${encodeURIComponent(customer.id)}/archive`, {
          method: 'POST',
          body: { reason: trimmedReason },
        });
        if (!res || res.success === false) {
          if (res?.blockers) setBlockers(res.blockers);
          throw new Error(res?.error || 'Unable to archive customer.');
        }
        onCompleted?.({ action: 'archive', customerId: customer.id });
      } else {
        const targetActive = selectedAction === 'reactivate';
        const res = await restRequest(`/api/v1/crm/customers/${encodeURIComponent(customer.id)}/status`, {
          method: 'POST',
          body: { isActive: targetActive, reason: trimmedReason },
        });
        if (!res || res.success === false) {
          throw new Error(res?.error || 'Failed to update customer status.');
        }
        onCompleted?.({ action: targetActive ? 'reactivate' : 'deactivate', customerId: customer.id });
      }
    } catch (err) {
      if (err?.data?.blockers) setBlockers(err.data.blockers);
      setError(err.message || 'Operation failed.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={() => !submitting && onClose()}
      title="Customer Lifecycle & Archive"
      subtitle={`${customer.customerName || customer.name}${formatDisplayCustomerCode(customer.customerCode, customer.customerNumber || customer.phone) ? ` (${formatDisplayCustomerCode(customer.customerCode, customer.customerNumber || customer.phone)})` : ''}`}
      size="md"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={submitting}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="customer-lifecycle-form"
            variant={selectedAction === 'reactivate' ? 'primary' : 'danger'}
            loading={submitting}
            icon={selectedAction === 'reactivate' ? 'check_circle' : 'inventory_2'}
          >
            {selectedAction === 'reactivate'
              ? 'Reactivate Customer'
              : selectedAction === 'archive'
                ? 'Archive Customer'
                : 'Deactivate Customer'}
          </Button>
        </>
      }
    >
      <form id="customer-lifecycle-form" onSubmit={handleConfirm} className="space-y-4">
        <div className="rounded-xl bg-slate-50 border border-slate-200 p-3 text-xs text-slate-600 space-y-1">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-slate-800">Current Status</span>
            <StatusBadge
              label={isCurrentlyActive ? 'Active' : 'Inactive'}
              tone={isCurrentlyActive ? 'success' : 'danger'}
              dot
            />
          </div>
          <p>
            CWP preserves historical bookings, payments, contracts, entitlements, and audit events. Hard delete is disabled.
          </p>
        </div>

        <div className="space-y-2">
          <p className="text-xs font-semibold text-slate-700">Select Lifecycle Action</p>
          <div className="grid grid-cols-1 gap-2">
            {isCurrentlyActive ? (
              <label className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer ${selectedAction === 'deactivate' ? 'border-blue-600 bg-blue-50/40' : 'border-slate-200'}`}>
                <input
                  type="radio"
                  name="lifecycleAction"
                  checked={selectedAction === 'deactivate'}
                  onChange={() => { setSelectedAction('deactivate'); setError(''); setBlockers(null); }}
                  className="mt-0.5"
                />
                <div className="text-xs">
                  <p className="font-semibold text-slate-900">Deactivate (Reversible)</p>
                  <p className="text-slate-600">Marks customer inactive while preserving all history and allowing reactivation later.</p>
                </div>
              </label>
            ) : (
              <label className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer ${selectedAction === 'reactivate' ? 'border-blue-600 bg-blue-50/40' : 'border-slate-200'}`}>
                <input
                  type="radio"
                  name="lifecycleAction"
                  checked={selectedAction === 'reactivate'}
                  onChange={() => { setSelectedAction('reactivate'); setError(''); setBlockers(null); }}
                  className="mt-0.5"
                />
                <div className="text-xs">
                  <p className="font-semibold text-slate-900">Reactivate Customer</p>
                  <p className="text-slate-600">Restores customer profile to active status in the directory.</p>
                </div>
              </label>
            )}

            {canArchive && (
              <label className={`flex items-start gap-2.5 p-3 rounded-xl border cursor-pointer ${selectedAction === 'archive' ? 'border-rose-500 bg-rose-50/40' : 'border-slate-200'}`}>
                <input
                  type="radio"
                  name="lifecycleAction"
                  checked={selectedAction === 'archive'}
                  onChange={() => { setSelectedAction('archive'); setError(''); setBlockers(null); }}
                  className="mt-0.5"
                />
                <div className="text-xs">
                  <p className="font-semibold text-rose-900">Archive Customer (Guarded)</p>
                  <p className="text-slate-600">
                    Deactivates and locks profile. Blocked automatically if customer has active bookings, open jobs, active contracts, or unconsumed entitlements.
                  </p>
                </div>
              </label>
            )}
          </div>
        </div>

        {error && (
          <div role="alert" className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-xs text-rose-800 space-y-1">
            <p className="font-semibold">{error}</p>
            {blockers && (
              <ul className="list-disc pl-4 space-y-0.5">
                {Number(blockers.activeBookings) > 0 && <li>Active bookings: {blockers.activeBookings}</li>}
                {Number(blockers.openServiceJobs) > 0 && <li>Open service jobs: {blockers.openServiceJobs}</li>}
                {Number(blockers.activeContracts) > 0 && <li>Active contracts: {blockers.activeContracts}</li>}
                {Number(blockers.activeEntitlements) > 0 && <li>Unconsumed active entitlements: {blockers.activeEntitlements}</li>}
              </ul>
            )}
          </div>
        )}

        <Textarea
          label="Audit Reason"
          required
          rows={2}
          placeholder="e.g. Customer relocated permanently / Duplicate test record cleanup"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />
      </form>
    </Dialog>
  );
}

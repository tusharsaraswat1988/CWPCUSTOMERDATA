import React, { useEffect, useMemo, useState } from 'react';
import { AppIcon, Button, DatePicker, Dialog, Input, Select, Textarea, useToast } from './ui';
import { restRequest } from '../lib/apiClient';
import { formatIstDateDisplay } from '../lib/dateTime';
import { staffMatchesCategory } from '../lib/staffFilters';
import { formatSolarPanelsLabel } from '../lib/serviceClassification';

function getTodayIstYmd() {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

function makeIdemKey() {
  return `ent-exc:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`;
}

/**
 * Controlled Admin Dialog for Previous-Period Entitlement Exceptions.
 * Supports two distinct operations:
 *   1. schedule_pending  — Reserves 1 expired unused credit & creates a pending visit.
 *   2. record_completed  — Consumes 1 expired unused credit & records an honest historical completed service.
 */
export function EntitlementExceptionDialog({
  open,
  customerId,
  customerName = '',
  entitlement,
  vehicles = [],
  solars = [],
  addresses = [],
  onClose,
  onSuccess,
}) {
  const toast = useToast();
  const [operation, setOperation] = useState('record_completed');
  const [assetId, setAssetId] = useState('');
  const [locationId, setLocationId] = useState('');
  const [actualServiceDate, setActualServiceDate] = useState(getTodayIstYmd());
  const [scheduledTime, setScheduledTime] = useState('');
  const [staffId, setStaffId] = useState('');
  const [reason, setReason] = useState('');
  const [remarks, setRemarks] = useState('');
  const [staffList, setStaffList] = useState([]);
  const [staffLoading, setStaffLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [idemKey, setIdemKey] = useState(makeIdemKey);

  const isSolar = useMemo(() => {
    const k = String(entitlement?.entitlement_kind || '').toLowerCase();
    const c = String(entitlement?.service_category || '').toLowerCase();
    return k === 'solar_visit' || c === 'solar' || c === 'solar_cleaning';
  }, [entitlement]);

  const serviceCategory = useMemo(() => {
    if (isSolar) return 'solar';
    const k = String(entitlement?.entitlement_kind || '').toLowerCase();
    const c = String(entitlement?.service_category || '').toLowerCase();
    if (k === 'detailing_visit' || c.includes('detailing')) return 'detailing';
    return 'car_wash';
  }, [entitlement, isSolar]);

  const eligibleAssets = useMemo(() => {
    const list = isSolar ? solars : vehicles;
    const allowedIds = Array.isArray(entitlement?.eligible_asset_ids) && entitlement.eligible_asset_ids.length > 0
      ? new Set(entitlement.eligible_asset_ids.map(String))
      : null;
    if (!allowedIds) return list;
    const filtered = list.filter((a) => allowedIds.has(String(a.id)));
    return filtered.length > 0 ? filtered : list;
  }, [isSolar, solars, vehicles, entitlement?.eligible_asset_ids]);

  useEffect(() => {
    if (!open || !entitlement) return;
    setOperation('record_completed');
    setError('');
    setReason('');
    setRemarks('');
    setScheduledTime('');
    setStaffId('');
    setActualServiceDate(getTodayIstYmd());
    setIdemKey(makeIdemKey());

    const defaultAsset =
      entitlement.vehicle_id ||
      entitlement.asset_id ||
      eligibleAssets[0]?.id ||
      '';
    setAssetId(defaultAsset ? String(defaultAsset) : '');

    const defaultLoc =
      entitlement.location_id ||
      addresses.find((a) => a.is_primary)?.id ||
      addresses[0]?.id ||
      '';
    setLocationId(defaultLoc ? String(defaultLoc) : '');

    setStaffLoading(true);
    restRequest('/api/v1/workforce/staff?status=active')
      .then((res) => setStaffList(res?.staff || res?.staffList || []))
      .catch(() => setStaffList([]))
      .finally(() => setStaffLoading(false));
  }, [open, entitlement, addresses, eligibleAssets]);

  const eligibleStaff = useMemo(
    () => staffList.filter((s) => staffMatchesCategory(s, serviceCategory)),
    [staffList, serviceCategory]
  );

  const accountId = entitlement?.entitlement_account_id || entitlement?.id;
  const expiredAvailable = Number(
    entitlement?.exception_eligible_qty ??
      entitlement?.expired_qty ??
      Math.max(0, Number(entitlement?.purchased_qty || 0) - Number(entitlement?.consumed_qty || 0) - Number(entitlement?.reserved_qty || 0))
  );

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving || !accountId) return;
    if (!assetId) {
      setError(`Select the ${isSolar ? 'solar installation' : 'vehicle'} serviced.`);
      return;
    }
    if (!actualServiceDate) {
      setError('Select the actual service date (IST).');
      return;
    }
    if (operation === 'record_completed' && !staffId) {
      setError('Select the actual staff member who performed the service.');
      return;
    }
    if (reason.trim().length < 5) {
      setError('Enter an operational exception reason (at least 5 characters).');
      return;
    }

    setSaving(true);
    setError('');
    try {
      const res = await restRequest(`/api/v1/catalogue/entitlements/${encodeURIComponent(accountId)}/exception`, {
        method: 'POST',
        headers: { 'Idempotency-Key': idemKey },
        body: {
          operation,
          assetType: isSolar ? 'solar' : 'vehicle',
          assetId,
          locationId: locationId || null,
          actualServiceDate,
          scheduledTime: operation === 'schedule_pending' ? (scheduledTime || null) : null,
          staffId: staffId || null,
          reason: reason.trim(),
          remarks: remarks.trim() || null,
          idempotencyKey: idemKey,
        },
      });
      toast.success(
        operation === 'record_completed'
          ? 'Completed service recorded against expired package period (no duplicate bill).'
          : 'Pending service scheduled against expired package period (no duplicate bill).'
      );
      onSuccess?.(res);
      onClose?.();
    } catch (err) {
      setError(err?.message || 'Could not process previous-period exception.');
    } finally {
      setSaving(false);
    }
  };

  if (!open || !entitlement) return null;

  return (
    <Dialog
      open={open}
      onClose={() => !saving && onClose?.()}
      title="Previous-Period Service Exception"
      subtitle={`${customerName ? `${customerName} · ` : ''}${entitlement.package_name || 'Package'} — ${entitlement.service_name || 'Service'}`}
      size="md"
      footer={
        <>
          <Button variant="secondary" size="sm" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button
            type="submit"
            form="entitlement-exception-form"
            variant="primary"
            size="sm"
            loading={saving}
            disabled={expiredAvailable < 1}
          >
            {operation === 'record_completed' ? 'Record Completed Service' : 'Schedule Pending Service'}
          </Button>
        </>
      }
    >
      <form id="entitlement-exception-form" onSubmit={handleSubmit} className="space-y-3.5 text-xs">
        <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-1 text-amber-950">
          <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
            <span className="inline-flex items-center gap-1.5">
              <AppIcon name="warning" size={15} className="text-amber-700" />
              Expired Period — Admin Exception Only
            </span>
            <span className="tabular-nums">
              {expiredAvailable} unused expired credit{expiredAvailable === 1 ? '' : 's'}
            </span>
          </div>
          <p className="text-[11px] text-amber-900">
            Original validity: <strong>{formatIstDateDisplay(entitlement.valid_from) || '—'}</strong> to{' '}
            <strong>{formatIstDateDisplay(entitlement.valid_to) || '—'}</strong>
            {entitlement.contract_number ? ` · Ref: ${entitlement.contract_number}` : ''}
          </p>
          <p className="text-[11px] text-amber-900/90">
            Will <strong>not</strong> reactivate the expired contract, will <strong>not</strong> consume current-month credits,
            will <strong>not</strong> create any bill/invoice, and records <strong>no fabricated GPS or camera proof</strong>.
          </p>
        </div>

        {error && (
          <p role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800">
            {error}
          </p>
        )}

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => setOperation('record_completed')}
            className={`rounded-lg border px-3 py-2 text-left transition cursor-pointer ${
              operation === 'record_completed'
                ? 'border-blue-600 bg-blue-50 text-blue-900 ring-1 ring-blue-600'
                : 'border-slate-200 bg-white text-slate-700 hover:border-blue-300'
            }`}
          >
            <div className="font-semibold">Record Completed Service</div>
            <div className="text-[11px] text-slate-500 mt-0.5">Work already completed on an earlier/actual date</div>
          </button>
          <button
            type="button"
            onClick={() => setOperation('schedule_pending')}
            className={`rounded-lg border px-3 py-2 text-left transition cursor-pointer ${
              operation === 'schedule_pending'
                ? 'border-blue-600 bg-blue-50 text-blue-900 ring-1 ring-blue-600'
                : 'border-slate-200 bg-white text-slate-700 hover:border-blue-300'
            }`}
          >
            <div className="font-semibold">Schedule Pending Service</div>
            <div className="text-[11px] text-slate-500 mt-0.5">Authorize an upcoming visit using expired credit</div>
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Select
            label={isSolar ? 'Solar Installation' : 'Vehicle'}
            required
            value={assetId}
            onChange={(e) => setAssetId(e.target.value)}
          >
            <option value="">Select {isSolar ? 'solar site' : 'vehicle'}</option>
            {eligibleAssets.map((a) => (
              <option key={a.id} value={a.id}>
                {isSolar
                  ? formatSolarPanelsLabel(a)
                  : `${a.registration_no || 'Plate pending'}${a.car_model ? ` · ${a.car_model}` : ''}`}
              </option>
            ))}
          </Select>

          <Select
            label="Service Location"
            required
            value={locationId}
            onChange={(e) => setLocationId(e.target.value)}
          >
            <option value="">Select location</option>
            {addresses.map((loc) => (
              <option key={loc.id} value={loc.id}>
                {loc.label || 'Location'} — {loc.address_text}
              </option>
            ))}
          </Select>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <DatePicker
            label={operation === 'record_completed' ? 'Actual Service Date (IST)' : 'Scheduled Date (IST)'}
            value={actualServiceDate}
            clearable={false}
            onChange={(val) => setActualServiceDate(val)}
          />
          {operation === 'schedule_pending' ? (
            <Input
              label="Preferred Time (optional)"
              type="time"
              value={scheduledTime}
              onChange={(e) => setScheduledTime(e.target.value)}
            />
          ) : (
            <Select
              label={staffLoading ? 'Executing Staff (loading...)' : 'Actual Executing Staff'}
              required
              value={staffId}
              onChange={(e) => setStaffId(e.target.value)}
              options={[
                { value: '', label: 'Select staff member' },
                ...eligibleStaff.map((s) => ({
                  value: s.id,
                  label: `${s.name}${s.staff_code ? ` (${s.staff_code})` : ''}`,
                })),
              ]}
            />
          )}
        </div>

        {operation === 'schedule_pending' && (
          <Select
            label={staffLoading ? 'Assign Staff (loading...)' : 'Assign Staff (optional)'}
            value={staffId}
            onChange={(e) => setStaffId(e.target.value)}
            options={[
              { value: '', label: 'Leave unassigned' },
              ...eligibleStaff.map((s) => ({
                value: s.id,
                label: `${s.name}${s.staff_code ? ` (${s.staff_code})` : ''}`,
              })),
            ]}
          />
        )}

        <Input
          label="Exception Reason"
          required
          placeholder="e.g., Completed on 01 Jan on management verbal instruction against Dec 2026 package"
          value={reason}
          onChange={(e) => setReason(e.target.value)}
        />

        <Textarea
          label="Additional Remarks (optional)"
          rows={2}
          placeholder="Any operational notes or customer confirmation context"
          value={remarks}
          onChange={(e) => setRemarks(e.target.value)}
        />
      </form>
    </Dialog>
  );
}

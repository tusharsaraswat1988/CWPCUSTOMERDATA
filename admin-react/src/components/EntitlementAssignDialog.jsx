import React, { useEffect, useMemo, useState } from 'react';
import { Button, DatePicker, Dialog, Input, Select, Textarea, useToast } from './ui';
import { restRequest } from '../lib/apiClient';
import { formatIstDateDisplay } from '../lib/dateTime';

const ONE_TIME_KINDS = new Set(['wash_credit', 'detailing_visit', 'addon_credit', 'custom']);

export function getEntitlementKindMeta(account) {
  const kind = String(account?.entitlement_kind || '').trim().toLowerCase();
  const cat = String(account?.service_category || '').trim().toLowerCase();

  if (kind === 'dcc_daily' || (cat === 'dcc' && !ONE_TIME_KINDS.has(kind))) {
    return {
      key: 'dcc_daily',
      headLabel: account?.service_name || 'Daily Car Cleaning (DCC)',
      typeLabel: 'Recurring Daily Cycle',
      typeTone: 'info',
      isOneTimeConsumable: false,
      serviceCategory: null,
    };
  }

  if (kind === 'solar_visit') {
    return {
      key: 'solar_visit',
      headLabel: account?.service_name || 'Solar Cleaning Visit',
      typeLabel: 'Solar Contract Visits',
      typeTone: 'warning',
      isOneTimeConsumable: false,
      serviceCategory: 'solar',
    };
  }

  if (kind === 'wash_credit' || cat === 'car_wash' || cat === 'car_washing') {
    return {
      key: 'wash_credit',
      headLabel: account?.service_name || 'Foam Wash',
      typeLabel: 'One-Time Consumable',
      typeTone: 'success',
      isOneTimeConsumable: true,
      serviceCategory: 'car_wash',
    };
  }

  if (kind === 'detailing_visit' || cat === 'detailing' || cat === 'interior_detailing' || cat === 'exterior_detailing') {
    return {
      key: 'detailing_visit',
      headLabel: account?.service_name || 'Detailing Service',
      typeLabel: 'One-Time Consumable',
      typeTone: 'success',
      isOneTimeConsumable: true,
      serviceCategory: 'detailing',
    };
  }

  if (kind === 'addon_credit') {
    return {
      key: 'addon_credit',
      headLabel: account?.service_name || 'Add-on Service Credit',
      typeLabel: 'One-Time Consumable',
      typeTone: 'success',
      isOneTimeConsumable: true,
      serviceCategory: cat === 'solar' ? 'solar' : cat === 'detailing' ? 'detailing' : 'car_wash',
    };
  }

  return {
    key: kind || 'custom',
    headLabel: account?.service_name || 'Service Entitlement',
    typeLabel: 'One-Time Consumable',
    typeTone: 'neutral',
    isOneTimeConsumable: true,
    serviceCategory: cat === 'solar' ? 'solar' : cat === 'detailing' ? 'detailing' : 'car_wash',
  };
}

export function getTodayIstYmd() {
  return new Date(Date.now() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

export function toIstYmd(val) {
  if (!val) return '';
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s.slice(0, 10);
  return new Date(d.getTime() + 5.5 * 3600 * 1000).toISOString().slice(0, 10);
}

export function groupEntitlementsByPackage(entitlements = []) {
  const map = new Map();
  for (const ea of entitlements) {
    const key = ea.purchase_snapshot_id || ea.sale_reference || ea.contract_id || ea.id;
    const pkgName = ea.package_name || ea.snapshot_package_name || ea.service_name || 'Package Entitlement';
    if (!map.has(key)) {
      map.set(key, {
        key,
        packageName: pkgName,
        saleReference: ea.sale_reference || '',
        versionNumber: ea.version_number || null,
        vehicleRegistrationNo: ea.vehicle_registration_no || '',
        validFrom: ea.valid_from || null,
        validTo: ea.valid_to || ea.valid_until || null,
        purchasedAt: ea.snapshot_purchased_at || ea.purchased_at || ea.created_at || null,
        items: [],
      });
    }
    const group = map.get(key);
    if (!group.vehicleRegistrationNo && ea.vehicle_registration_no) {
      group.vehicleRegistrationNo = ea.vehicle_registration_no;
    }
    if (!group.validTo && (ea.valid_to || ea.valid_until)) {
      group.validTo = ea.valid_to || ea.valid_until;
    }
    group.items.push(ea);
  }
  return Array.from(map.values()).map((group) => {
    const statuses = group.items.map((i) => String(i.status || 'active').toLowerCase());
    const overallStatus = statuses.includes('active')
      ? 'active'
      : statuses.includes('suspended')
        ? 'suspended'
        : statuses.includes('expired')
          ? 'expired'
          : statuses.includes('exhausted')
            ? 'exhausted'
            : statuses[0] || 'active';
    return { ...group, overallStatus };
  });
}

function staffMatchesCategory(staff, category) {
  if (!staff) return false;
  const statusStr = String(staff.status || staff.employment_status || '').trim().toLowerCase();
  const explicitlyInactive =
    staff.is_active === false
    || staff.active === false
    || staff.isActive === false
    || staff.active === 'No'
    || statusStr === 'inactive'
    || statusStr === 'terminated'
    || statusStr === 'exited';
  if (explicitlyInactive) return false;
  if (category === 'car_wash') return Boolean(staff.can_car_wash ?? staff.can_wash ?? false);
  if (category === 'solar') return Boolean(staff.can_solar ?? false);
  if (category === 'detailing') return Boolean(staff.can_detailing ?? false);
  return true;
}

export function EntitlementAssignDialog({
  open,
  customerId,
  customerName = '',
  account,
  addresses = [],
  vehicles = [],
  solars = [],
  onClose,
  onAssigned,
}) {
  const toast = useToast();
  const meta = useMemo(() => getEntitlementKindMeta(account), [account]);
  const isSolar = meta.serviceCategory === 'solar';

  const [staffLoading, setStaffLoading] = useState(false);
  const [staffList, setStaffList] = useState([]);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const [form, setForm] = useState({
    locationId: '',
    vehicleId: '',
    solarId: '',
    scheduledDate: getTodayIstYmd(),
    scheduledTime: '',
    staffId: '',
    notes: '',
  });

  useEffect(() => {
    if (!open || !account) return;
    const defaultLoc =
      account.location_id
      || account.snapshot_location_id
      || addresses.find((a) => a.is_primary)?.id
      || addresses[0]?.id
      || '';
    const defaultVeh =
      account.vehicle_id
      || account.asset_id
      || account.snapshot_vehicle_id
      || vehicles[0]?.id
      || '';
    const defaultSolar =
      account.asset_id
      || solars[0]?.id
      || '';
    const today = getTodayIstYmd();
    const validFrom = toIstYmd(account.valid_from);
    const validTo = toIstYmd(account.valid_to || account.valid_until);
    let initialDate = today;
    if (validFrom && initialDate < validFrom) initialDate = validFrom;
    if (validTo && initialDate > validTo) initialDate = validTo;

    setError('');
    setForm({
      locationId: defaultLoc,
      vehicleId: isSolar ? '' : defaultVeh,
      solarId: isSolar ? defaultSolar : '',
      scheduledDate: initialDate,
      scheduledTime: '',
      staffId: '',
      notes: '',
    });

    setStaffLoading(true);
    restRequest('/api/v1/workforce/staff?status=active')
      .then((res) => {
        setStaffList(res?.staff || res?.staffList || []);
      })
      .catch(() => {
        setStaffList([]);
      })
      .finally(() => {
        setStaffLoading(false);
      });
  }, [open, account, addresses, vehicles, solars, isSolar]);

  const capableStaff = useMemo(
    () => staffList.filter((s) => staffMatchesCategory(s, meta.serviceCategory)),
    [staffList, meta.serviceCategory]
  );

  const remaining = Number(account?.remaining_qty || 0);
  const packageLabel = account?.package_name || account?.snapshot_package_name || 'Package';
  const validToYmd = toIstYmd(account?.valid_to || account?.valid_until);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (saving || !account) return;
    if (!form.locationId) {
      setError('Select a service location.');
      return;
    }
    if (!form.scheduledDate) {
      setError('Select a scheduled date.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const res = await restRequest('/api/v1/bookings/service-jobs', {
        method: 'POST',
        body: {
          customerId,
          entitlementAccountId: account.id,
          serviceCategory: meta.serviceCategory,
          serviceId: account.service_id || null,
          serviceName: meta.headLabel,
          locationId: form.locationId,
          vehicleId: isSolar ? null : (form.vehicleId || null),
          solarId: isSolar ? (form.solarId || null) : null,
          scheduledDate: form.scheduledDate,
          scheduledTime: form.scheduledTime || null,
          staffId: form.staffId || null,
          notes: form.notes.trim() || null,
        },
      });
      if (!res || res.success === false) {
        throw new Error(res?.error || 'Could not assign entitlement service.');
      }
      toast.success(
        form.staffId
          ? `${meta.headLabel} assigned to staff (1 credit reserved).`
          : `${meta.headLabel} scheduled in Unassigned Queue (1 credit reserved).`
      );
      onAssigned?.(res);
      onClose?.();
    } catch (err) {
      setError(err.message || 'Could not assign entitlement service.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={Boolean(open && account)}
      onClose={() => !saving && onClose?.()}
      title={`Assign ${meta.headLabel}`}
      subtitle={`${customerName ? `${customerName} · ` : ''}${packageLabel}${account?.sale_reference ? ` · Ref: ${account.sale_reference}` : ''}`}
      size="md"
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={saving}>Cancel</Button>
          <Button type="submit" form="entitlement-assign-form" loading={saving} disabled={remaining < 1}>
            {form.staffId ? 'Assign & Reserve 1 Credit' : 'Schedule & Reserve 1 Credit'}
          </Button>
        </>
      }
    >
      <form id="entitlement-assign-form" onSubmit={handleSubmit} className="space-y-3.5">
        {error && (
          <p role="alert" className="text-xs text-rose-700 bg-rose-50 border border-rose-200 rounded-lg p-2.5">
            {error}
          </p>
        )}

        <div className="rounded-xl bg-blue-50/70 border border-blue-200 p-3 text-xs text-slate-700 space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="font-semibold text-blue-900">
              {meta.headLabel} · {meta.typeLabel}
            </span>
            <span className="font-semibold text-blue-900 tabular-nums">
              Remaining: {remaining} → {Math.max(0, remaining - 1)}
            </span>
          </div>
          <p className="text-slate-600">
            Reserves <strong>1 credit</strong> from <strong>{packageLabel}</strong> now. It will be marked consumed when the job is completed, and automatically released if cancelled.
            {validToYmd ? ` Valid until ${formatIstDateDisplay(validToYmd)}.` : ''}
          </p>
        </div>

        <Select
          label="Service Location"
          required
          value={form.locationId}
          onChange={(e) => setForm((p) => ({ ...p, locationId: e.target.value }))}
        >
          <option value="">Select Location</option>
          {addresses.map((loc) => (
            <option key={loc.id} value={loc.id}>
              {loc.label || 'Location'} — {loc.address_text}
            </option>
          ))}
        </Select>

        {isSolar ? (
          <Select
            label="Solar Installation"
            value={form.solarId}
            onChange={(e) => setForm((p) => ({ ...p, solarId: e.target.value }))}
          >
            <option value="">Use package default / none</option>
            {solars.map((s) => (
              <option key={s.id} value={s.id}>
                {s.panel_count ? `${s.panel_count} panels` : 'Solar Site'}{s.kw_load ? ` · ${s.kw_load} kW` : ''}
              </option>
            ))}
          </Select>
        ) : (
          <Select
            label="Vehicle"
            value={form.vehicleId}
            onChange={(e) => setForm((p) => ({ ...p, vehicleId: e.target.value }))}
          >
            <option value="">Select Vehicle (optional)</option>
            {vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                {v.registration_no}{v.car_model ? ` · ${v.car_model}` : ''}
              </option>
            ))}
          </Select>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <DatePicker
            label="Scheduled Date (IST)"
            value={form.scheduledDate}
            clearable={false}
            onChange={(val) => setForm((p) => ({ ...p, scheduledDate: val }))}
          />
          <Input
            label="Preferred Time (optional)"
            type="time"
            value={form.scheduledTime}
            onChange={(e) => setForm((p) => ({ ...p, scheduledTime: e.target.value }))}
          />
        </div>

        <Select
          label={staffLoading ? 'Assign Capable Staff (loading...)' : 'Assign Capable Staff (optional)'}
          value={form.staffId}
          onChange={(e) => setForm((p) => ({ ...p, staffId: e.target.value }))}
          options={[
            { value: '', label: 'Leave in Unassigned Queue' },
            ...capableStaff.map((s) => ({
              value: s.id,
              label: `${s.name}${s.staff_code ? ` (${s.staff_code})` : ''}`,
            })),
          ]}
        />

        <Textarea
          label="Notes (optional)"
          rows={2}
          placeholder="Special instructions or customer preference"
          value={form.notes}
          onChange={(e) => setForm((p) => ({ ...p, notes: e.target.value }))}
        />
      </form>
    </Dialog>
  );
}

import React, { useEffect, useMemo, useState } from 'react';
import { AppIcon, Button, Dialog, Input, Select, StatusBadge, Textarea } from '../components/ui';
import { restRequest } from '../lib/apiClient';
import { isPackageEligible, resolveItemPricing } from '../lib/serviceClassification';
import { formatIstDateDisplay } from '../lib/dateTime';
import { normalizeServiceOutcome } from '../lib/customerDisplay';

const SEATER_OPTIONS = [
  { value: '5_seater', label: 'Hatchback / Sedan (Up to 5 Seater)' },
  { value: '5_plus_seater', label: 'SUV / MUV (5+ Seater)' },
];

function fmtMoney(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return '₹0';
  return `₹${num.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
}

/**
 * Quick Add / Edit Vehicle Modal with customer pre-selected.
 */
export function QuickAddVehicleModal({
  open,
  customer,
  addresses = [],
  editingVehicle = null,
  onClose,
  onSaved,
}) {
  const [locationId, setLocationId] = useState('');
  const [registrationNo, setRegistrationNo] = useState('');
  const [platePending, setPlatePending] = useState(false);
  const [markForRecheck, setMarkForRecheck] = useState(false);
  const [carMake, setCarMake] = useState('');
  const [carModel, setCarModel] = useState('');
  const [seaterType, setSeaterType] = useState('5_seater');
  const [carColor, setCarColor] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    if (editingVehicle) {
      setLocationId(editingVehicle.location_id || editingVehicle.locationId || addresses[0]?.id || '');
      const reg = editingVehicle.registration_no || editingVehicle.registrationNo || '';
      const isPend = !reg || editingVehicle.verification_status === 'pending_registration';
      setRegistrationNo(reg);
      setPlatePending(isPend);
      setMarkForRecheck(editingVehicle.verification_status === 'recheck_required');
      setCarMake(editingVehicle.car_make || '');
      setCarModel(editingVehicle.car_model || '');
      setSeaterType(editingVehicle.seater_type || '5_seater');
      setCarColor(editingVehicle.car_color || '');
    } else {
      const primary = addresses.find((a) => a.is_primary || a.isPrimary) || addresses[0];
      setLocationId(primary?.id || '');
      setRegistrationNo('');
      setPlatePending(false);
      setMarkForRecheck(false);
      setCarMake('');
      setCarModel('');
      setSeaterType('5_seater');
      setCarColor('');
    }
  }, [open, editingVehicle, addresses]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!customer?.id) return;
    if (!locationId) {
      setError('Select a service location for this vehicle.');
      return;
    }
    const cleanReg = platePending ? null : registrationNo.trim().toUpperCase();
    if (!platePending && !cleanReg) {
      setError('Enter a registration number or tick "Registration number not available yet".');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const combinedModel = [carMake.trim(), carModel.trim()]
        .filter((part, idx, arr) => part && arr.indexOf(part) === idx)
        .join(' ');
      const res = await restRequest('/api/v1/crm/vehicles', {
        method: 'POST',
        body: {
          vehicle: {
            id: editingVehicle?.id || undefined,
            customerId: customer.id,
            locationId,
            registrationNo: cleanReg,
            platePending,
            markForRecheck: Boolean(editingVehicle && markForRecheck),
            carModel: combinedModel || null,
            seaterType,
            carColor: carColor.trim() || null,
          },
        },
      });
      if (!res || res.success === false) {
        throw new Error(res?.error || 'Failed to save vehicle.');
      }
      onSaved?.(res.vehicle, Boolean(editingVehicle));
    } catch (err) {
      setError(err.message || 'Failed to save vehicle.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={() => !saving && onClose?.()}
      title={editingVehicle ? 'Edit Vehicle' : 'Add Vehicle'}
      subtitle={customer ? `Customer: ${customer.name || customer.customerName || 'Selected Customer'}` : ''}
      size="md"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button type="submit" form="quick-vehicle-form" loading={saving} icon="directions_car">
            {editingVehicle ? 'Save Changes' : 'Register Vehicle'}
          </Button>
        </>
      }
    >
      <form id="quick-vehicle-form" onSubmit={handleSubmit} className="space-y-3">
        {error && (
          <div role="alert" className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-800 flex items-center gap-2">
            <AppIcon name="error" size={16} />
            <span>{error}</span>
          </div>
        )}
        {addresses.length === 0 ? (
          <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2.5 text-xs text-amber-900">
            Please add a service location first from the <strong>Locations</strong> tab before registering a vehicle.
          </div>
        ) : (
          <Select
            label="Service Location"
            required
            value={locationId}
            onChange={(e) => setLocationId(e.target.value)}
          >
            <option value="">Select Location</option>
            {addresses.map((loc) => (
              <option key={loc.id} value={loc.id}>
                {loc.label || 'Location'} — {loc.address_text || loc.addressText || loc.locality || ''}
              </option>
            ))}
          </Select>
        )}
        <label className="flex items-center gap-2.5 rounded-lg border border-amber-200 bg-amber-50/70 px-3 py-2 cursor-pointer text-xs font-medium text-amber-950">
          <input
            type="checkbox"
            checked={platePending}
            onChange={(e) => {
              setPlatePending(e.target.checked);
              if (e.target.checked) setRegistrationNo('');
            }}
            className="w-4 h-4 accent-amber-600"
          />
          <span>Registration number not available yet</span>
        </label>
        <Input
          label={platePending ? 'Registration Number (Pending on-site capture)' : 'Registration Number'}
          required={!platePending}
          disabled={platePending}
          placeholder={platePending ? 'Will be captured by assigned staff on site' : 'e.g. UP 32 AB 1234 or 22 BH 1234 AA'}
          value={registrationNo}
          onChange={(e) => setRegistrationNo(e.target.value)}
        />
        {editingVehicle && !platePending && (
          <label className="flex items-center gap-2 text-xs text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={markForRecheck}
              onChange={(e) => setMarkForRecheck(e.target.checked)}
              className="w-4 h-4"
            />
            <span>Ask assigned staff to re-verify registration plate on next job</span>
          </label>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Input
            label="Make / Brand"
            placeholder="e.g. Hyundai"
            value={carMake}
            onChange={(e) => setCarMake(e.target.value)}
          />
          <Input
            label="Model"
            placeholder="e.g. Creta"
            value={carModel}
            onChange={(e) => setCarModel(e.target.value)}
          />
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Select
            label="Seater Type"
            value={seaterType}
            onChange={(e) => setSeaterType(e.target.value)}
            options={SEATER_OPTIONS}
          />
          <Input
            label="Colour (optional)"
            placeholder="e.g. Pearl White"
            value={carColor}
            onChange={(e) => setCarColor(e.target.value)}
          />
        </div>
      </form>
    </Dialog>
  );
}

/**
 * Quick Log Service Modal:
 * Updates an existing open/scheduled service job through canonical backend endpoints
 * so audit logs and verification controls are never bypassed.
 */
export function QuickLogServiceModal({
  open,
  customer,
  serviceJobs = [],
  onClose,
  onLogged,
  onAssignNewJob,
}) {
  const openJobs = useMemo(
    () =>
      serviceJobs.filter((j) =>
        ['pending', 'requested', 'booked', 'assigned', 'scheduled', 'enrolled', 'in_progress'].includes(
          String(j.status || '').toLowerCase()
        )
      ),
    [serviceJobs]
  );

  const [selectedJobId, setSelectedJobId] = useState('');
  const [outcome, setOutcome] = useState('completed');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setError('');
    setNotes('');
    setOutcome('completed');
    setSelectedJobId(openJobs[0]?.id || '');
  }, [open, openJobs]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!selectedJobId) {
      setError('Select an open service visit to log.');
      return;
    }
    if ((outcome === 'customer_unavailable' || outcome === 'declined') && !notes.trim()) {
      setError('Please enter a reason note for this outcome.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      let endpoint = '';
      let body = {};
      if (outcome === 'completed') {
        endpoint = `/api/v1/bookings/special-jobs/${encodeURIComponent(selectedJobId)}/complete`;
        body = { notes: notes.trim() || undefined, completionNotes: notes.trim() || undefined };
      } else if (outcome === 'customer_unavailable') {
        endpoint = `/api/v1/bookings/special-jobs/${encodeURIComponent(selectedJobId)}/fail`;
        body = {
          reason: notes.trim(),
          failureCode: 'car_not_available',
          notes: notes.trim(),
        };
      } else {
        endpoint = `/api/v1/bookings/special-jobs/${encodeURIComponent(selectedJobId)}/cancel`;
        body = { reason: notes.trim(), notes: notes.trim() };
      }

      const res = await restRequest(endpoint, { method: 'POST', body });
      if (!res || res.success === false) {
        throw new Error(res?.error || 'Failed to record service outcome.');
      }
      onLogged?.(outcome);
    } catch (err) {
      setError(err.message || 'Could not log service outcome. Verification or photo controls may be required.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={() => !saving && onClose?.()}
      title="Log Service Outcome"
      subtitle={customer ? `Customer: ${customer.name || customer.customerName || ''}` : ''}
      size="md"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          {openJobs.length > 0 && (
            <Button type="submit" form="quick-log-service-form" loading={saving} icon="task_alt">
              Save Outcome
            </Button>
          )}
        </>
      }
    >
      {openJobs.length === 0 ? (
        <div className="space-y-3 py-2 text-xs text-slate-600">
          <div className="rounded-lg bg-slate-50 border border-slate-200 p-3.5 space-y-1">
            <p className="font-semibold text-slate-900">No open service visits found</p>
            <p>
              To preserve audit integrity, services must be logged against a scheduled visit or booking rather than creating unverified completions.
            </p>
          </div>
          {onAssignNewJob && (
            <Button
              type="button"
              variant="primary"
              size="sm"
              icon="event_available"
              onClick={() => {
                onClose?.();
                onAssignNewJob();
              }}
            >
              Assign New Job First
            </Button>
          )}
        </div>
      ) : (
        <form id="quick-log-service-form" onSubmit={handleSubmit} className="space-y-3.5">
          {error && (
            <div role="alert" className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-800 flex items-start gap-2">
              <AppIcon name="error" size={16} className="shrink-0 mt-0.5" />
              <span>{error}</span>
            </div>
          )}

          <Select
            label="Select Scheduled Service Visit"
            required
            value={selectedJobId}
            onChange={(e) => setSelectedJobId(e.target.value)}
          >
            {openJobs.map((j) => {
              const st = normalizeServiceOutcome(j.status);
              return (
                <option key={j.id} value={j.id}>
                  {formatIstDateDisplay(j.scheduled_date || j.created_at, { compact: true })} — {j.service_name_snapshot || j.service_name || j.service_type || 'Service Visit'} ({st.label})
                </option>
              );
            })}
          </Select>

          <div className="space-y-1.5">
            <p className="text-xs font-medium text-slate-700">Service Outcome</p>
            <div className="grid grid-cols-1 gap-2">
              {[
                { id: 'completed', label: 'Completed', desc: 'Marks visit complete subject to backend verification rules.' },
                { id: 'customer_unavailable', label: 'Customer Unavailable / Car Not Present', desc: 'Logs missed visit with customer-side reason.' },
                { id: 'declined', label: 'Declined / Cancelled', desc: 'Cancels this scheduled visit with audit reason.' },
              ].map((opt) => (
                <label
                  key={opt.id}
                  className={`flex items-start gap-2.5 rounded-lg border p-2.5 cursor-pointer text-xs ${
                    outcome === opt.id ? 'border-blue-600 bg-blue-50/40' : 'border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <input
                    type="radio"
                    name="serviceOutcome"
                    checked={outcome === opt.id}
                    onChange={() => {
                      setOutcome(opt.id);
                      setError('');
                    }}
                    className="mt-0.5"
                  />
                  <div>
                    <p className="font-semibold text-slate-900">{opt.label}</p>
                    <p className="text-slate-500">{opt.desc}</p>
                  </div>
                </label>
              ))}
            </div>
          </div>

          <Textarea
            label={outcome === 'completed' ? 'Service Notes (optional)' : 'Reason Note (required)'}
            required={outcome !== 'completed'}
            rows={2}
            placeholder={
              outcome === 'completed'
                ? 'Observations or handover remarks...'
                : 'Explain why the service could not be completed...'
            }
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </form>
      )}
    </Dialog>
  );
}

/**
 * Quick Update Plan Modal:
 * Displays existing active plans/contracts and canonical catalogue options.
 * Launches the authoritative booking/package flow rather than fabricating entitlements.
 */
export function QuickUpdatePlanModal({
  open,
  customer,
  bookings = [],
  contracts = [],
  onClose,
  onStartNewPackage,
  onOpenContracts,
}) {
  const [packages, setPackages] = useState([]);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState('');
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setLoadError('');
    restRequest('/api/v1/catalogue/packages')
      .then((res) => {
        if (!cancelled) {
          const list = Array.isArray(res?.packages) ? res.packages : [];
          setPackages(list.filter((p) => isPackageEligible(p, { cityId: customer?.city_id || '' })));
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setPackages([]);
          setLoadError(err?.message || 'Unable to load packages. Please try again.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => { cancelled = true; };
  }, [open, customer?.city_id, reloadKey]);

  const activeBookings = bookings.filter((b) => String(b.status || '').toLowerCase() === 'active');
  const activeContracts = contracts.filter((c) => String(c.status || '').toLowerCase() === 'active');
  const hasActivePlan = activeBookings.length > 0 || activeContracts.length > 0;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={hasActivePlan ? 'Update Customer Plan' : 'Add Plan / Package'}
      subtitle={customer ? `Customer: ${customer.name || customer.customerName || ''}` : ''}
      size="lg"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onClose}>
            Close
          </Button>
          {onOpenContracts && contracts.length > 0 && (
            <Button type="button" variant="secondary" icon="assignment" onClick={() => { onClose?.(); onOpenContracts(); }}>
              Manage Contracts
            </Button>
          )}
          {onStartNewPackage && (
            <Button type="button" variant="primary" icon="add_card" onClick={() => { onClose?.(); onStartNewPackage(); }}>
              {hasActivePlan ? 'Upgrade / Add Package' : 'Sell New Package'}
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4 text-xs">
        <section className="space-y-2">
          <h4 className="font-semibold uppercase tracking-wider text-[11px] text-slate-500">
            Current Active Plans ({activeBookings.length + activeContracts.length})
          </h4>
          {activeBookings.length === 0 && activeContracts.length === 0 ? (
            <p className="text-slate-500 rounded-lg border border-dashed border-slate-200 p-3">
              No active recurring plan or contract currently running for this customer.
            </p>
          ) : (
            <div className="space-y-2">
              {activeBookings.map((b) => (
                <div key={b.id} className="rounded-lg border border-slate-200 p-2.5 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-slate-900">{b.package_name || b.service_type || b.booking_mode || 'Active Booking'}</p>
                    <p className="text-slate-500">
                      Started {formatIstDateDisplay(b.start_date || b.created_at, { compact: true })}
                      {b.frequency ? ` · ${b.frequency}` : ''}
                    </p>
                  </div>
                  <StatusBadge label="Active" tone="success" dot />
                </div>
              ))}
              {activeContracts.map((c) => (
                <div key={c.id} className="rounded-lg border border-slate-200 p-2.5 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-slate-900">
                      {c.contract_number || c.contract_type?.toUpperCase() || 'Contract'}
                    </p>
                    <p className="text-slate-500">
                      {formatIstDateDisplay(c.start_date, { compact: true })} → {formatIstDateDisplay(c.end_date, { compact: true })}
                    </p>
                  </div>
                  <StatusBadge label="Active Contract" tone="info" />
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="space-y-2">
          <h4 className="font-semibold uppercase tracking-wider text-[11px] text-slate-500">
            Available Packages &amp; Subscriptions
          </h4>
          {loading ? (
            <p className="text-slate-500">Loading available packages...</p>
          ) : loadError ? (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-rose-800 flex items-center justify-between gap-2">
              <span>{loadError}</span>
              <Button type="button" size="xs" variant="secondary" onClick={() => setReloadKey((k) => k + 1)}>
                Retry
              </Button>
            </div>
          ) : packages.length === 0 ? (
            <p className="text-slate-500">No active, published packages are currently available for this customer&apos;s city.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-56 overflow-y-auto pr-1">
              {packages.map((pkg) => {
                const pricing = resolveItemPricing(pkg, { kind: 'package' });
                return (
                  <div key={pkg.id} className="rounded-lg border border-slate-200 p-2.5 flex items-center justify-between gap-2 bg-slate-50/50">
                    <div className="min-w-0">
                      <p className="font-semibold text-slate-900 truncate">{pkg.name}</p>
                      <p className="text-[11px] text-slate-500 truncate">
                        {pkg.category || pkg.package_type || 'Package'}
                        {pkg.validity_days ? ` · ${pkg.validity_days} days` : ''}
                      </p>
                    </div>
                    <span className={`shrink-0 tabular-nums text-[11px] ${pricing.status === 'resolved' ? 'font-semibold text-slate-900' : 'text-slate-500'}`}>
                      {pricing.label}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
          <p className="text-[11px] text-slate-500 bg-blue-50/60 border border-blue-200/70 rounded-lg px-3 py-2">
            To preserve entitlement and billing history, plan upgrades and new purchases are executed through the canonical <strong>Assign / Upgrade Package</strong> workflow with proper invoice/payment tracking.
          </p>
        </section>
      </div>
    </Dialog>
  );
}

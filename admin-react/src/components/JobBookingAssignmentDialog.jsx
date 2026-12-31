import React, { useState, useEffect, useRef, useMemo } from 'react';
import { restRequest, formatIstDate } from '../lib/apiClient';
import { formatIstDateDisplay, formatIstTime } from '../lib/dateTime';
import { formatSolarPanelsLabel, resolveItemPricing } from '../lib/serviceClassification';
import { AppIcon, Button, IssueIndicator, StatusBadge, formatIssueCountLabel } from './ui';
import {
  BookingCheckoutSection,
  buildCheckoutPayload,
  createDefaultCheckoutState,
  getCheckoutConfirmLabel,
  validateCheckoutState,
} from './BookingCheckoutSection';

const getTodayIst = () => formatIstDate();

const MODE_META = {
  new_booking: { title: 'New Booking & Assignment', cta: 'Confirm Booking' },
  schedule_entitlement: { title: 'Schedule Package Visit', cta: 'Schedule Visit' },
  assign_job: { title: 'Assign Staff to Job', cta: 'Assign Staff' },
  reassign_job: { title: 'Reassign Job Staff', cta: 'Reassign Staff' },
  edit_booking: { title: 'Modify Booking Context', cta: 'Save Changes' },
  reschedule_job: { title: 'Reschedule Appointment', cta: 'Reschedule' },
};

function makeIdemKey(prefix) {
  return `${prefix}:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`;
}

function outcomeBadge(outcome) {
  switch (outcome) {
    case 'serviceable': return { label: 'Serviceable', tone: 'success' };
    case 'missing_coordinates': return { label: 'Valid (No GPS Pin)', tone: 'warning' };
    case 'needs_address_review': return { label: 'Address Needs Review', tone: 'warning' };
    case 'service_disabled_in_zone': return { label: 'Unavailable in Zone', tone: 'danger' };
    case 'outside_coverage': return { label: 'Outside Coverage', tone: 'danger' };
    case 'closed': return { label: 'Operationally Closed', tone: 'danger' };
    case 'capacity_unavailable': return { label: 'No Capacity', tone: 'danger' };
    default: return { label: 'Check Pending', tone: 'neutral' };
  }
}

/**
 * Shared Context-Aware Booking, Entitlement Scheduling & Staff Assignment Dialog (F-09)
 *
 * Modes: new_booking | schedule_entitlement | assign_job | reassign_job | edit_booking | reschedule_job
 * Enforces canonical backend readiness across Customer, Asset, Commercial Eligibility,
 * Serviceability, Calendar Slots, and Ranked Staff Availability with AbortController
 * stale-request cancellation and idempotency keys.
 */
export function JobBookingAssignmentDialog({
  open,
  onClose,
  mode = 'new_booking',
  initialCustomerId = null,
  initialAssetType = null,
  initialVehicleId = null,
  initialSolarId = null,
  initialServiceId = null,
  initialLocationId = null,
  initialBookingId = null,
  initialConsumableId = null,
  initialJob = null,
  initialDate = null,
  initialTime = null,
  services = [],
  onSuccess,
}) {
  const isJobMode = mode === 'assign_job' || mode === 'reassign_job' || mode === 'reschedule_job';
  const meta = MODE_META[mode] || MODE_META.new_booking;

  const [customerSearch, setCustomerSearch] = useState('');
  const [customerResults, setCustomerResults] = useState([]);
  const [searchingCust, setSearchingCust] = useState(false);

  const [customerId, setCustomerId] = useState(initialCustomerId || initialJob?.customer_id || '');
  const [context, setContext] = useState(null);
  const [loadingCtx, setLoadingCtx] = useState(false);
  const [ctxError, setCtxError] = useState('');

  const [assetType, setAssetType] = useState(initialAssetType || initialJob?.asset_type || 'vehicle');
  const [vehicleId, setVehicleId] = useState(initialVehicleId || initialJob?.vehicle_id || '');
  const [solarId, setSolarId] = useState(initialSolarId || initialJob?.solar_id || '');
  const [commercialMode, setCommercialMode] = useState(mode === 'schedule_entitlement' ? 'existing_entitlement' : 'one_time_paid');
  const [serviceId, setServiceId] = useState(initialServiceId || initialJob?.service_id || '');
  const [consumableId, setConsumableId] = useState(initialConsumableId || initialJob?.consumable_id || '');
  const [locationId, setLocationId] = useState(initialLocationId || initialJob?.location_id || '');
  const [scheduledDate, setScheduledDate] = useState(
    initialDate || (initialJob?.scheduled_date ? String(initialJob.scheduled_date).slice(0, 10) : getTodayIst())
  );
  const [scheduledTime, setScheduledTime] = useState(
    initialTime || (initialJob?.scheduled_time ? String(initialJob.scheduled_time).slice(0, 5) : '')
  );
  const [staffId, setStaffId] = useState('');
  const [notes, setNotes] = useState('');
  const [reason, setReason] = useState('');
  const [checkoutState, setCheckoutState] = useState(() => createDefaultCheckoutState());
  const [checkoutContext, setCheckoutContext] = useState(null);

  const [serviceability, setServiceability] = useState(null);
  const [loadingSvcbl, setLoadingSvcbl] = useState(false);
  const [slotsData, setSlotsData] = useState(null);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [staffData, setStaffData] = useState(null);
  const [loadingStaff, setLoadingStaff] = useState(false);
  const [validation, setValidation] = useState(null);

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [idemKey, setIdemKey] = useState(() => makeIdemKey(mode));

  const ctxAbort = useRef(null);
  const svcblAbort = useRef(null);
  const slotsAbort = useRef(null);
  const staffAbort = useRef(null);
  const valAbort = useRef(null);

  // Sync dialog open state
  useEffect(() => {
    if (!open) return;
    setSubmitError('');
    setIdemKey(makeIdemKey(mode));
    setCustomerId(initialCustomerId || initialJob?.customer_id || '');
    setAssetType(initialAssetType || initialJob?.asset_type || 'vehicle');
    setVehicleId(initialVehicleId || initialJob?.vehicle_id || '');
    setSolarId(initialSolarId || initialJob?.solar_id || '');
    setServiceId(initialServiceId || initialJob?.service_id || '');
    setConsumableId(initialConsumableId || initialJob?.consumable_id || '');
    setLocationId(initialLocationId || initialJob?.location_id || '');
    setScheduledDate(initialDate || (initialJob?.scheduled_date ? String(initialJob.scheduled_date).slice(0, 10) : getTodayIst()));
    setScheduledTime(initialTime || (initialJob?.scheduled_time ? String(initialJob.scheduled_time).slice(0, 5) : ''));
    setStaffId('');
    setNotes('');
    setReason('');
    setCommercialMode(mode === 'schedule_entitlement' ? 'existing_entitlement' : 'one_time_paid');
  }, [open, mode, initialCustomerId, initialAssetType, initialVehicleId, initialSolarId, initialServiceId, initialLocationId, initialConsumableId, initialJob, initialDate, initialTime]);

  // Customer search (uses server-side search API, never hardcoded limit=50 dropdown)
  useEffect(() => {
    if (!open || isJobMode || customerId) return;
    const q = customerSearch.trim();
    if (q.length < 2) {
      setCustomerResults([]);
      return;
    }
    const ctrl = new AbortController();
    setSearchingCust(true);
    const t = setTimeout(() => {
      restRequest(`/api/v1/customers?search=${encodeURIComponent(q)}&limit=20`, { signal: ctrl.signal })
        .then((res) => setCustomerResults(res?.customers || res?.items || []))
        .catch(() => {})
        .finally(() => setSearchingCust(false));
    }, 220);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [open, isJobMode, customerId, customerSearch]);

  // Load canonical booking context when customer changes
  useEffect(() => {
    if (!open || !customerId) {
      setContext(null);
      return;
    }
    ctxAbort.current?.abort();
    const ctrl = new AbortController();
    ctxAbort.current = ctrl;
    setLoadingCtx(true);
    setCtxError('');
    restRequest(`/api/v1/bookings/context?customerId=${encodeURIComponent(customerId)}&date=${encodeURIComponent(scheduledDate)}`, { signal: ctrl.signal })
      .then((res) => {
        setContext(res);
        // Never silently pick primary address when multiple active addresses exist!
        if (!isJobMode && !locationId && Array.isArray(res?.locations)) {
          const active = res.locations.filter((l) => l.is_active !== false);
          if (active.length === 1) setLocationId(active[0].id);
        }
      })
      .catch((err) => {
        if (err?.name !== 'AbortError') setCtxError(err?.message || 'Could not load customer booking context.');
      })
      .finally(() => setLoadingCtx(false));
    return () => ctrl.abort();
  }, [open, customerId, scheduledDate]);

  // Safe dependent reset when customer changes
  const handleSelectCustomer = (cust) => {
    setCustomerId(cust.id);
    setCustomerSearch('');
    setCustomerResults([]);
    setVehicleId('');
    setSolarId('');
    setLocationId('');
    setConsumableId('');
    setServiceability(null);
    setSlotsData(null);
    setStaffData(null);
    setValidation(null);
  };

  // Serviceability validation on location / service / date change
  useEffect(() => {
    if (!open || !customerId || !locationId) {
      setServiceability(null);
      return;
    }
    svcblAbort.current?.abort();
    const ctrl = new AbortController();
    svcblAbort.current = ctrl;
    setLoadingSvcbl(true);
    restRequest('/api/v1/bookings/serviceability', {
      method: 'POST',
      body: {
        customerId,
        locationId,
        serviceId: serviceId || null,
        scheduledDate,
        businessUnitId: context?.customer?.business_unit_id || null,
        strictForNewConfirmation: false,
      },
      signal: ctrl.signal,
    })
      .then((res) => setServiceability(res))
      .catch(() => {})
      .finally(() => setLoadingSvcbl(false));
    return () => ctrl.abort();
  }, [open, customerId, locationId, serviceId, scheduledDate, context?.customer?.business_unit_id]);

  // Slot capacity lookup
  useEffect(() => {
    if (!open || !scheduledDate || !serviceId) {
      setSlotsData(null);
      return;
    }
    slotsAbort.current?.abort();
    const ctrl = new AbortController();
    slotsAbort.current = ctrl;
    setLoadingSlots(true);
    const params = new URLSearchParams({ date: scheduledDate, serviceId });
    const bu = context?.customer?.business_unit_id;
    const loc = (context?.locations || []).find((l) => String(l.id) === String(locationId));
    if (bu) params.set('businessUnitId', bu);
    if (loc?.city_id) params.set('cityId', loc.city_id);
    if (loc?.zone_id) params.set('zoneId', loc.zone_id);
    restRequest(`/api/v1/bookings/slots?${params.toString()}`, { signal: ctrl.signal })
      .then((res) => setSlotsData(res))
      .catch(() => {})
      .finally(() => setLoadingSlots(false));
    return () => ctrl.abort();
  }, [open, scheduledDate, serviceId, locationId, context]);

  // Ranked staff availability lookup
  useEffect(() => {
    if (!open || !scheduledDate) {
      setStaffData(null);
      return;
    }
    staffAbort.current?.abort();
    const ctrl = new AbortController();
    staffAbort.current = ctrl;
    setLoadingStaff(true);
    const loc = (context?.locations || []).find((l) => String(l.id) === String(locationId));
    restRequest('/api/v1/bookings/staff-availability', {
      method: 'POST',
      body: {
        serviceId: serviceId || null,
        serviceCategory: initialJob?.service_category || null,
        businessUnitId: context?.customer?.business_unit_id || null,
        cityId: loc?.city_id || context?.customer?.city_id || null,
        zoneId: loc?.zone_id || context?.customer?.zone_id || null,
        scheduledDate,
        scheduledTime: scheduledTime || null,
        excludeJobId: initialJob?.id || null,
      },
      signal: ctrl.signal,
    })
      .then((res) => setStaffData(res))
      .catch(() => {})
      .finally(() => setLoadingStaff(false));
    return () => ctrl.abort();
  }, [open, scheduledDate, scheduledTime, serviceId, locationId, context, initialJob?.id, initialJob?.service_category]);

  // Full readiness validation for new bookings
  useEffect(() => {
    if (!open || isJobMode || !customerId || !locationId || (!serviceId && !consumableId)) {
      setValidation(null);
      return;
    }
    valAbort.current?.abort();
    const ctrl = new AbortController();
    valAbort.current = ctrl;
    restRequest('/api/v1/bookings/validate', {
      method: 'POST',
      body: {
        customerId,
        assetType,
        vehicleId: assetType === 'vehicle' ? vehicleId : null,
        solarId: assetType === 'solar' ? solarId : null,
        serviceId: serviceId || null,
        locationId,
        scheduledDate,
        commercialMode,
        consumableId: commercialMode === 'existing_entitlement' ? consumableId : null,
      },
      signal: ctrl.signal,
    })
      .then((res) => setValidation(res))
      .catch(() => {});
    return () => ctrl.abort();
  }, [open, isJobMode, customerId, assetType, vehicleId, solarId, serviceId, locationId, scheduledDate, commercialMode, consumableId]);

  const activeAssetEntitlements = useMemo(() => {
    const all = context?.entitlements || [];
    return all.filter((e) => {
      if (assetType === 'vehicle') return vehicleId && String(e.vehicle_id) === String(vehicleId);
      return solarId && String(e.solar_id) === String(solarId);
    });
  }, [context?.entitlements, assetType, vehicleId, solarId]);

  const selectedVehicle = (context?.vehicles || []).find((v) => String(v.id) === String(vehicleId));
  const selectedSolar = (context?.solarInstallations || []).find((s) => String(s.id) === String(solarId));
  const selectedLocation = (context?.locations || []).find((l) => String(l.id) === String(locationId));
  const selectedService = services.find((s) => String(s.id) === String(serviceId));
  const selectedStaff = (staffData?.staff || []).find((s) => String(s.staffId) === String(staffId));

  const filteredServices = useMemo(() => {
    return (services || []).filter((s) => {
      const cat = String(s.category || '').toLowerCase();
      if (cat === 'dcc' || cat === 'daily_car_cleaning') return false;
      if (assetType === 'solar') return cat === 'solar' || cat === 'solar_cleaning';
      return cat !== 'solar' && cat !== 'solar_cleaning';
    });
  }, [services, assetType]);

  const canSubmit = useMemo(() => {
    if (submitting) return false;
    if (mode === 'assign_job' || mode === 'reassign_job') {
      return Boolean(initialJob?.id && staffId && selectedStaff?.available);
    }
    if (mode === 'reschedule_job') {
      return Boolean(initialJob?.id && scheduledDate && reason.trim());
    }
    if (mode === 'schedule_entitlement') {
      return Boolean((initialBookingId || consumableId) && consumableId && scheduledDate && scheduledTime && (!staffId || selectedStaff?.available));
    }
    return Boolean(
      customerId &&
      ((assetType === 'vehicle' && vehicleId) || (assetType === 'solar' && solarId)) &&
      serviceId &&
      locationId &&
      scheduledDate &&
      (!serviceability || !serviceability.blocking) &&
      (!validation || validation.ready) &&
      (!staffId || selectedStaff?.available)
    );
  }, [submitting, mode, initialJob, staffId, selectedStaff, scheduledDate, scheduledTime, reason, initialBookingId, consumableId, customerId, assetType, vehicleId, solarId, serviceId, locationId, serviceability, validation]);

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSubmitting(true);
    setSubmitError('');
    try {
      let res;
      if (mode === 'assign_job') {
        res = await restRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(initialJob.id)}/assign`, {
          method: 'POST',
          body: { staffId, scheduledDate, scheduledTime: scheduledTime || null, notes: notes || undefined, idempotencyKey: idemKey },
        });
      } else if (mode === 'reassign_job') {
        res = await restRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(initialJob.id)}/reassign`, {
          method: 'POST',
          body: { newStaffId: staffId, reason: reason || 'Admin reassignment', idempotencyKey: idemKey },
        });
      } else if (mode === 'reschedule_job') {
        res = await restRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(initialJob.id)}/reschedule`, {
          method: 'POST',
          body: { scheduledDate, scheduledTime: scheduledTime || null, staffId: staffId || undefined, reason, idempotencyKey: idemKey },
        });
      } else if (mode === 'schedule_entitlement') {
        const ent = (context?.entitlements || []).find((e) => String(e.consumable_id) === String(consumableId));
        const bId = initialBookingId || ent?.booking_id;
        res = await restRequest(`/api/v1/bookings/${encodeURIComponent(bId)}/visits/schedule`, {
          method: 'POST',
          body: { consumableId, scheduledDate, scheduledTime, staffId: staffId || null, notes: notes || null, idempotencyKey: idemKey },
        });
      } else {
        const svcPriceMeta = selectedService
          ? resolveItemPricing(selectedService, { kind: 'service', vehicle: selectedVehicle, solar: selectedSolar })
          : null;
        const baseAmt = svcPriceMeta?.status === 'resolved' ? Number(svcPriceMeta.amount || 0) : 0;
        if (baseAmt > 0) {
          const checkoutErr = validateCheckoutState(checkoutState, baseAmt, 0, checkoutContext);
          if (checkoutErr) {
            setSubmitError(checkoutErr);
            setSubmitting(false);
            return;
          }
        }
        const checkoutPayload = baseAmt > 0
          ? buildCheckoutPayload(checkoutState, { skipAutoStatutory: true, docType: 'standard_service_bill' })
          : undefined;
        res = await restRequest('/api/v1/bookings/create-one-time', {
          method: 'POST',
          body: {
            customerId,
            serviceId,
            assetType,
            vehicleId: assetType === 'vehicle' ? vehicleId : null,
            solarId: assetType === 'solar' ? solarId : null,
            locationId,
            scheduledDate,
            scheduledTime: scheduledTime || null,
            staffId: staffId || null,
            notes: notes || null,
            checkout: checkoutPayload,
            idempotencyKey: idemKey,
          },
        });
      }
      onSuccess?.(res);
      onClose?.();
    } catch (err) {
      setSubmitError(err?.message || 'Action failed. Please check availability and retry.');
      setIdemKey(makeIdemKey(mode));
    } finally {
      setSubmitting(false);
    }
  };

  if (!open) return null;

  const badge = serviceability ? outcomeBadge(serviceability.outcome) : null;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-0 sm:p-4" role="dialog" aria-modal="true" aria-labelledby="jbad-title">
      <div className="flex flex-col w-full h-full sm:h-auto sm:max-h-[92vh] sm:max-w-5xl rounded-none sm:rounded-2xl border border-[var(--cwp-border,#e2e8f0)] bg-[var(--cwp-surface,#ffffff)] text-[var(--cwp-text,#0f172a)] shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-[var(--cwp-border,#e2e8f0)] bg-[var(--cwp-surface-subtle,#f8fafc)] shrink-0">
          <div>
            <h2 id="jbad-title" className="text-base font-semibold">{meta.title}</h2>
            <p className="text-xs text-[var(--cwp-text-muted,#64748b)]">Verified customer, asset, package eligibility, serviceability & live staff availability</p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close dialog" className="cwp-icon-action rounded-lg p-1.5 hover:bg-black/5">
            <AppIcon name="close" size={18} />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto grid grid-cols-1 lg:grid-cols-3 divide-y lg:divide-y-0 lg:divide-x divide-[var(--cwp-border,#e2e8f0)]">
          {/* Left Form Sections A–F */}
          <div className="lg:col-span-2 p-5 space-y-5">
            {/* Section A: Customer */}
            <section className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--cwp-text-muted,#64748b)]">A. Customer</h3>
              {!isJobMode && !customerId ? (
                <div className="space-y-2">
                  <div className="relative">
                    <AppIcon name="search" size={16} className="absolute left-3 top-2.5 text-slate-400" />
                    <input
                      type="text"
                      value={customerSearch}
                      onChange={(e) => setCustomerSearch(e.target.value)}
                      placeholder="Search name, phone, customer ID, or vehicle registration..."
                      aria-label="Search customer"
                      className="cwp-field w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-[var(--cwp-border,#cbd5e1)] bg-[var(--cwp-surface,#fff)]"
                    />
                  </div>
                  {searchingCust && <div className="text-xs text-slate-500 flex items-center gap-1"><AppIcon name="progress_activity" size={13} className="animate-spin" />Searching...</div>}
                  {customerResults.length > 0 && (
                    <div className="border border-[var(--cwp-border,#e2e8f0)] rounded-lg divide-y max-h-48 overflow-y-auto">
                      {customerResults.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onClick={() => handleSelectCustomer(c)}
                          className="w-full text-left px-3 py-2 hover:bg-blue-50/60 flex items-center justify-between gap-2 text-sm"
                        >
                          <div>
                            <div className="font-medium">{c.name}</div>
                            <div className="text-xs text-slate-500">{c.phone || 'No phone'} · {c.customer_code || ''}</div>
                          </div>
                          {c.is_lead && <StatusBadge label="Lead" tone="warning" />}
                          {c.is_active === false && <StatusBadge label="Inactive" tone="danger" />}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              ) : (
                <div className="flex items-center justify-between gap-3 rounded-xl border border-[var(--cwp-border,#e2e8f0)] p-3 bg-[var(--cwp-surface-subtle,#f8fafc)]">
                  <div>
                    <div className="font-semibold text-sm">{context?.customer?.name || initialJob?.customer_name || 'Loading customer...'}</div>
                    <div className="text-xs text-slate-500">
                      {context?.customer?.phone || initialJob?.customer_phone || ''}
                      {context?.customer?.customer_code ? ` · ${context.customer.customer_code}` : ''}
                      {context ? ` · ${(context.vehicles || []).length} vehicle(s), ${(context.solarInstallations || []).length} solar site(s)` : ''}
                    </div>
                  </div>
                  {!isJobMode && (
                    <Button variant="secondary" size="sm" onClick={() => { setCustomerId(''); setContext(null); setVehicleId(''); setSolarId(''); setLocationId(''); setConsumableId(''); }}>
                      Change
                    </Button>
                  )}
                </div>
              )}
              {ctxError && <div role="alert" className="text-xs text-red-600">{ctxError}</div>}
              {loadingCtx && <div className="text-xs text-slate-500 flex items-center gap-1"><AppIcon name="progress_activity" size={13} className="animate-spin" />Loading assets, packages & addresses...</div>}
            </section>

            {/* Section B: Asset */}
            {customerId && (
              <section className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--cwp-text-muted,#64748b)]">B. Asset</h3>
                {!isJobMode && (
                  <div className="flex gap-2">
                    <button type="button" onClick={() => { setAssetType('vehicle'); setSolarId(''); setConsumableId(''); }} className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border ${assetType === 'vehicle' ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-[var(--cwp-border,#e2e8f0)]'}`}>
                      <AppIcon name="directions_car" size={14} /> Vehicle ({(context?.vehicles || []).length})
                    </button>
                    <button type="button" onClick={() => { setAssetType('solar'); setVehicleId(''); setConsumableId(''); }} className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border ${assetType === 'solar' ? 'border-amber-600 bg-amber-50 text-amber-800' : 'border-[var(--cwp-border,#e2e8f0)]'}`}>
                      <AppIcon name="solar_power" size={14} /> Solar ({(context?.solarInstallations || []).length})
                    </button>
                  </div>
                )}
                {isJobMode ? (
                  <div className="rounded-lg border border-[var(--cwp-border,#e2e8f0)] p-3 text-sm bg-[var(--cwp-surface-subtle,#f8fafc)]">
                    {[initialJob?.registration_no, initialJob?.car_model, initialJob?.car_color].filter(Boolean).join(' · ') || (initialJob?.panel_count ? `${initialJob.panel_count} solar panels` : 'Linked job asset')}
                  </div>
                ) : assetType === 'vehicle' ? (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {(context?.vehicles || []).map((v) => {
                      const ents = (context?.entitlements || []).filter((e) => String(e.vehicle_id) === String(v.id));
                      const active = String(vehicleId) === String(v.id);
                      return (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() => { setVehicleId(v.id); setConsumableId(''); if (v.location_id && !locationId) setLocationId(v.location_id); }}
                          className={`text-left rounded-xl border p-3 text-xs space-y-1 transition ${active ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600' : 'border-[var(--cwp-border,#e2e8f0)] hover:border-blue-300'}`}
                        >
                          <div className="font-semibold text-sm flex items-center justify-between gap-2">
                            <span>{v.brand_or_model || v.car_model || 'Vehicle'}</span>
                            <span className="font-mono text-[11px] text-slate-600">{v.registration_no}</span>
                          </div>
                          <div className="text-slate-500">{v.seater_type === '5_plus_seater' ? '5+ Seater' : v.seater_type === '5_seater' ? '5 Seater' : 'Seater unconfirmed'}{v.car_color ? ` · ${v.car_color}` : ''}</div>
                          <div className="pt-0.5">
                            {ents.length > 0 ? ents.map((e) => (
                              <div key={e.consumable_id} className="text-[11px] text-emerald-700 font-medium">{e.package_name || e.service_name} — {e.available_qty} available</div>
                            )) : <div className="text-[11px] text-slate-500">No active package — eligible for paid service</div>}
                          </div>
                        </button>
                      );
                    })}
                    {context && (context.vehicles || []).length === 0 && <div className="text-xs text-slate-500">No vehicles registered for this customer.</div>}
                  </div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                    {(context?.solarInstallations || []).map((s) => {
                      const ents = (context?.entitlements || []).filter((e) => String(e.solar_id) === String(s.id));
                      const active = String(solarId) === String(s.id);
                      return (
                        <button
                          key={s.id}
                          type="button"
                          onClick={() => { setSolarId(s.id); setConsumableId(''); if (s.location_id && !locationId) setLocationId(s.location_id); }}
                          className={`text-left rounded-xl border p-3 text-xs space-y-1 transition ${active ? 'border-amber-600 bg-amber-50/70 ring-1 ring-amber-600' : 'border-[var(--cwp-border,#e2e8f0)] hover:border-amber-300'}`}
                        >
                          <div className="font-semibold text-sm">{s.site_label || 'Solar Site'}</div>
                          <div className="text-slate-500">{formatSolarPanelsLabel(s)}{s.kw_load ? ` · ${s.kw_load} kW` : ''}</div>
                          {ents.length > 0 ? ents.map((e) => (
                            <div key={e.consumable_id} className="text-[11px] text-emerald-700 font-medium">{e.package_name || e.service_name} — {e.available_qty} visits available</div>
                          )) : <div className="text-[11px] text-slate-500">No active AMC — eligible for paid solar service</div>}
                        </button>
                      );
                    })}
                    {context && (context.solarInstallations || []).length === 0 && <div className="text-xs text-slate-500">No solar installations registered.</div>}
                  </div>
                )}
              </section>
            )}

            {/* Section C: Service & Commercial Eligibility */}
            {customerId && !isJobMode && (
              <section className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--cwp-text-muted,#64748b)]">C. Service & Commercial Basis</h3>
                <div className="flex flex-wrap gap-2">
                  <button type="button" onClick={() => setCommercialMode('existing_entitlement')} className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${commercialMode === 'existing_entitlement' ? 'border-emerald-600 bg-emerald-50 text-emerald-800' : 'border-[var(--cwp-border,#e2e8f0)]'}`}>
                    <AppIcon name="inventory_2" size={14} className="inline mr-1" />Use Existing Package ({activeAssetEntitlements.length})
                  </button>
                  <button type="button" onClick={() => { setCommercialMode('one_time_paid'); setConsumableId(''); }} className={`px-3 py-1.5 rounded-lg text-xs font-medium border ${commercialMode === 'one_time_paid' ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-[var(--cwp-border,#e2e8f0)]'}`}>
                    New One-Time Paid Service
                  </button>
                </div>

                {commercialMode === 'existing_entitlement' ? (
                  <div className="space-y-2">
                    {activeAssetEntitlements.length === 0 ? (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                        No package benefit applies to this specific asset. Benefits belonging to other vehicles cannot be used here — switch to "New One-Time Paid Service" if needed.
                      </div>
                    ) : activeAssetEntitlements.map((e) => (
                      <button
                        key={e.consumable_id}
                        type="button"
                        onClick={() => { setConsumableId(e.consumable_id); setServiceId(e.service_id || serviceId); }}
                        className={`w-full text-left rounded-xl border p-3 text-xs ${String(consumableId) === String(e.consumable_id) ? 'border-emerald-600 bg-emerald-50/70' : 'border-[var(--cwp-border,#e2e8f0)]'}`}
                      >
                        <div className="font-semibold text-sm">{e.service_name || e.package_name}</div>
                        <div className="text-slate-600 mt-1 flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums">
                          <span>Purchased: <strong>{e.total_qty}</strong></span>
                          <span>Consumed: <strong>{e.consumed_qty}</strong></span>
                          <span>Reserved: <strong>{e.reserved_qty}</strong></span>
                          <span className="text-emerald-700">Available: <strong>{e.available_qty}</strong></span>
                          <span>Unconsumed: <strong>{e.remaining_unconsumed_qty}</strong></span>
                          {e.valid_until && <span>Valid until: {formatIstDateDisplay(e.valid_until)}</span>}
                        </div>
                      </button>
                    ))}
                  </div>
                ) : (
                  <div className="space-y-1">
                    <label htmlFor="jbad-service" className="text-xs font-medium">Select Service</label>
                    <select
                      id="jbad-service"
                      value={serviceId}
                      onChange={(e) => { setServiceId(e.target.value); setScheduledTime(''); }}
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--cwp-border,#cbd5e1)] bg-[var(--cwp-surface,#fff)]"
                    >
                      <option value="">— Choose a service —</option>
                      {filteredServices.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name}{s.duration_minutes ? ` (${s.duration_minutes} min)` : ' (Duration not configured)'}
                        </option>
                      ))}
                    </select>
                    {validation?.commercial && (
                      <div className="text-xs text-slate-600 pt-1">
                        Authoritative price: <strong>₹{validation.commercial.totalAmount}</strong> · {validation.commercial.basisLabel}
                      </div>
                    )}
                  </div>
                )}
              </section>
            )}

            {/* Section D: Service Address */}
            {customerId && !isJobMode && (
              <section className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--cwp-text-muted,#64748b)]">D. Service Address</h3>
                  {loadingSvcbl && <span className="text-[11px] text-slate-500">Checking serviceability...</span>}
                  {badge && <StatusBadge label={badge.label} tone={badge.tone} />}
                </div>
                <div className="space-y-2">
                  {(context?.locations || []).filter((l) => l.is_active !== false).map((l) => {
                    const active = String(locationId) === String(l.id);
                    return (
                      <button
                        key={l.id}
                        type="button"
                        onClick={() => setLocationId(l.id)}
                        className={`w-full text-left rounded-xl border p-3 text-xs space-y-0.5 ${active ? 'border-blue-600 bg-blue-50/70' : 'border-[var(--cwp-border,#e2e8f0)] hover:border-blue-300'}`}
                      >
                        <div className="font-semibold text-sm flex items-center gap-1.5">
                          <AppIcon name="location_on" size={14} className="text-slate-500" />
                          <span>{l.label || l.location_name || 'Address'}</span>
                          {l.needsAddressReview && <StatusBadge label="Needs Review" tone="warning" />}
                          {l.latitude == null && <span className="text-[10px] text-amber-700 font-normal">(No GPS pin)</span>}
                        </div>
                        <div className="text-slate-600">{l.address_text || l.house_unit_details || 'Address details incomplete'}</div>
                        {(l.city_name || l.zone_name) && <div className="text-slate-500">{[l.zone_name, l.city_name].filter(Boolean).join(', ')}</div>}
                      </button>
                    );
                  })}
                  {serviceability?.reasons?.length > 0 && (
                    <div className={`rounded-lg p-2.5 text-xs ${serviceability.blocking ? 'bg-red-50 text-red-800 border border-red-200' : 'bg-amber-50 text-amber-900 border border-amber-200'}`}>
                      {serviceability.reasons.join(' ')}
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* Section E: Appointment Date & Time */}
            {customerId && (
              <section className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--cwp-text-muted,#64748b)]">E. Appointment Date & Time (IST)</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="jbad-date" className="text-xs font-medium flex items-center gap-1"><AppIcon name="calendar_today" size={14} />Date</label>
                    <input id="jbad-date" type="date" value={scheduledDate} onChange={(e) => { setScheduledDate(e.target.value); setScheduledTime(''); }} className="cwp-field mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[var(--cwp-border,#cbd5e1)] bg-[var(--cwp-surface,#fff)]" />
                  </div>
                  <div>
                    <label htmlFor="jbad-time" className="text-xs font-medium flex items-center gap-1"><AppIcon name="schedule" size={14} />Time Slot</label>
                    {loadingSlots ? (
                      <div className="mt-2 text-xs text-slate-500">Loading slots...</div>
                    ) : slotsData?.slots?.length > 0 ? (
                      <select id="jbad-time" value={scheduledTime} onChange={(e) => setScheduledTime(e.target.value)} className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[var(--cwp-border,#cbd5e1)] bg-[var(--cwp-surface,#fff)]">
                        <option value="">— Select time slot —</option>
                        {slotsData.slots.map((sl) => (
                          <option key={sl.time} value={sl.time} disabled={!sl.available}>
                            {formatIstTime(sl.time, { includeSeconds: false })}{sl.available ? '' : ` (Unavailable${sl.reason ? `: ${sl.reason}` : ''})`}
                          </option>
                        ))}
                      </select>
                    ) : (
                      <input id="jbad-time" type="time" value={scheduledTime} onChange={(e) => setScheduledTime(e.target.value)} className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[var(--cwp-border,#cbd5e1)] bg-[var(--cwp-surface,#fff)]" />
                    )}
                  </div>
                </div>
                {slotsData?.warning && <div className="text-xs text-amber-700">{slotsData.warning}</div>}
              </section>
            )}

            {/* Section F: Staff Availability */}
            {customerId && mode !== 'reschedule_job' && (
              <section className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--cwp-text-muted,#64748b)]">F. Staff Selection</h3>
                  {staffData && <span className="text-[11px] text-slate-500">{staffData.availableCount} available · {staffData.unavailableCount} unavailable</span>}
                </div>
                {loadingStaff ? (
                  <div className="text-xs text-slate-500 flex items-center gap-1"><AppIcon name="progress_activity" size={13} className="animate-spin" />Checking live staff schedules, leave & DCC routes...</div>
                ) : (
                  <div className="max-h-56 overflow-y-auto space-y-1.5 pr-1">
                    {(staffData?.staff || []).map((st) => {
                      const active = String(staffId) === String(st.staffId);
                      return (
                        <button
                          key={st.staffId}
                          type="button"
                          disabled={!st.available}
                          onClick={() => setStaffId(st.staffId)}
                          className={`w-full text-left rounded-lg border p-2.5 text-xs flex items-start justify-between gap-2 transition ${
                            !st.available
                              ? 'opacity-65 cursor-not-allowed bg-slate-50/70 border-slate-200'
                              : active
                                ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600'
                                : 'border-[var(--cwp-border,#e2e8f0)] hover:border-blue-300'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-sm flex items-center gap-1.5">
                              <AppIcon name="assignment_ind" size={14} className="shrink-0" />
                              <span className="truncate">{st.name}</span>
                              {st.workloadCount > 0 && <span className="text-[10px] font-normal text-slate-500">({st.workloadCount} jobs today)</span>}
                            </div>
                            {st.reasons?.length > 0 && <div className="text-red-700 mt-0.5">{st.reasons[0]}</div>}
                            {st.warnings?.length > 0 && <div className="text-amber-700 mt-0.5">{st.warnings[0]}</div>}
                          </div>
                          <StatusBadge label={st.available ? 'Available' : 'Unavailable'} tone={st.available ? 'success' : 'neutral'} />
                        </button>
                      );
                    })}
                    {staffData && (staffData.staff || []).length === 0 && <div className="text-xs text-slate-500">No active staff match this scope.</div>}
                  </div>
                )}
              </section>
            )}

            {/* Notes / Reason */}
            {mode === 'schedule_entitlement' && (
              <div className="rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/40 px-3 py-2.5 text-xs text-sky-900 dark:text-sky-200 flex items-start gap-2">
                <AppIcon name="verified" size={16} className="shrink-0 mt-0.5 text-sky-600" />
                <div>
                  <p className="font-semibold">Covered by existing package — no duplicate charge</p>
                  <p className="text-[11px] opacity-90">This visit consumes an existing entitlement. No new bill or payment requirement will be created.</p>
                </div>
              </div>
            )}
            {mode === 'new_booking' && serviceId && customerId && (() => {
              const svcPriceMeta = selectedService
                ? resolveItemPricing(selectedService, { kind: 'service', vehicle: selectedVehicle, solar: selectedSolar })
                : null;
              const baseAmt = svcPriceMeta?.status === 'resolved' ? Number(svcPriceMeta.amount || 0) : 0;
              if (baseAmt <= 0) return null;
              return (
                <BookingCheckoutSection
                  value={checkoutState}
                  onChange={setCheckoutState}
                  customerId={customerId}
                  businessUnitId={context?.customer?.business_unit_id || ''}
                  serviceLabel={selectedService?.name || 'One-Time Service'}
                  assetLabel={assetType === 'vehicle' ? (selectedVehicle?.registration_no || '') : (selectedSolar ? formatSolarPanelsLabel(selectedSolar) : '')}
                  baseAmount={baseAmt}
                  addonsTotal={0}
                  docType="standard_service_bill"
                  onContextLoaded={setCheckoutContext}
                />
              );
            })()}
            <section className="space-y-2">
              {(mode === 'reassign_job' || mode === 'reschedule_job') ? (
                <div>
                  <label htmlFor="jbad-reason" className="text-xs font-medium">Reason *</label>
                  <input id="jbad-reason" value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Why is this job being changed?" className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[var(--cwp-border,#cbd5e1)] bg-[var(--cwp-surface,#fff)]" />
                </div>
              ) : (
                <div>
                  <label htmlFor="jbad-notes" className="text-xs font-medium">Instructions / Notes (optional)</label>
                  <textarea id="jbad-notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Access or work instructions for staff..." className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[var(--cwp-border,#cbd5e1)] bg-[var(--cwp-surface,#fff)]" />
                </div>
              )}
            </section>
          </div>

          {/* Right Summary Sidebar — Section G Final Review */}
          <aside className="p-5 bg-[var(--cwp-surface-subtle,#f8fafc)] space-y-4">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--cwp-text-muted,#64748b)]">G. Readiness & Summary</h3>
            <dl className="space-y-2 text-xs">
              <div><dt className="text-slate-500">Customer</dt><dd className="font-medium">{context?.customer?.name || initialJob?.customer_name || '—'}</dd></div>
              <div><dt className="text-slate-500">Asset</dt><dd className="font-medium">{isJobMode ? ([initialJob?.registration_no, initialJob?.car_model].filter(Boolean).join(' · ') || 'Job asset') : assetType === 'vehicle' ? (selectedVehicle ? `${selectedVehicle.brand_or_model || 'Vehicle'} — ${selectedVehicle.registration_no}` : '—') : (selectedSolar ? `${selectedSolar.site_label || 'Solar'} (${formatSolarPanelsLabel(selectedSolar)})` : '—')}</dd></div>
              <div><dt className="text-slate-500">Service</dt><dd className="font-medium">{selectedService?.name || initialJob?.service_name_snapshot || initialJob?.service_name || '—'}</dd></div>
              <div><dt className="text-slate-500">Location</dt><dd className="font-medium">{isJobMode ? (initialJob?.address_snapshot?.addressText || initialJob?.address_text || 'Booked address') : (selectedLocation ? `${selectedLocation.label || 'Address'} — ${selectedLocation.address_text || ''}` : '—')}</dd></div>
              <div><dt className="text-slate-500">Appointment</dt><dd className="font-medium">{formatIstDateDisplay(scheduledDate)}{scheduledTime ? ` · ${formatIstTime(scheduledTime, { includeSeconds: false })} IST` : ''}</dd></div>
              <div><dt className="text-slate-500">Assigned Staff</dt><dd className="font-medium">{selectedStaff?.name || (mode === 'reschedule_job' ? (initialJob?.assigned_staff_name || 'Unchanged') : 'Unassigned')}</dd></div>
            </dl>

            <div className="border-t border-[var(--cwp-border,#e2e8f0)] pt-3 space-y-1.5 text-xs">
              {['Customer verified', 'Asset verified', 'Service selected', 'Address serviceable', 'Staff available'].map((label, idx) => {
                const ok = [
                  Boolean(customerId),
                  Boolean(isJobMode || vehicleId || solarId),
                  Boolean(isJobMode || serviceId || consumableId),
                  Boolean(isJobMode || (locationId && serviceability && !serviceability.blocking)),
                  Boolean(!staffId || selectedStaff?.available),
                ][idx];
                return (
                <div key={label} className="flex items-center gap-2">
                  {ok ? <AppIcon name="check_circle" size={14} className="text-emerald-600 shrink-0" /> : <AppIcon name="cancel" size={14} className="text-slate-400 shrink-0" />}
                  <span className={ok ? 'text-slate-800' : 'text-slate-500'}>{label}</span>
                </div>
                );
              })}
            </div>

            {validation?.blockingErrors?.length > 0 && (
              <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-800 space-y-1">
                <IssueIndicator
                  label={formatIssueCountLabel(validation.blockingErrors.length, 'blocking issue')}
                  tone="danger"
                  icon="error"
                  size="sm"
                />
                {validation.blockingErrors.map((e, i) => <div key={i}>{e.message}</div>)}
              </div>
            )}
            {validation?.warnings?.length > 0 && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900 space-y-1">
                <IssueIndicator
                  label={formatIssueCountLabel(validation.warnings.length, 'warning')}
                  tone="warning"
                  icon="warning"
                  size="sm"
                />
                {validation.warnings.map((w, i) => <div key={i}>{w.message}</div>)}
              </div>
            )}
          </aside>
        </div>

        {/* Sticky Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3 border-t border-[var(--cwp-border,#e2e8f0)] bg-[var(--cwp-surface,#ffffff)] shrink-0">
          <div className="text-xs text-red-600 max-w-md">{submitError}</div>
          <div className="flex items-center gap-2 ml-auto">
            <Button variant="secondary" onClick={onClose} disabled={submitting}>Cancel</Button>
            <Button variant="primary" onClick={handleSubmit} disabled={!canSubmit} loading={submitting}>
              {submitting
                ? 'Processing...'
                : mode === 'new_booking' && selectedService
                  ? getCheckoutConfirmLabel(
                      checkoutState,
                      resolveItemPricing(selectedService, { kind: 'service', vehicle: selectedVehicle, solar: selectedSolar })?.amount || 0,
                      0
                    )
                  : meta.cta}
            </Button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default JobBookingAssignmentDialog;

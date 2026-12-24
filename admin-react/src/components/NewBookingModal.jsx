import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AppIcon, Button, DatePicker, Dialog, Input, Select, StatusBadge, Textarea, useToast } from './ui';
import { restRequest, formatCurrency, extractIstDate, formatIstDate } from '../lib/apiClient';
import { formatIstDateDisplay, formatIstTime } from '../lib/dateTime';
import { isStaffActive, staffMatchesCategory } from '../lib/staffFilters';
import { useAuth } from '../lib/authContext';

function sanitize(raw) {
  if (raw === null || raw === undefined) return '';
  const s = String(raw).trim();
  return !s || /^(undefined|null|\[object\s+object\])$/i.test(s) ? '' : s;
}

function getCustomerRegs(c) {
  const regs = [];
  if (Array.isArray(c?.vehicles)) {
    for (const v of c.vehicles) {
      const reg = sanitize(v?.registration_no || v?.registrationNo);
      if (reg && !regs.includes(reg)) regs.push(reg);
    }
  }
  if (!regs.length) {
    const single = sanitize(c?.vehicle);
    if (single) regs.push(single);
  }
  return regs;
}

function formatCustomerLabel(c) {
  const name = sanitize(c?.customerName || c?.name || c?.full_name) || 'Unnamed Customer';
  const phone = sanitize(c?.phone || c?.customerNumber || c?.customer_phone);
  const regs = getCustomerRegs(c);
  const meta = [phone, regs.join(', ')].filter(Boolean).join(' · ');
  return meta ? `${name} (${meta})` : name;
}

function customerMatches(c, q) {
  const needle = String(q || '').trim().toLowerCase();
  if (!needle) return true;
  const hay = [
    sanitize(c?.customerName || c?.name || c?.full_name),
    sanitize(c?.phone || c?.customerNumber || c?.customer_phone),
    sanitize(c?.customerCode || c?.customer_code),
    ...getCustomerRegs(c),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  return hay.includes(needle);
}

function toMin(hhmm) {
  const m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  return Number(m[1]) * 60 + Number(m[2]);
}

function staffHasConflict(jobs = [], staffId, dateStr, timeStr, durationMin = 60) {
  if (!staffId || !dateStr || !timeStr) return null;
  const reqStart = toMin(timeStr);
  if (reqStart === null) return null;
  const reqEnd = reqStart + Math.max(15, Number(durationMin) || 60);
  for (const j of jobs) {
    if (String(j.assigned_staff_id || '') !== String(staffId)) continue;
    if (['cancelled', 'completed', 'verified'].includes(String(j.status || '').toLowerCase())) continue;
    if (extractIstDate(j.scheduled_date) !== dateStr) continue;
    if (!j.scheduled_time) continue;
    const jStart = toMin(j.scheduled_time);
    if (jStart === null) continue;
    const jEnd = jStart + Math.max(15, Number(j.duration_minutes) || 60);
    if (reqStart < jEnd && reqEnd > jStart) return j;
  }
  return null;
}

/**
 * Redesigned New Booking Modal separating:
 *   Flow A: New Package / Subscription (incl. Solar AMC)
 *   Flow B: One-Time Service Booking (date, real slot availability, eligible staff)
 *   Plus helper shortcut to schedule against an already-active package/AMC.
 */
export function NewBookingModal({
  open,
  onClose,
  initialFlow = '', // '' | 'package' | 'one_time'
  initialCustomerId = '',
  initialDate = '',
  initialTime = '',
  initialStaffId = '',
  packages = [],
  services = [],
  staffList = [],
  existingJobs = [],
  existingBookings = [],
  leaveRequests = [],
  onOpenExistingBooking = null,
}) {
  const { hasPermission } = useAuth();
  const queryClient = useQueryClient();
  const toast = useToast();
  const canReadCustomers = hasPermission('crm.customers.read');

  const [flow, setFlow] = useState(initialFlow || '');
  const [customerSearch, setCustomerSearch] = useState('');
  const [error, setError] = useState('');
  const [solarQuotePreview, setSolarQuotePreview] = useState(null);
  const [solarQuoteError, setSolarQuoteError] = useState('');
  const [addingSolarSite, setAddingSolarSite] = useState(false);
  const [newSolarSiteForm, setNewSolarSiteForm] = useState({ siteLabel: '', panelCount: '', kwLoad: '' });

  const [form, setForm] = useState({
    customerId: '',
    assetType: 'vehicle',
    vehicleId: '',
    solarId: '',
    locationId: '',
    packageId: '',
    serviceId: '',
    frequency: 'monthly',
    assignedDccStaffId: '',
    startDate: formatIstDate(),
    scheduledTime: '',
    assignedStaffId: '',
    notes: '',
    // Solar AMC
    solarBookingMode: 'new_purchase',
    solarContractId: '',
    solarPlanTarget: '',
    solarVisitsCount: '1',
    solarFrequency: 'quarterly',
    solarCustomDates: '',
  });

  useEffect(() => {
    if (!open) return;
    setFlow(initialFlow || '');
    setCustomerSearch('');
    setError('');
    setSolarQuotePreview(null);
    setSolarQuoteError('');
    setAddingSolarSite(false);
    setForm({
      customerId: initialCustomerId || '',
      assetType: 'vehicle',
      vehicleId: '',
      solarId: '',
      locationId: '',
      packageId: '',
      serviceId: '',
      frequency: initialFlow === 'one_time' ? 'one_time' : 'monthly',
      assignedDccStaffId: '',
      startDate: initialDate || formatIstDate(),
      scheduledTime: initialTime || '',
      assignedStaffId: initialStaffId || '',
      notes: '',
      solarBookingMode: 'new_purchase',
      solarContractId: '',
      solarPlanTarget: '',
      solarVisitsCount: '1',
      solarFrequency: 'quarterly',
      solarCustomDates: '',
    });
  }, [open, initialFlow, initialCustomerId, initialDate, initialTime, initialStaffId]);

  const customersQuery = useQuery({
    queryKey: ['customers', 'booking-picker'],
    queryFn: () => restRequest('/api/v1/crm/customers?limit=200'),
    enabled: Boolean(open && canReadCustomers),
    staleTime: 60_000,
  });

  const profileQuery = useQuery({
    queryKey: ['customer-profile', form.customerId],
    queryFn: () => restRequest(`/api/v1/crm/customers/${encodeURIComponent(form.customerId)}/profile`),
    enabled: Boolean(open && canReadCustomers && form.customerId),
    staleTime: 20_000,
  });

  const solarContractsQuery = useQuery({
    queryKey: ['customer-solar-contracts', form.customerId],
    queryFn: () => restRequest(`/api/v1/contracts?contractType=solar_amc&customerId=${encodeURIComponent(form.customerId)}`),
    enabled: Boolean(open && form.assetType === 'solar' && form.customerId),
  });

  const oneTimeSlotsQuery = useQuery({
    queryKey: ['onetime-slots', form.serviceId, form.startDate],
    queryFn: () =>
      restRequest(
        `/api/v1/bookings/slots?date=${encodeURIComponent(form.startDate)}&serviceId=${encodeURIComponent(form.serviceId)}`
      ),
    enabled: Boolean(open && flow === 'one_time' && form.assetType === 'vehicle' && form.serviceId && form.startDate),
    staleTime: 15_000,
  });

  const customers = useMemo(() => {
    const raw = customersQuery.data;
    return Array.isArray(raw) ? raw : (raw?.customers || []);
  }, [customersQuery.data]);

  const filteredCustomers = useMemo(() => {
    const matched = customers.filter((c) => customerMatches(c, customerSearch));
    if (form.customerId && !matched.some((c) => String(c.id) === String(form.customerId))) {
      const sel = customers.find((c) => String(c.id) === String(form.customerId));
      if (sel) matched.unshift(sel);
    }
    return matched;
  }, [customers, customerSearch, form.customerId]);

  const profile = profileQuery.data?.profile || null;
  const vehicles = profile?.vehicles || [];
  const solars = profile?.solarInstallations || [];
  const addresses = profile?.addresses || [];

  // Duplicate active package detection for selected customer + vehicle
  const activeMatchingBookings = useMemo(() => {
    if (!form.customerId) return [];
    return existingBookings.filter((b) => {
      if (String(b.customer_id) !== String(form.customerId)) return false;
      if (String(b.status || '').toLowerCase() !== 'active') return false;
      if (form.assetType === 'vehicle' && form.vehicleId && String(b.vehicle_id) !== String(form.vehicleId)) return false;
      if (form.assetType === 'solar' && form.solarId && String(b.solar_id) !== String(form.solarId)) return false;
      return true;
    });
  }, [existingBookings, form.customerId, form.assetType, form.vehicleId, form.solarId]);

  const vehiclePackages = useMemo(
    () =>
      packages.filter((p) => {
        if (p.is_active === false || p.status === 'retired') return false;
        const items = Array.isArray(p.items) ? p.items : [];
        const hasSolar = Boolean(
          p.includes_solar ||
            p.asset_type === 'solar' ||
            p.category === 'solar' ||
            items.some((it) => it.service_category === 'solar' || it.category === 'solar') ||
            /\bsolar\b/i.test(p.name || '')
        );
        return !hasSolar;
      }),
    [packages]
  );

  const oneTimeServices = useMemo(
    () => services.filter((s) => s.is_active !== false && s.category !== 'dcc' && s.category !== 'solar'),
    [services]
  );

  const publishedSolarOptions = useMemo(() => {
    const out = [];
    for (const p of packages) {
      if (p.is_active === false || p.status === 'retired') continue;
      const isSolarPkg = Boolean(
        p.includes_solar ||
          p.asset_type === 'solar' ||
          p.category === 'solar' ||
          /\bsolar\b/i.test(p.name || '') ||
          (Array.isArray(p.versions) && p.versions.some((v) => v?.pricing_json?.assetType === 'solar'))
      );
      if (!isSolarPkg) continue;
      const pubVer = (p.versions || []).find((v) => v.status === 'published');
      if (pubVer) {
        const cfg = pubVer.pricing_json?.planConfig || {};
        out.push({
          value: `package:${pubVer.id}`,
          label: `${p.name} (v${pubVer.version_number || 1} · ${cfg.validity_days || pubVer.validity_days || 365}d)`,
          cfg,
          validityDays: Number(cfg.validity_days || pubVer.validity_days || 365),
        });
      }
    }
    for (const s of services) {
      if (s.is_active === false || s.category !== 'solar') continue;
      const pubVer = (s.versions || []).find((v) => v.status === 'published');
      if (pubVer) {
        const cfg = pubVer.config_json || {};
        out.push({
          value: `service:${pubVer.id}`,
          label: `${s.name} — One-Time (v${pubVer.version_number || 1})`,
          cfg,
          validityDays: Number(cfg.validity_days || 30),
        });
      }
    }
    return out;
  }, [packages, services]);

  const selectedPackage = vehiclePackages.find((p) => String(p.id) === String(form.packageId)) || null;
  const selectedService = oneTimeServices.find((s) => String(s.id) === String(form.serviceId)) || null;
  const selectedVehicle = vehicles.find((v) => String(v.id) === String(form.vehicleId)) || null;

  const packageEndDate = useMemo(() => {
    if (!selectedPackage || !form.startDate) return null;
    const days = Number(selectedPackage.validity_days || 30);
    return new Date(Date.parse(`${form.startDate}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
  }, [selectedPackage, form.startDate]);

  const packagePriceDisplay = useMemo(() => {
    if (!selectedPackage) return null;
    if (selectedVehicle?.seater_type === '5_plus_seater' && selectedPackage.price_5_plus_seater != null) {
      return Number(selectedPackage.price_5_plus_seater);
    }
    if (selectedPackage.price_5_seater != null) return Number(selectedPackage.price_5_seater);
    return null;
  }, [selectedPackage, selectedVehicle]);

  const servicePriceDisplay = useMemo(() => {
    if (!selectedService) return null;
    if (selectedVehicle?.seater_type === '5_plus_seater' && selectedService.price_5_plus_seater != null) {
      return Number(selectedService.price_5_plus_seater);
    }
    if (selectedService.price_5_seater != null) return Number(selectedService.price_5_seater);
    return null;
  }, [selectedService, selectedVehicle]);

  const packageHasDcc = useMemo(() => {
    if (!selectedPackage) return false;
    return Boolean(
      selectedPackage.items?.some((it) => it.service_category === 'dcc' || it.category === 'dcc') ||
        /dcc|daily car cleaning/i.test(selectedPackage.name || '')
    );
  }, [selectedPackage]);

  const dccStaffOptions = useMemo(
    () => [
      { value: '', label: 'Assign later in Route Planning' },
      ...staffList
        .filter((s) => staffMatchesCategory(s, 'dcc'))
        .map((s) => ({ value: s.id, label: `${s.name || s.staff_name}${s.staff_code ? ` (${s.staff_code})` : ''}` })),
    ],
    [staffList]
  );

  const eligibleOneTimeStaff = useMemo(() => {
    if (!selectedService) return [];
    const cat = String(selectedService.category || '').toLowerCase();
    const normCat = cat === 'car_washing' ? 'car_wash' : cat.includes('detail') ? 'detailing' : cat;
    const dur = Number(selectedService.duration_minutes || 60);
    return staffList
      .filter((s) => isStaffActive(s) && staffMatchesCategory(s, normCat))
      .map((s) => {
        const onLeave = leaveRequests.some((lr) => {
          if (String(lr.status || '').toLowerCase() !== 'approved') return false;
          if (String(lr.staff_id || lr.staffId) !== String(s.id)) return false;
          const sd = extractIstDate(lr.start_date || lr.startDate);
          const ed = extractIstDate(lr.end_date || lr.endDate) || sd;
          return Boolean(sd && form.startDate >= sd && form.startDate <= ed);
        });
        const conflict = form.scheduledTime
          ? staffHasConflict(existingJobs, s.id, form.startDate, form.scheduledTime, dur)
          : null;
        return { staff: s, onLeave, conflict };
      });
  }, [staffList, selectedService, leaveRequests, existingJobs, form.startDate, form.scheduledTime]);

  const addSolarSiteMutation = useMutation({
    mutationFn: (body) => restRequest('/api/v1/crm/solar-installations', { method: 'POST', body }),
    onSuccess: (res) => {
      toast.success('Solar installation added.');
      setAddingSolarSite(false);
      setNewSolarSiteForm({ siteLabel: '', panelCount: '', kwLoad: '' });
      queryClient.invalidateQueries({ queryKey: ['customer-profile', form.customerId] });
      const newId = res?.solarInstallation?.id;
      if (newId) setForm((f) => ({ ...f, solarId: newId }));
    },
    onError: (err) => toast.error(err?.message || 'Failed to add solar installation'),
  });

  const packageBookingMutation = useMutation({
    mutationFn: (body) => restRequest('/api/v1/bookings/legacy-create', { method: 'POST', body }),
    onSuccess: () => {
      toast.success('Package booking created successfully.');
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['unassigned-dcc-vehicles'] });
      onClose?.();
    },
    onError: (err) => {
      const msg = err?.message || 'Failed to create package booking.';
      setError(msg);
      toast.error(msg);
    },
  });

  const oneTimeBookingMutation = useMutation({
    mutationFn: async (params) => {
      // Create authoritative catalogue booking + linked service appointment
      const bookingRes = await restRequest('/api/v1/bookings/legacy-create', {
        method: 'POST',
        body: {
          customerId: params.customerId,
          assetType: 'vehicle',
          vehicleId: params.vehicleId,
          locationId: params.locationId,
          serviceId: params.serviceId,
          frequency: 'one_time',
          validityDays: 30,
          startDate: params.scheduledDate,
          notes: params.notes || undefined,
        },
      });
      const bookingId = bookingRes?.booking?.id;
      if (bookingId) {
        try {
          await restRequest('/api/v1/bookings/service-jobs', {
            method: 'POST',
            body: {
              customerId: params.customerId,
              bookingId,
              serviceCategory: params.serviceCategory,
              serviceId: params.serviceId,
              vehicleId: params.vehicleId,
              locationId: params.locationId,
              scheduledDate: params.scheduledDate,
              scheduledTime: params.scheduledTime || undefined,
              staffId: params.staffId || undefined,
              notes: params.notes || undefined,
            },
          });
        } catch (jobErr) {
          toast.error(`Booking created, but appointment scheduling failed: ${jobErr.message}. Schedule it from the booking drawer.`);
          return bookingRes;
        }
      }
      return bookingRes;
    },
    onSuccess: () => {
      toast.success('One-time service booked & scheduled.');
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['special-jobs'] });
      queryClient.invalidateQueries({ queryKey: ['booking-slots'] });
      onClose?.();
    },
    onError: (err) => {
      const msg = err?.message || 'Failed to book one-time service.';
      setError(msg);
      toast.error(msg);
    },
  });

  const solarBookingMutation = useMutation({
    mutationFn: async (params) => {
      if (params.solarBookingMode === 'existing_amc') {
        return restRequest(`/api/v1/contracts/${encodeURIComponent(params.solarContractId)}/solar-book-visit`, {
          method: 'POST',
          body: { scheduledDate: params.startDate, notes: params.notes || undefined },
        });
      }
      const quoteRes = await restRequest('/api/v1/catalogue/pricing/quote', {
        method: 'POST',
        body: {
          ...(params.targetKind === 'package'
            ? { packageVersionId: params.versionId }
            : { serviceVersionId: params.versionId }),
          customerId: params.customerId,
          solarInstallationId: params.solarId,
          visitCount: Number(params.visitsCount || 1),
          saveQuote: true,
        },
      });
      const savedQuoteId = quoteRes?.savedQuote?.id;
      if (!savedQuoteId) throw new Error('Failed to save Solar quote.');
      const contractRes = await restRequest('/api/v1/contracts/solar/from-quote', {
        method: 'POST',
        body: {
          quoteId: savedQuoteId,
          startDate: params.startDate,
          serviceFrequency: params.frequency,
          billingModel: 'advance',
        },
      });
      const contractId = contractRes?.contract?.id;
      if (!contractId) throw new Error('Failed to create Solar contract.');
      const customDatesList = params.frequency === 'custom' && params.customDates
        ? String(params.customDates).split(',').map((d) => d.trim()).filter(Boolean)
        : null;
      return restRequest(`/api/v1/contracts/${encodeURIComponent(contractId)}/solar-activate`, {
        method: 'POST',
        body: {
          issueAdvanceInvoice: true,
          ...(customDatesList?.length ? { customVisitDates: customDatesList } : {}),
        },
      });
    },
    onSuccess: () => {
      toast.success(
        form.solarBookingMode === 'existing_amc'
          ? 'Visit scheduled against active Solar AMC contract.'
          : 'Solar contract created, entitlements issued & visits scheduled.'
      );
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['solarContracts'] });
      queryClient.invalidateQueries({ queryKey: ['solarVisits'] });
      onClose?.();
    },
    onError: (err) => {
      const msg = err?.message || 'Failed to complete Solar booking.';
      setError(msg);
      toast.error(msg);
    },
  });

  const isBusy =
    packageBookingMutation.isPending ||
    oneTimeBookingMutation.isPending ||
    solarBookingMutation.isPending;

  const handleSubmit = (e) => {
    e.preventDefault();
    setError('');
    if (!form.customerId) return setError('Please select a customer.');
    if (!form.locationId) return setError('Please select a service location.');

    if (form.assetType === 'solar') {
      if (!form.solarId) return setError('Select a solar installation.');
      if (form.solarBookingMode === 'existing_amc') {
        if (!form.solarContractId) return setError('Select an active Solar AMC contract.');
        solarBookingMutation.mutate({
          solarBookingMode: 'existing_amc',
          solarContractId: form.solarContractId,
          startDate: form.startDate || formatIstDate(),
          notes: form.notes,
        });
        return;
      }
      if (!form.solarPlanTarget) return setError('Select a published Solar plan or service.');
      const [targetKind, versionId] = String(form.solarPlanTarget).split(':');
      solarBookingMutation.mutate({
        solarBookingMode: 'new_purchase',
        targetKind,
        versionId,
        customerId: form.customerId,
        solarId: form.solarId,
        visitsCount: form.solarVisitsCount || '1',
        frequency: form.solarFrequency || 'quarterly',
        customDates: form.solarCustomDates || '',
        startDate: form.startDate || formatIstDate(),
      });
      return;
    }

    if (!form.vehicleId) return setError('Please select a vehicle.');

    if (flow === 'package') {
      if (!form.packageId) return setError('Please select a package from the catalogue.');
      packageBookingMutation.mutate({
        customerId: form.customerId,
        assetType: 'vehicle',
        vehicleId: form.vehicleId,
        locationId: form.locationId,
        packageId: form.packageId,
        frequency: selectedPackage?.items?.[0]?.frequency || form.frequency || undefined,
        validityDays: Number(selectedPackage?.validity_days || 30),
        assignedDccStaffId: packageHasDcc && form.assignedDccStaffId ? form.assignedDccStaffId : undefined,
        startDate: form.startDate || formatIstDate(),
        notes: form.notes || undefined,
      });
      return;
    }

    if (flow === 'one_time') {
      if (!form.serviceId) return setError('Please select a service.');
      const rawCat = String(selectedService?.category || '').toLowerCase();
      const serviceCategory = rawCat.includes('detail') ? 'detailing' : 'car_wash';
      oneTimeBookingMutation.mutate({
        customerId: form.customerId,
        vehicleId: form.vehicleId,
        locationId: form.locationId,
        serviceId: form.serviceId,
        serviceCategory,
        scheduledDate: form.startDate || formatIstDate(),
        scheduledTime: form.scheduledTime || null,
        staffId: form.assignedStaffId || null,
        notes: form.notes || undefined,
      });
    }
  };

  const activeSolarContracts = (solarContractsQuery.data?.contracts || []).filter(
    (c) => ['active', 'visits_due'].includes(c.status) && Number(c.remaining_visits ?? c.planned_visits ?? 1) > 0
  );

  return (
    <Dialog
      open={open}
      onClose={() => !isBusy && onClose?.()}
      title={
        !flow
          ? 'New Booking'
          : flow === 'package'
            ? 'New Package / Subscription'
            : 'Book One-Time Service'
      }
      subtitle={
        !flow
          ? 'Choose whether you are selling a new package/plan or scheduling a single service visit.'
          : flow === 'package'
            ? 'Server-authoritative catalogue pricing and validity are applied automatically.'
            : 'Select a service, date, real available slot, and optional eligible staff member.'
      }
      size="lg"
      footer={
        flow ? (
          <div className="flex items-center justify-between w-full gap-2">
            <Button variant="ghost" icon="arrow_back" onClick={() => setFlow('')} disabled={isBusy}>
              Change Type
            </Button>
            <div className="flex items-center gap-2">
              <Button variant="secondary" onClick={onClose} disabled={isBusy}>
                Cancel
              </Button>
              <Button
                type="submit"
                form="new-booking-wizard-form"
                variant="primary"
                loading={isBusy}
              >
                {form.assetType === 'solar'
                  ? form.solarBookingMode === 'existing_amc'
                    ? 'Schedule AMC Visit'
                    : 'Confirm Solar Purchase'
                  : flow === 'package'
                    ? 'Create Package Booking'
                    : 'Confirm One-Time Booking'}
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
        )
      }
    >
      {/* STEP 0: Explicit Booking-Type Selection */}
      {!flow ? (
        <div className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => setFlow('package')}
              className="text-left rounded-2xl border-2 border-slate-200 hover:border-blue-500 bg-white hover:bg-blue-50/40 p-4 transition-all cursor-pointer space-y-2"
            >
              <div className="w-10 h-10 rounded-xl bg-blue-50 text-blue-700 flex items-center justify-center">
                <AppIcon name="inventory_2" size={22} />
              </div>
              <div>
                <p className="text-sm font-bold text-slate-900">New Package / Subscription</p>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Sell a recurring Daily Cleaning (DCC) plan, monthly wash combo, or Solar AMC contract with catalogue validity and entitlements.
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setFlow('one_time');
                setForm((f) => ({ ...f, frequency: 'one_time', assetType: 'vehicle' }));
              }}
              className="text-left rounded-2xl border-2 border-slate-200 hover:border-emerald-500 bg-white hover:bg-emerald-50/40 p-4 transition-all cursor-pointer space-y-2"
            >
              <div className="w-10 h-10 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center">
                <AppIcon name="event_available" size={22} />
              </div>
              <div>
                <p className="text-sm font-bold text-slate-900">One-Time Service Booking</p>
                <p className="text-xs text-slate-600 mt-1 leading-relaxed">
                  Book a single Car Wash, Foam Wash, or Detailing appointment by choosing an operational date, available slot, and eligible staff.
                </p>
              </div>
            </button>
          </div>

          <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 flex items-start gap-2.5 text-xs text-amber-950">
            <AppIcon name="info" size={18} className="shrink-0 mt-0.5 text-amber-700" />
            <div>
              <p className="font-semibold">Already have an active package or AMC?</p>
              <p className="mt-0.5 text-amber-900/90">
                Do not sell a duplicate package just to schedule a visit. Close this modal, click the customer&apos;s active booking in the <strong>Bookings</strong> list, and click <strong>Schedule Visit</strong> — or pick Solar → <em>Visit Against Existing AMC</em> inside Package flow.
              </p>
            </div>
          </div>
        </div>
      ) : (
        <form id="new-booking-wizard-form" onSubmit={handleSubmit} className="space-y-3.5 text-sm">
          {error ? (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
              {error}
            </div>
          ) : null}

          {/* 1. Customer Selection */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Search Customer"
              placeholder="Name, phone, or vehicle reg…"
              leadingIcon="search"
              value={customerSearch}
              onChange={(e) => setCustomerSearch(e.target.value)}
            />
            <Select
              label="Customer"
              required
              value={form.customerId}
              options={[
                {
                  value: '',
                  label: customersQuery.isLoading ? 'Loading customers…' : `Select customer (${filteredCustomers.length})`,
                },
                ...filteredCustomers.map((c) => ({ value: c.id, label: formatCustomerLabel(c) })),
              ]}
              onChange={(e) =>
                setForm((f) => ({ ...f, customerId: e.target.value, vehicleId: '', solarId: '', locationId: '' }))
              }
            />
          </div>

          {/* 2. Asset Type (only Package flow needs Solar AMC vs Vehicle choice) */}
          {flow === 'package' ? (
            <div className="grid grid-cols-2 gap-3">
              <Select
                label="Asset Type"
                value={form.assetType}
                options={[
                  { value: 'vehicle', label: 'Vehicle (Car / SUV)' },
                  { value: 'solar', label: 'Solar Installation' },
                ]}
                onChange={(e) => {
                  const nextAsset = e.target.value;
                  setSolarQuotePreview(null);
                  setSolarQuoteError('');
                  setForm((f) => ({
                    ...f,
                    assetType: nextAsset,
                    vehicleId: '',
                    solarId: '',
                    packageId: '',
                    solarPlanTarget: '',
                    solarContractId: '',
                  }));
                }}
              />
              {form.assetType === 'solar' ? (
                <Select
                  label="Solar Action"
                  value={form.solarBookingMode}
                  options={[
                    { value: 'new_purchase', label: 'New Solar Plan / AMC' },
                    { value: 'existing_amc', label: 'Schedule Against Existing AMC' },
                  ]}
                  onChange={(e) => setForm((f) => ({ ...f, solarBookingMode: e.target.value, solarContractId: '' }))}
                />
              ) : null}
            </div>
          ) : null}

          {/* 3. Asset & Service Location */}
          {form.customerId && profile ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {form.assetType === 'vehicle' ? (
                <Select
                  label="Vehicle"
                  required
                  value={form.vehicleId}
                  options={[
                    { value: '', label: vehicles.length ? 'Select vehicle…' : 'No vehicles registered' },
                    ...vehicles.map((v) => ({
                      value: v.id,
                      label: `${v.registration_no} (${v.seater_type === '5_plus_seater' ? '5+ Seater' : '5 Seater'})`,
                    })),
                  ]}
                  onChange={(e) => {
                    const veh = vehicles.find((v) => String(v.id) === String(e.target.value));
                    setForm((f) => ({ ...f, vehicleId: e.target.value, locationId: f.locationId || veh?.location_id || '' }));
                  }}
                />
              ) : (
                <div className="space-y-1.5">
                  <Select
                    label="Solar Installation"
                    required
                    value={form.solarId}
                    options={[
                      { value: '', label: solars.length ? 'Select solar site…' : 'No solar sites — add below' },
                      ...solars.map((s) => ({
                        value: s.id,
                        label: `${s.site_label || 'Solar'} · ${s.panel_count} panels${s.kw_load ? ` (${s.kw_load} kW)` : ''}`,
                      })),
                    ]}
                    onChange={(e) => {
                      const sol = solars.find((s) => String(s.id) === String(e.target.value));
                      setSolarQuotePreview(null);
                      setForm((f) => ({ ...f, solarId: e.target.value, locationId: f.locationId || sol?.location_id || '' }));
                    }}
                  />
                  {!addingSolarSite ? (
                    <button
                      type="button"
                      className="text-xs font-medium text-sky-700 hover:underline cursor-pointer"
                      onClick={() => setAddingSolarSite(true)}
                    >
                      + Add Solar Installation
                    </button>
                  ) : (
                    <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 space-y-2">
                      <div className="grid grid-cols-3 gap-2">
                        <Input label="Label" value={newSolarSiteForm.siteLabel} onChange={(e) => setNewSolarSiteForm((s) => ({ ...s, siteLabel: e.target.value }))} />
                        <Input label="Panels *" type="number" min="1" value={newSolarSiteForm.panelCount} onChange={(e) => setNewSolarSiteForm((s) => ({ ...s, panelCount: e.target.value }))} />
                        <Input label="kW" type="number" step="0.1" value={newSolarSiteForm.kwLoad} onChange={(e) => setNewSolarSiteForm((s) => ({ ...s, kwLoad: e.target.value }))} />
                      </div>
                      <div className="flex gap-2">
                        <Button
                          type="button"
                          size="xs"
                          variant="primary"
                          loading={addSolarSiteMutation.isPending}
                          onClick={() => {
                            const pc = Number(newSolarSiteForm.panelCount);
                            if (!Number.isInteger(pc) || pc <= 0) return toast.error('Panel count must be a positive integer.');
                            addSolarSiteMutation.mutate({
                              customerId: form.customerId,
                              locationId: form.locationId || addresses[0]?.id || undefined,
                              siteLabel: newSolarSiteForm.siteLabel.trim() || 'Solar Rooftop',
                              panelCount: pc,
                              kwLoad: newSolarSiteForm.kwLoad ? Number(newSolarSiteForm.kwLoad) : undefined,
                            });
                          }}
                        >
                          Save Site
                        </Button>
                        <Button type="button" size="xs" variant="ghost" onClick={() => setAddingSolarSite(false)}>Cancel</Button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              <Select
                label="Service Location"
                required
                value={form.locationId}
                options={[
                  { value: '', label: 'Select service address…' },
                  ...addresses.map((a) => ({
                    value: a.id,
                    label: `${a.label || 'Primary'} — ${String(a.address_text || a.locality || '').slice(0, 44)}`,
                  })),
                ]}
                onChange={(e) => setForm((f) => ({ ...f, locationId: e.target.value }))}
              />
            </div>
          ) : null}

          {/* Duplicate Active Plan Warning */}
          {activeMatchingBookings.length > 0 && !(form.assetType === 'solar' && form.solarBookingMode === 'existing_amc') ? (
            <div className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-950 space-y-1">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="font-semibold inline-flex items-center gap-1.5">
                  <AppIcon name="warning_amber" size={16} />
                  Customer already has {activeMatchingBookings.length} active plan{activeMatchingBookings.length > 1 ? 's' : ''}
                </span>
                {onOpenExistingBooking ? (
                  <button
                    type="button"
                    onClick={() => {
                      onClose?.();
                      onOpenExistingBooking(activeMatchingBookings[0]);
                    }}
                    className="font-semibold underline text-amber-900 hover:text-amber-700 cursor-pointer"
                  >
                    Open Active Plan to Schedule →
                  </button>
                ) : null}
              </div>
              <p className="text-[11px] text-amber-900">
                {activeMatchingBookings
                  .slice(0, 2)
                  .map((b) => `${b.package_name || b.service_name || 'Plan'} (${b.remaining_count ?? 0} remaining, ends ${b.end_date ? formatIstDateDisplay(b.end_date, { compact: true }) : 'Open'})`)
                  .join(' · ')}
              </p>
            </div>
          ) : null}

          {/* FLOW A — VEHICLE PACKAGE */}
          {flow === 'package' && form.assetType === 'vehicle' ? (
            <div className="space-y-3">
              <Select
                label="Package (from Catalogue)"
                required
                value={form.packageId}
                options={[
                  { value: '', label: vehiclePackages.length ? 'Select package…' : 'No active vehicle packages' },
                  ...vehiclePackages.map((p) => ({ value: p.id, label: `${p.name} (${p.validity_days || 30} days)` })),
                ]}
                onChange={(e) => setForm((f) => ({ ...f, packageId: e.target.value }))}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <DatePicker
                  label="Start Date (IST)"
                  value={form.startDate}
                  clearable={false}
                  onChange={(val) => setForm((f) => ({ ...f, startDate: val }))}
                />
                <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 flex flex-col justify-center">
                  <span className="text-[11px] font-medium text-slate-500">Calculated End Date</span>
                  <span className="text-xs font-bold text-slate-900">
                    {packageEndDate ? formatIstDateDisplay(packageEndDate) : 'Select a package'}
                  </span>
                </div>
              </div>

              {selectedPackage ? (
                <div className="rounded-xl border border-sky-200 bg-sky-50/60 p-3 text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2 font-bold text-sky-950">
                    <span>{selectedPackage.name}</span>
                    {packagePriceDisplay !== null ? (
                      <span>{formatCurrency(packagePriceDisplay)} (catalogue)</span>
                    ) : null}
                  </div>
                  <p className="text-sky-900">
                    Validity: <strong>{selectedPackage.validity_days || 30} days</strong> · Includes:{' '}
                    {(selectedPackage.items || [])
                      .map((it) => `${it.service_name || 'Service'} (${it.frequency || 'one_time'} × ${it.quantity || 1})`)
                      .join(', ') || 'Catalogue entitlements'}
                  </p>
                  <p className="text-[11px] text-sky-800">
                    Final price &amp; unpaid status are computed authoritatively on the server upon creation.
                  </p>
                </div>
              ) : null}

              {packageHasDcc ? (
                <Select
                  label="Assigned DCC Staff (Optional)"
                  value={form.assignedDccStaffId}
                  options={dccStaffOptions}
                  hint="Unassigned DCC vehicles appear in Route Planning (/admin/routes)."
                  onChange={(e) => setForm((f) => ({ ...f, assignedDccStaffId: e.target.value }))}
                />
              ) : null}
            </div>
          ) : null}

          {/* FLOW A — SOLAR PACKAGE / AMC */}
          {flow === 'package' && form.assetType === 'solar' ? (
            form.solarBookingMode === 'existing_amc' ? (
              <div className="space-y-3 rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
                <Select
                  label="Active Solar AMC Contract"
                  required
                  value={form.solarContractId}
                  options={[
                    { value: '', label: activeSolarContracts.length ? 'Select active AMC…' : 'No active Solar AMC contracts' },
                    ...activeSolarContracts.map((c) => ({
                      value: c.id,
                      label: `${c.contract_number} · ${c.panel_count_snapshot || '?'} panels (ends ${extractIstDate(c.end_date)})`,
                    })),
                  ]}
                  onChange={(e) => setForm((f) => ({ ...f, solarContractId: e.target.value }))}
                />
                <DatePicker
                  label="Visit Date (IST)"
                  value={form.startDate}
                  clearable={false}
                  onChange={(val) => setForm((f) => ({ ...f, startDate: val }))}
                />
              </div>
            ) : (
              <div className="space-y-3 rounded-xl border border-sky-200 bg-sky-50/40 p-3">
                <Select
                  label="Published Solar Plan / Service"
                  required
                  value={form.solarPlanTarget}
                  options={[
                    { value: '', label: publishedSolarOptions.length ? 'Select Solar plan…' : 'No published Solar plans found' },
                    ...publishedSolarOptions.map((o) => ({ value: o.value, label: o.label })),
                  ]}
                  onChange={(e) => {
                    const val = e.target.value;
                    const opt = publishedSolarOptions.find((o) => o.value === val);
                    setSolarQuotePreview(null);
                    setSolarQuoteError('');
                    setForm((f) => ({
                      ...f,
                      solarPlanTarget: val,
                      solarVisitsCount: opt?.cfg?.visits_count ? String(opt.cfg.visits_count) : f.solarVisitsCount,
                      solarFrequency: opt?.cfg?.schedule_config?.interval || f.solarFrequency,
                    }));
                  }}
                />
                <div className="grid grid-cols-3 gap-2">
                  <DatePicker label="Start Date (IST)" value={form.startDate} clearable={false} onChange={(val) => setForm((f) => ({ ...f, startDate: val }))} />
                  <Input label="Visits" type="number" min="1" value={form.solarVisitsCount} onChange={(e) => { setSolarQuotePreview(null); setForm((f) => ({ ...f, solarVisitsCount: e.target.value })); }} />
                  <Select
                    label="Frequency"
                    value={form.solarFrequency}
                    options={[
                      { value: 'one_time', label: 'One-Time' },
                      { value: 'monthly', label: 'Monthly' },
                      { value: 'quarterly', label: 'Quarterly' },
                      { value: 'semi_annual', label: 'Half-Yearly' },
                      { value: 'custom', label: 'Custom Dates' },
                    ]}
                    onChange={(e) => setForm((f) => ({ ...f, solarFrequency: e.target.value }))}
                  />
                </div>
                {form.solarFrequency === 'custom' ? (
                  <Input label="Custom Dates (YYYY-MM-DD, comma-separated)" value={form.solarCustomDates} onChange={(e) => setForm((f) => ({ ...f, solarCustomDates: e.target.value }))} />
                ) : null}
                <div className="flex justify-end">
                  <Button
                    type="button"
                    size="xs"
                    variant="tonal"
                    disabled={!form.solarId || !form.solarPlanTarget}
                    onClick={async () => {
                      try {
                        setSolarQuoteError('');
                        const [targetKind, versionId] = String(form.solarPlanTarget).split(':');
                        const res = await restRequest('/api/v1/catalogue/pricing/quote', {
                          method: 'POST',
                          body: {
                            ...(targetKind === 'package' ? { packageVersionId: versionId } : { serviceVersionId: versionId }),
                            customerId: form.customerId,
                            solarInstallationId: form.solarId,
                            visitCount: Number(form.solarVisitsCount || 1),
                          },
                        });
                        setSolarQuotePreview(res.quote || res);
                      } catch (err) {
                        setSolarQuotePreview(null);
                        setSolarQuoteError(err?.message || 'Unable to calculate Solar quote');
                      }
                    }}
                  >
                    Calculate Quote
                  </Button>
                </div>
                {solarQuoteError ? <p className="text-xs text-rose-700">{solarQuoteError}</p> : null}
                {solarQuotePreview ? (
                  <div className="rounded-lg bg-white border border-sky-200 px-3 py-2 text-xs flex justify-between font-semibold">
                    <span>Quote Total ({solarQuotePreview.visitCount || 1} visits)</span>
                    <span>{formatCurrency(solarQuotePreview.totalAmount)}</span>
                  </div>
                ) : null}
              </div>
            )
          ) : null}

          {/* FLOW B — ONE-TIME SERVICE BOOKING */}
          {flow === 'one_time' ? (
            <div className="space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Select
                  label="Service"
                  required
                  value={form.serviceId}
                  options={[
                    { value: '', label: oneTimeServices.length ? 'Select service…' : 'No active one-time services' },
                    ...oneTimeServices.map((s) => ({
                      value: s.id,
                      label: `${s.name}${s.duration_minutes ? ` (${s.duration_minutes} min)` : ''}`,
                    })),
                  ]}
                  onChange={(e) => setForm((f) => ({ ...f, serviceId: e.target.value, scheduledTime: '', assignedStaffId: '' }))}
                />
                <DatePicker
                  label="Operational Date (IST)"
                  value={form.startDate}
                  clearable={false}
                  onChange={(val) => setForm((f) => ({ ...f, startDate: val, scheduledTime: '' }))}
                />
              </div>

              {selectedService ? (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
                  <span>
                    <strong>{selectedService.name}</strong>
                    {selectedService.duration_minutes ? ` · ${selectedService.duration_minutes} min` : ' · Duration not configured'}
                  </span>
                  {servicePriceDisplay !== null ? (
                    <span className="font-bold text-emerald-900 tabular-nums">
                      {formatCurrency(servicePriceDisplay)} (catalogue)
                    </span>
                  ) : null}
                </div>
              ) : null}

              {/* Real Slot Selection */}
              {form.serviceId ? (
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    Available Time Slots (IST)
                  </label>
                  {oneTimeSlotsQuery.isLoading ? (
                    <p className="text-xs text-slate-500">Checking real operating hours &amp; slot capacity…</p>
                  ) : oneTimeSlotsQuery.isError ? (
                    <p className="text-xs text-rose-600">{oneTimeSlotsQuery.error?.message || 'Unable to check slots.'}</p>
                  ) : !oneTimeSlotsQuery.data?.isOpen ? (
                    <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                      Closed on {formatIstDateDisplay(form.startDate)}: {oneTimeSlotsQuery.data?.reason || 'No operating hours'}.
                    </div>
                  ) : (oneTimeSlotsQuery.data?.slots || []).length === 0 ? (
                    <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">
                      {oneTimeSlotsQuery.data?.reason === 'SERVICE_DURATION_NOT_CONFIGURED'
                        ? 'Service duration is not configured in Catalogue. You can leave time flexible or configure duration in Services & Add-ons.'
                        : 'No available time slots for this date.'}
                    </div>
                  ) : (
                    <div className="grid grid-cols-4 sm:grid-cols-6 gap-1.5 max-h-36 overflow-y-auto p-1 border border-slate-200 rounded-xl bg-slate-50/50">
                      {oneTimeSlotsQuery.data.slots.map((slot) => {
                        const selected = form.scheduledTime === slot.time;
                        return (
                          <button
                            key={slot.time}
                            type="button"
                            disabled={!slot.available}
                            onClick={() => setForm((f) => ({ ...f, scheduledTime: selected ? '' : slot.time }))}
                            className={`rounded-lg border px-2 py-1.5 text-[11px] tabular-nums transition ${
                              !slot.available
                                ? 'border-slate-200 bg-slate-100 text-slate-400 cursor-not-allowed'
                                : selected
                                  ? 'border-blue-600 bg-blue-600 text-white font-semibold'
                                  : 'border-slate-200 bg-white text-slate-800 hover:border-blue-400 cursor-pointer'
                            }`}
                          >
                            <div>{formatIstTime(slot.time, { includeSeconds: false })}</div>
                            <div className="text-[9px] opacity-80">{slot.available ? `${slot.remainingCapacity} left` : 'Full'}</div>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              ) : null}

              {/* Eligible Staff with Real Conflict / Leave Detection */}
              {selectedService ? (
                <Select
                  label="Assign Eligible Staff (Optional)"
                  value={form.assignedStaffId}
                  options={[
                    { value: '', label: 'Leave unassigned (assign later)' },
                    ...eligibleOneTimeStaff.map(({ staff, onLeave, conflict }) => ({
                      value: staff.id,
                      disabled: Boolean(onLeave || conflict),
                      label: `${staff.name || staff.staff_name}${
                        onLeave
                          ? ' — On Leave'
                          : conflict
                            ? ` — Busy (${conflict.customer_name || 'Booked'})`
                            : ' — Available'
                      }`,
                    })),
                  ]}
                  onChange={(e) => setForm((f) => ({ ...f, assignedStaffId: e.target.value }))}
                />
              ) : null}
            </div>
          ) : null}

          <Textarea
            label="Notes / Instructions (Optional)"
            rows={2}
            placeholder="Special requests, parking instructions, etc."
            value={form.notes}
            onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
          />
        </form>
      )}
    </Dialog>
  );
}

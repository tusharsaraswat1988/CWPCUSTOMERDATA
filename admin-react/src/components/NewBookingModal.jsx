import React, { useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useLocation } from 'wouter';
import { AppIcon, Button, DatePicker, Dialog, Input, Select, StatusBadge, Textarea, useToast } from './ui';
import { restRequest, formatCurrency, extractIstDate, formatIstDate } from '../lib/apiClient';
import { formatIstDateDisplay, formatIstTime } from '../lib/dateTime';
import { isStaffActive, staffMatchesCategory } from '../lib/staffFilters';
import {
  DEFAULT_SOLAR_PANEL_WATTS,
  formatSolarPanelsLabel,
  isPackageEligible,
  isServiceEligible,
  classifyPackage,
  classifyService,
  resolveItemPricing,
  resolveSolarPanelInfo,
  DOMAIN_LABELS,
} from '../lib/serviceClassification';
import { useAuth } from '../lib/authContext';
import { EmbeddedSlotPicker } from './EmbeddedSlotPicker';
import {
  BookingCheckoutSection,
  buildCheckoutPayload,
  createDefaultCheckoutState,
  getCheckoutConfirmLabel,
  validateCheckoutState,
} from './BookingCheckoutSection';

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

function normalizePhoneDigits(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}

function customerMatches(c, q) {
  const needle = String(q || '').trim().toLowerCase();
  if (!needle) return true;
  const hay = [
    sanitize(c?.customerName || c?.name || c?.full_name),
    sanitize(c?.name_hi),
    sanitize(c?.phone || c?.customerNumber || c?.customer_phone),
    sanitize(c?.alt_phone),
    sanitize(c?.customerCode || c?.customer_code),
    ...getCustomerRegs(c),
  ]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  if (hay.includes(needle)) return true;
  const qDigits = normalizePhoneDigits(needle);
  if (qDigits.length >= 4 && !/[a-z]/.test(needle)) {
    return [c?.phone, c?.customerNumber, c?.customer_phone, c?.alt_phone]
      .filter(Boolean)
      .some((ph) => normalizePhoneDigits(ph).includes(qDigits));
  }
  return false;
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
  initialAssetType = '',
  initialVehicleId = '',
  initialSolarId = '',
  initialLocationId = '',
  initialPackageId = '',
  initialServiceId = '',
  initialSolarPlanTarget = '',
  initialDate = '',
  initialTime = '',
  initialStaffId = '',
  initialDccStaffId = '',
  initialNotes = '',
  handoffQueueMeta = null,
  packages = [],
  services = [],
  packagesLoading = false,
  servicesLoading = false,
  catalogueError = '',
  onRetryCatalogue = null,
  staffList = [],
  existingJobs = [],
  existingBookings = [],
  leaveRequests = [],
  onOpenExistingBooking = null,
  onBooked = null,
}) {
  const { hasPermission } = useAuth();
  const [, navigate] = useLocation();
  const queryClient = useQueryClient();
  const toast = useToast();
  const canReadCustomers = hasPermission('crm.customers.read');

  const [flow, setFlow] = useState(initialFlow || '');
  const [step, setStep] = useState(0);
  const [customerSearch, setCustomerSearch] = useState('');
  const [debouncedCustomerSearch, setDebouncedCustomerSearch] = useState('');
  const [selectedCustomerSnapshot, setSelectedCustomerSnapshot] = useState(null);
  const [submitIdempotencyKey, setSubmitIdempotencyKey] = useState('');
  const [error, setError] = useState('');
  const [solarQuotePreview, setSolarQuotePreview] = useState(null);
  const [solarQuoteError, setSolarQuoteError] = useState('');
  const [addingSolarSite, setAddingSolarSite] = useState(false);
  const [newSolarSiteForm, setNewSolarSiteForm] = useState({ siteLabel: '', panelCount: '', kwLoad: '' });
  const [checkoutState, setCheckoutState] = useState(() => createDefaultCheckoutState());
  const [checkoutContext, setCheckoutContext] = useState(null);

  const [form, setForm] = useState({
    customerId: '',
    assetType: 'vehicle',
    vehicleId: '',
    solarId: '',
    locationId: '',
    packageId: '',
    serviceId: '',
    frequency: 'monthly',
    autoRenew: true,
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
    const timer = setTimeout(() => {
      setDebouncedCustomerSearch(customerSearch.trim());
    }, 220);
    return () => clearTimeout(timer);
  }, [customerSearch]);

  useEffect(() => {
    if (!open) return;
    setFlow(initialFlow || '');
    setStep(0);
    setCustomerSearch('');
    setDebouncedCustomerSearch('');
    setSelectedCustomerSnapshot(null);
    setSubmitIdempotencyKey(
      typeof crypto !== 'undefined' && crypto.randomUUID
        ? `bk-${crypto.randomUUID()}`
        : `bk-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    );
    setError('');
    setSolarQuotePreview(null);
    setSolarQuoteError('');
    setAddingSolarSite(false);
    setCheckoutState(createDefaultCheckoutState());
    setCheckoutContext(null);
    if (initialAssetType) {
      // preserve explicit prefill
    }
    setForm({
      customerId: initialCustomerId || '',
      assetType: initialAssetType || (initialFlow === 'one_time' ? '' : 'vehicle'),
      vehicleId: initialVehicleId || '',
      solarId: initialSolarId || '',
      locationId: initialLocationId || '',
      packageId: initialPackageId || '',
      serviceId: initialServiceId || '',
      frequency: initialFlow === 'one_time' ? 'one_time' : 'monthly',
      autoRenew: true,
      assignedDccStaffId: initialDccStaffId || '',
      startDate: initialDate || formatIstDate(),
      scheduledTime: initialTime || '',
      assignedStaffId: initialStaffId || '',
      notes: initialNotes || '',
      solarBookingMode: 'new_purchase',
      solarContractId: '',
      solarPlanTarget: initialSolarPlanTarget || '',
      solarVisitsCount: '1',
      solarFrequency: 'quarterly',
      solarCustomDates: '',
    });
  }, [
    open,
    initialFlow,
    initialCustomerId,
    initialAssetType,
    initialVehicleId,
    initialSolarId,
    initialLocationId,
    initialPackageId,
    initialServiceId,
    initialSolarPlanTarget,
    initialDate,
    initialTime,
    initialStaffId,
    initialDccStaffId,
    initialNotes,
  ]);

  const customersQuery = useQuery({
    queryKey: ['customers', 'booking-picker', debouncedCustomerSearch],
    queryFn: () => {
      const sp = new URLSearchParams({ limit: '50', includeSummary: 'false' });
      if (debouncedCustomerSearch) sp.set('search', debouncedCustomerSearch);
      return restRequest(`/api/v1/crm/customers?${sp.toString()}`);
    },
    enabled: Boolean(open && canReadCustomers),
    staleTime: 30_000,
    placeholderData: (prev) => prev,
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
    enabled: Boolean(open && flow === 'package' && form.assetType === 'solar' && form.customerId),
  });

  const oneTimeSlotsQuery = useQuery({
    queryKey: ['onetime-slots', form.serviceId, form.startDate],
    queryFn: () =>
      restRequest(
        `/api/v1/bookings/slots?date=${encodeURIComponent(form.startDate)}&serviceId=${encodeURIComponent(form.serviceId)}`
      ),
    enabled: Boolean(open && flow === 'one_time' && form.serviceId && form.startDate),
    staleTime: 15_000,
  });

  const customers = useMemo(() => {
    const raw = customersQuery.data;
    return Array.isArray(raw) ? raw : (raw?.customers || []);
  }, [customersQuery.data]);

  const profile = profileQuery.data?.profile || null;
  const customerBuId = profile?.customer?.business_unit_id || '';
  const customerCityId = profile?.customer?.city_id || '';

  useEffect(() => {
    if (profile?.customer && String(profile.customer.id) === String(form.customerId)) {
      setSelectedCustomerSnapshot(profile.customer);
    }
  }, [profile, form.customerId]);

  const filteredCustomers = useMemo(() => {
    const matched = customers.filter((c) => customerMatches(c, customerSearch));
    if (form.customerId && !matched.some((c) => String(c.id) === String(form.customerId))) {
      const sel =
        customers.find((c) => String(c.id) === String(form.customerId)) ||
        (selectedCustomerSnapshot && String(selectedCustomerSnapshot.id) === String(form.customerId)
          ? selectedCustomerSnapshot
          : null);
      if (sel) matched.unshift(sel);
    }
    return matched;
  }, [customers, customerSearch, form.customerId, selectedCustomerSnapshot]);

  const vehicles = profile?.vehicles || [];
  const solars = profile?.solarInstallations || [];
  const addresses = profile?.addresses || [];

  // Duplicate active package detection for selected customer + vehicle
  const activeMatchingBookings = useMemo(() => {
    if (!form.customerId) return [];
    const candidates = [...existingBookings, ...(profile?.bookings || [])];
    return candidates.filter((b, index) => candidates.findIndex((row) => String(row.id) === String(b.id)) === index).filter((b) => {
      if (String(b.customer_id) !== String(form.customerId)) return false;
      if (String(b.status || '').toLowerCase() !== 'active') return false;
      if (form.assetType === 'vehicle' && form.vehicleId && String(b.vehicle_id) !== String(form.vehicleId)) return false;
      if (form.assetType === 'solar' && form.solarId && String(b.solar_id) !== String(form.solarId)) return false;
      return true;
    });
  }, [existingBookings, profile, form.customerId, form.assetType, form.vehicleId, form.solarId]);

  const vehiclePackages = useMemo(
    () =>
      packages.filter((p) => {
        if (!isPackageEligible(p, { cityId: customerCityId })) return false;
        const cls = classifyPackage(p);
        return cls.requiresVehicle || cls.unresolvedComposition;
      }),
    [packages, customerCityId]
  );

  const oneTimeServices = useMemo(
    () =>
      services.filter((s) => {
        if (!isServiceEligible(s, { cityId: customerCityId })) return false;
        const cls = classifyService(s);
        return cls.domain !== 'dcc';
      }),
    [services, customerCityId]
  );

  const publishedSolarOptions = useMemo(() => {
    const out = [];
    for (const p of packages) {
      if (!isPackageEligible(p, { cityId: customerCityId })) continue;
      const cls = classifyPackage(p);
      const hasSolarVer = Array.isArray(p.versions) && p.versions.some((v) => v?.pricing_json?.assetType === 'solar');
      if (!cls.requiresSolar && !hasSolarVer) continue;
      const pubVer = (p.versions || []).find((v) => v.status === 'published');
      if (pubVer) {
        const cfg = pubVer.pricing_json?.planConfig || {};
        out.push({
          value: `package:${pubVer.id}`,
          label: `${p.name} (${cfg.validity_days || pubVer.validity_days || 365} days)`,
          cfg,
          validityDays: Number(cfg.validity_days || pubVer.validity_days || 365),
        });
      }
    }
    for (const s of services) {
      if (!isServiceEligible(s, { cityId: customerCityId })) continue;
      const cls = classifyService(s);
      if (cls.domain !== 'solar') continue;
      const pubVer = (s.versions || []).find((v) => v.status === 'published');
      if (pubVer) {
        const cfg = pubVer.config_json || {};
        out.push({
          value: `service:${pubVer.id}`,
          label: `${s.name} — One-Time`,
          cfg,
          validityDays: Number(cfg.validity_days || 30),
        });
      }
    }
    return out;
  }, [packages, services, customerCityId]);

  const selectedPackage = vehiclePackages.find((p) => String(p.id) === String(form.packageId)) || null;
  const selectedService = oneTimeServices.find((s) => String(s.id) === String(form.serviceId)) || null;
  const selectedServiceClass = selectedService ? classifyService(selectedService) : null;
  const selectedVehicle = vehicles.find((v) => String(v.id) === String(form.vehicleId)) || null;
  const selectedSolar = solars.find((s) => String(s.id) === String(form.solarId)) || null;

  // Effective asset type is service-driven for one_time flow
  const effectiveAssetType = flow === 'one_time'
    ? (selectedServiceClass ? selectedServiceClass.assetType : '')
    : form.assetType;

  const packageEndDate = useMemo(() => {
    if (!selectedPackage || !form.startDate) return null;
    const days = Number(selectedPackage.validity_days || 30);
    if(classifyPackage(selectedPackage).hasDcc && days>=28 && days<=31) {
      const [year,month,day]=form.startDate.split('-').map(Number);
      const nextMonthDays=new Date(Date.UTC(year,month+1,0)).getUTCDate();
      return new Date(Date.UTC(year,month,Math.min(day,nextMonthDays))-86400000).toISOString().slice(0,10);
    }
    return new Date(Date.parse(`${form.startDate}T00:00:00Z`) + days * 86400000).toISOString().slice(0, 10);
  }, [selectedPackage, form.startDate]);

  const packagePriceMeta = useMemo(
    () => (selectedPackage ? resolveItemPricing(selectedPackage, { kind: 'package', vehicle: selectedVehicle }) : null),
    [selectedPackage, selectedVehicle]
  );

  const packagePriceDisplay = packagePriceMeta?.status === 'resolved' ? packagePriceMeta.amount : null;

  const servicePriceMeta = useMemo(
    () => (
      selectedService
        ? resolveItemPricing(selectedService, {
            kind: 'service',
            vehicle: effectiveAssetType === 'vehicle' ? selectedVehicle : null,
            solar: effectiveAssetType === 'solar' ? selectedSolar : null,
          })
        : null
    ),
    [selectedService, effectiveAssetType, selectedVehicle, selectedSolar]
  );

  const servicePriceDisplay = servicePriceMeta?.status === 'resolved' ? servicePriceMeta.amount : null;

  const packageHasDcc = useMemo(() => {
    if (!selectedPackage) return false;
    return classifyPackage(selectedPackage).hasDcc;
  }, [selectedPackage]);

  const staffInCustomerScope = useMemo(() => {
    return staffList.filter((s) => {
      if (customerBuId && s.business_unit_id && String(s.business_unit_id) !== String(customerBuId)) return false;
      if (customerCityId && s.city_id && String(s.city_id) !== String(customerCityId)) return false;
      return true;
    });
  }, [staffList, customerBuId, customerCityId]);

  const dccStaffOptions = useMemo(
    () => [
      { value: '', label: 'Assign later in Route Planning' },
      ...staffInCustomerScope
        .filter((s) => staffMatchesCategory(s, 'dcc'))
        .map((s) => ({ value: s.id, label: `${s.name || s.staff_name}${s.staff_code ? ` (${s.staff_code})` : ''}` })),
    ],
    [staffInCustomerScope]
  );

  const eligibleOneTimeStaff = useMemo(() => {
    if (!selectedService) return [];
    const cat = String(selectedService.category || '').toLowerCase();
    const normCat = cat === 'car_washing' ? 'car_wash' : cat.includes('detail') ? 'detailing' : cat;
    const dur = Number(selectedService.duration_minutes || 60);
    return staffInCustomerScope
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
    onSuccess: (res) => {
      const s = res?.settlement;
      const docPart = s?.billingDocument?.documentNumber ? ` · Bill ${s.billingDocument.documentNumber}` : '';
      const payPart = s?.payment?.receiptNumber ? ` · Receipt ${s.payment.receiptNumber}` : '';
      toast.success(`Package booking created successfully${docPart}${payPart}.`);
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['unassigned-dcc-vehicles'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['customer-finance-summary', form.customerId] });
      queryClient.invalidateQueries({ queryKey: ['customer-profile', form.customerId] });
      if (s?.warnings?.length) {
        toast.info(s.warnings[0]);
      }
      onBooked?.(res);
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
      // Single atomic backend transaction: booking + slot reservation + service_jobs + entitlement reserve
      return restRequest('/api/v1/bookings/create-one-time', {
        method: 'POST',
        body: {
          customerId: params.customerId,
          serviceId: params.serviceId,
          vehicleId: params.assetType === 'solar' ? undefined : params.vehicleId,
          solarId: params.assetType === 'solar' ? params.solarId : undefined,
          locationId: params.locationId,
          scheduledDate: params.scheduledDate,
          scheduledTime: params.scheduledTime || undefined,
          staffId: params.staffId || undefined,
          notes: params.notes || undefined,
          checkout: params.checkout || undefined,
          idempotencyKey: submitIdempotencyKey || undefined,
        },
      });
    },
    onSuccess: (res) => {
      const ref = res?.booking?.booking_code || (res?.booking?.id ? `BK-${String(res.booking.id).slice(0, 8).toUpperCase()}` : '');
      const s = res?.settlement;
      const docPart = s?.billingDocument?.documentNumber ? ` · Bill ${s.billingDocument.documentNumber}` : '';
      const payPart = s?.payment?.receiptNumber ? ` · Receipt ${s.payment.receiptNumber}` : '';
      toast.success(ref ? `One-time service booked (${ref})${docPart}${payPart}.` : `One-time service booked${docPart}${payPart}.`);
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['special-jobs'] });
      queryClient.invalidateQueries({ queryKey: ['unified-calendar-events'] });
      queryClient.invalidateQueries({ queryKey: ['embedded-slots'] });
      queryClient.invalidateQueries({ queryKey: ['booking-slots'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['customer-finance-summary', form.customerId] });
      queryClient.invalidateQueries({ queryKey: ['customer-profile', form.customerId] });
      if (s?.warnings?.length) {
        toast.info(s.warnings[0]);
      }
      onBooked?.(res);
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
          checkout: params.checkout || undefined,
          ...(customDatesList?.length ? { customVisitDates: customDatesList } : {}),
        },
      });
    },
    onSuccess: (res) => {
      const s = res?.settlement;
      const docPart = s?.billingDocument?.documentNumber ? ` · Bill ${s.billingDocument.documentNumber}` : '';
      const payPart = s?.payment?.receiptNumber ? ` · Receipt ${s.payment.receiptNumber}` : '';
      toast.success(
        form.solarBookingMode === 'existing_amc'
          ? 'Visit scheduled against active Solar AMC contract.'
          : `Solar contract created, entitlements issued & visits scheduled${docPart}${payPart}.`
      );
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['solarContracts'] });
      queryClient.invalidateQueries({ queryKey: ['solarVisits'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
      queryClient.invalidateQueries({ queryKey: ['customer-finance-summary', form.customerId] });
      if (s?.warnings?.length) {
        toast.info(s.warnings[0]);
      }
      onBooked?.(res);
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
    if (step !== 2 || isBusy) return;
    const problem = selectionError() || scheduleError();
    if (problem) return setError(problem);
    setError('');
    if (!form.customerId) return setError('Please select a customer.');
    if (!form.locationId) return setError('Please select a service location.');

    const isChargeable = !(flow === 'package' && form.assetType === 'solar' && form.solarBookingMode === 'existing_amc');
    const checkoutBase = flow === 'package' && form.assetType === 'solar'
      ? Number(solarQuotePreview?.totalAmount || 0)
      : Number((flow === 'package' ? packagePriceDisplay : servicePriceDisplay) || 0);
    if (isChargeable && checkoutBase > 0) {
      const checkoutErr = validateCheckoutState(checkoutState, checkoutBase, 0, checkoutContext);
      if (checkoutErr) return setError(checkoutErr);
    }
    const checkoutPayload = isChargeable && checkoutBase > 0
      ? buildCheckoutPayload(checkoutState, { skipAutoStatutory: true, docType: 'standard_service_bill' })
      : undefined;

    if (flow === 'one_time') {
      if (!form.serviceId || !selectedService) return setError('Please select a service.');
      const cls = classifyService(selectedService);
      if (cls.assetType === 'solar') {
        if (!form.solarId) return setError('Select a solar installation.');
        oneTimeBookingMutation.mutate({
          customerId: form.customerId,
          assetType: 'solar',
          solarId: form.solarId,
          locationId: form.locationId,
          serviceId: form.serviceId,
          serviceCategory: 'solar',
          scheduledDate: form.startDate || formatIstDate(),
          scheduledTime: form.scheduledTime || null,
          staffId: form.assignedStaffId || null,
          notes: form.notes || undefined,
          checkout: checkoutPayload,
        });
        return;
      }
      if (!form.vehicleId) return setError('Please select a vehicle.');
      const rawCat = String(selectedService?.category || '').toLowerCase();
      const serviceCategory = rawCat.includes('detail') ? 'detailing' : 'car_wash';
      oneTimeBookingMutation.mutate({
        customerId: form.customerId,
        assetType: 'vehicle',
        vehicleId: form.vehicleId,
        locationId: form.locationId,
        serviceId: form.serviceId,
        serviceCategory,
        scheduledDate: form.startDate || formatIstDate(),
        scheduledTime: form.scheduledTime || null,
        staffId: form.assignedStaffId || null,
        notes: form.notes || undefined,
        checkout: checkoutPayload,
      });
      return;
    }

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
        checkout: checkoutPayload,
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
        autoRenew: packageHasDcc ? form.autoRenew : undefined,
        startDate: form.startDate || formatIstDate(),
        notes: form.notes || undefined,
        checkout: checkoutPayload,
        idempotencyKey: submitIdempotencyKey || undefined,
      });
      return;
    }
  };

  const activeSolarContracts = (solarContractsQuery.data?.contracts || []).filter(
    (c) => ['active', 'visits_due'].includes(c.status) && Number(c.remaining_visits ?? c.planned_visits ?? 1) > 0
  );

  const selectedAsset = effectiveAssetType === 'solar' ? selectedSolar : (effectiveAssetType === 'vehicle' ? selectedVehicle : null);
  const selectedAddress = addresses.find((a) => String(a.id) === String(form.locationId));
  const selectedSolarOffering = publishedSolarOptions.find((p) => p.value === form.solarPlanTarget);
  const selectedContract = activeSolarContracts.find((c) => String(c.id) === String(form.solarContractId));
  const isSolarOneTime = flow === 'one_time' && effectiveAssetType === 'solar';
  const selectionError = () => {
    if (!form.customerId) return 'Select a customer.';
    if (profileQuery.isLoading || !profile) return 'Customer details are unavailable. Load the customer profile before continuing.';
    if (flow === 'one_time') {
      if (!selectedService) return 'Select a service to continue.';
      if (effectiveAssetType === 'solar' && !selectedSolar) return 'Select a solar installation.';
      if (effectiveAssetType === 'vehicle' && !selectedVehicle) return 'Select a vehicle.';
      if (!selectedAddress) return 'Select a service address.';
      return '';
    }
    if (!selectedAsset) return effectiveAssetType === 'solar' ? 'Select a solar installation.' : 'Select a vehicle.';
    if (!selectedAddress) return 'Select a service address.';
    return '';
  };
  const scheduleError = () => {
    if (!form.startDate) return 'Select a start or appointment date.';
    if (flow === 'package' && form.assetType === 'solar') {
      if (form.solarBookingMode === 'existing_amc') return selectedContract ? '' : 'Select an active Solar AMC contract.';
      if (!selectedSolarOffering) return 'Select a published solar offering.';
      if (!(Number(form.solarVisitsCount) >= 1 && Number.isInteger(Number(form.solarVisitsCount)))) return 'Enter a valid visit quantity.';
      if (form.solarFrequency === 'custom' && !form.solarCustomDates.trim()) return 'Enter the custom visit dates.';
      return '';
    }
    if (flow === 'package') return selectedPackage ? '' : 'Select a package.';
    if (!selectedService) return 'Select a service.';
    if (isSolarOneTime && servicePriceMeta?.label?.toLowerCase().includes('custom quote')) {
      return 'This solar installation requires a site survey / negotiated quote before confirming a one-time booking.';
    }
    if (!isSolarOneTime && !form.scheduledTime) return 'Select an available appointment time.';
    if (form.assignedStaffId && !eligibleOneTimeStaff.some(({ staff, onLeave, conflict }) => String(staff.id) === String(form.assignedStaffId) && !onLeave && !conflict)) return 'Choose an available staff member or leave the visit unassigned.';
    return '';
  };
  const advance = () => {
    const problem = selectionError() || (step === 1 ? scheduleError() : '');
    setError(problem);
    if (!problem) setStep((s) => Math.min(2, s + 1));
  };
  const reviewRows = [
    ['Customer', profile?.customer?.name || profile?.customer?.customerName || selectedCustomerSnapshot?.name || 'Selected customer'],
    ['Asset', effectiveAssetType === 'solar'
      ? (selectedSolar ? `${selectedSolar.site_label || 'Solar Installation'} · ${formatSolarPanelsLabel(selectedSolar)}${selectedSolar.kw_load ? ` (${selectedSolar.kw_load} kW)` : ''}` : '')
      : (selectedVehicle?.registration_no || '')],
    ['Service address', selectedAddress?.address_text || selectedAddress?.label],
    ['Offering', flow === 'package' && form.assetType === 'solar' ? (form.solarBookingMode === 'existing_amc' ? selectedContract?.contract_number || 'Existing AMC visit' : selectedSolarOffering?.label) : selectedPackage?.name || selectedService?.name],
    ['Date (IST)', form.startDate],
    ['Appointment time', flow === 'one_time' ? (form.scheduledTime || 'Pending scheduling') : null],
    ['Staff', (flow === 'one_time' || form.assetType !== 'solar') ? (staffList.find((s) => String(s.id) === String(flow === 'package' ? form.assignedDccStaffId : form.assignedStaffId))?.name || 'Pending assignment') : null],
    ['Catalogue estimate', flow === 'package' && form.assetType === 'solar'
      ? (solarQuotePreview ? formatCurrency(solarQuotePreview.totalAmount) : null)
      : (servicePriceMeta?.label && flow === 'one_time'
          ? servicePriceMeta.label
          : ((flow === 'package' ? packagePriceDisplay : servicePriceDisplay) != null ? formatCurrency(flow === 'package' ? packagePriceDisplay : servicePriceDisplay) : null))],
    ['Payment status', flow === 'one_time' || (flow === 'package' && form.solarBookingMode !== 'existing_amc') ? 'Unpaid (due after confirmation)' : null],
  ];

  return (
    <Dialog
      open={open}
      onClose={() => !isBusy && onClose?.()}
      title={
        !flow
          ? 'Book a Service'
          : flow === 'package'
            ? 'Purchase Package / Subscription'
            : 'Book an Individual Service'
      }
      subtitle={
        !flow
          ? 'Book an individual service or purchase a package with multiple services or recurring visits.'
          : flow === 'package'
            ? 'Purchase a package with multiple services or recurring visits.'
            : 'Book an individual service without purchasing a package.'
      }
      size={flow ? 'lg' : 'md'}
      footer={
        flow ? (
          <div className="flex items-center justify-between w-full gap-2">
            <Button variant="ghost" icon="arrow_back" onClick={() => { setError(''); if (step > 0) setStep((s) => s - 1); else setFlow(''); }} disabled={isBusy}>
              {step > 0 ? 'Back' : 'Change booking type'}
            </Button>
            <div className="flex items-center gap-2">
              <Button variant="secondary" onClick={onClose} disabled={isBusy}>
                Cancel
              </Button>
              {step < 2 ? (
                <Button key="bk-continue-btn" type="button" onClick={advance} icon="arrow_forward">
                  Continue
                </Button>
              ) : (
                <Button
                  key="bk-confirm-btn"
                  type="submit"
                  form="new-booking-wizard-form"
                  variant="primary"
                  loading={isBusy}
                >
                  {flow === 'package' && form.assetType === 'solar' && form.solarBookingMode === 'existing_amc'
                    ? 'Schedule AMC Visit'
                    : getCheckoutConfirmLabel(
                        checkoutState,
                        flow === 'package' && form.assetType === 'solar'
                          ? Number(solarQuotePreview?.totalAmount || 0)
                          : Number((flow === 'package' ? packagePriceDisplay : servicePriceDisplay) || 0),
                        0
                      )}
                </Button>
              )}
            </div>
          </div>
        ) : (
          <Button variant="secondary" onClick={onClose}>
            Cancel
          </Button>
        )
      }
    >
      {/* STEP 0: Compact Two-Option Booking-Type Selector */}
      {handoffQueueMeta && handoffQueueMeta.total > 1 ? (
        <div className="mb-3 rounded-lg border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs text-blue-950 flex items-center justify-between gap-2">
          <span>
            <strong>Onboarding Booking {handoffQueueMeta.current} of {handoffQueueMeta.total}:</strong> {handoffQueueMeta.label}
          </span>
        </div>
      ) : null}
      {!flow ? (
        <div className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => setFlow('package')}
              className="text-left rounded-md border border-slate-200 hover:border-blue-600 bg-white hover:bg-slate-50 p-3.5 transition-colors cursor-pointer space-y-1.5"
            >
              <div className="flex items-center gap-2 text-slate-900">
                <AppIcon name="inventory_2" size={18} className="text-blue-600" />
                <span className="text-[13px] font-semibold">Purchase Package / Subscription</span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Purchase a package with multiple services or recurring visits. Do not use this option for a visit already included in a plan.
              </p>
            </button>

            <button
              type="button"
              onClick={() => {
                setFlow('one_time');
                setForm((f) => ({ ...f, frequency: 'one_time', assetType: '' }));
              }}
              className="text-left rounded-md border border-slate-200 hover:border-blue-600 bg-white hover:bg-slate-50 p-3.5 transition-colors cursor-pointer space-y-1.5"
            >
              <div className="flex items-center gap-2 text-slate-900">
                <AppIcon name="calendar_add_on" size={18} className="text-emerald-700" />
                <span className="text-[13px] font-semibold">Book an Individual Service</span>
              </div>
              <p className="text-xs text-slate-600 leading-relaxed">
                Book an individual service without purchasing a package.
              </p>
            </button>
          </div>

          {(() => {
            const activeCustBookings = (Array.isArray(profile?.bookings) ? profile.bookings : []).filter(
              (b) => String(b.status || '').toLowerCase() === 'active'
            );
            const activeCustPlans = activeCustBookings.filter(
              (b) => b.package_id || b.frequency === 'daily' || b.frequency === 'alternate'
            );
            const preferredTab = activeCustPlans.length > 0 || !form.customerId ? 'plans' : 'bookings';
            const targetKey = sanitize(profile?.customer?.phone || '') || sanitize(profile?.customer?.name || '');
            const bookingsUrl = targetKey
              ? `/bookings?tab=${preferredTab}&search=${encodeURIComponent(targetKey)}`
              : `/bookings?tab=${preferredTab}`;
            const hasExistingSolar = Array.isArray(profile?.solarInstallations) && profile.solarInstallations.length > 0;

            return (
              <div className="rounded-md border border-slate-200 bg-slate-50 px-3 py-2.5 text-[11px] text-slate-600 space-y-2">
                <p>
                  <strong className="text-slate-800">Already have an active package or AMC?</strong> Do not sell a duplicate package just to schedule a visit — open the active plan in <strong>Bookings → Plans</strong> and click <strong>Schedule Visit</strong>, or choose Solar → <em>Visit Against Existing AMC</em> inside the Package flow.
                </p>
                {form.customerId && activeCustBookings.length > 0 ? (
                  <div className="space-y-1.5">
                    <p className="text-blue-800 font-medium">
                      This customer currently has <strong>{activeCustBookings.length}</strong> active booking{activeCustBookings.length > 1 ? 's' : ''}/plan{activeCustBookings.length > 1 ? 's' : ''}.
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {activeCustBookings.slice(0, 3).map((b) => {
                        const isPkg = Boolean(b.package_id || b.frequency === 'daily' || b.frequency === 'alternate');
                        return (
                          <button
                            key={b.id}
                            type="button"
                            onClick={() => {
                              onClose?.();
                              if (onOpenExistingBooking) {
                                onOpenExistingBooking(b);
                              } else {
                                navigate(`/bookings?tab=${isPkg ? 'plans' : 'bookings'}&bookingId=${encodeURIComponent(b.id)}${targetKey ? `&search=${encodeURIComponent(targetKey)}` : ''}`);
                              }
                            }}
                            className="inline-flex items-center gap-1 rounded border border-blue-200 bg-white px-2 py-1 text-[11px] font-medium text-blue-900 hover:bg-blue-50 cursor-pointer"
                          >
                            <AppIcon name="event" size={13} />
                            {b.package_name || b.service_name || (isPkg ? 'Active Plan' : 'Active Booking')}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                ) : null}
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    icon="open_in_new"
                    onClick={() => {
                      onClose?.();
                      navigate(bookingsUrl);
                    }}
                  >
                    {form.customerId && targetKey
                      ? `Open Active ${activeCustPlans.length > 0 ? 'Plans' : 'Bookings'} for Customer`
                      : 'Open Plans to Schedule Visit'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant={hasExistingSolar ? 'tonal' : 'ghost'}
                    icon="solar_power"
                    onClick={() => {
                      setFlow('package');
                      setForm((f) => ({
                        ...f,
                        assetType: 'solar',
                        solarBookingMode: 'existing_amc',
                      }));
                    }}
                  >
                    Solar: Visit Against Existing AMC
                  </Button>
                </div>
              </div>
            );
          })()}
        </div>
      ) : (
        <form id="new-booking-wizard-form" onSubmit={handleSubmit} noValidate className="space-y-3.5 text-sm">
          <ol aria-label="Booking progress" className="grid grid-cols-3 gap-2 mb-4">
            {[
              flow === 'one_time' ? 'Customer, service & asset' : 'Customer & asset',
              flow === 'one_time' ? 'Operations & schedule' : 'Service & schedule',
              'Review & confirm',
            ].map((label, index) => <li key={label} aria-current={index === step ? 'step' : undefined} className={`border-t-4 pt-2 text-xs font-semibold ${index <= step ? 'border-blue-600 text-slate-900' : 'border-slate-200 text-slate-500'}`}><span className="block text-[11px] font-normal">Step {index + 1}</span>{label}</li>)}
          </ol>
          {error ? (
            <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-800">
              {error}
            </div>
          ) : null}

          {step === 0 && <div className="space-y-4">
          <h3 className="font-semibold text-base text-slate-900">Who and where?</h3>
          <p className="text-xs text-slate-600">Choose the customer, serviceable asset and address. These details stay with this booking.</p>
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
              onChange={(e) => {
                const nextId = e.target.value;
                const picked = customers.find((c) => String(c.id) === String(nextId)) || null;
                setSelectedCustomerSnapshot(picked);
                setSolarQuotePreview(null);
                    setForm((f) => ({
                  ...f,
                  customerId: nextId,
                  vehicleId: '',
                  solarId: '',
                  locationId: '',
                  solarContractId: '',
                  scheduledTime: '',
                  assignedStaffId: '',
                  assignedDccStaffId: '',
                }));
              }}
            />
          </div>

          {/* 2. For One-Time Flow: Service selector drives applicable asset dynamically */}
          {flow === 'one_time' && form.customerId ? (
            <div className="space-y-2">
              {catalogueError ? (
                <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 flex items-center justify-between gap-2">
                  <span>{catalogueError}</span>
                  {onRetryCatalogue ? (
                    <Button type="button" size="xs" variant="secondary" onClick={onRetryCatalogue}>
                      Retry
                    </Button>
                  ) : null}
                </div>
              ) : null}
              <Select
                label="Individual Service"
                required
                value={form.serviceId}
                options={[
                  {
                    value: '',
                    label: servicesLoading
                      ? 'Loading services…'
                      : oneTimeServices.length
                        ? 'Select an individual service…'
                        : 'No active individual services available for this city',
                  },
                  ...oneTimeServices.map((s) => {
                    const cls = classifyService(s);
                    const domLabel = DOMAIN_LABELS[cls.domain] || s.category || 'Service';
                    return {
                      value: s.id,
                      label: `${s.name} (${domLabel})`,
                    };
                  }),
                ]}
                onChange={(e) => {
                  const nextSvcId = e.target.value;
                  const nextSvc = oneTimeServices.find((s) => String(s.id) === String(nextSvcId)) || null;
                  const nextAssetType = nextSvc ? classifyService(nextSvc).assetType : '';
                  setSolarQuotePreview(null);
                  setSolarQuoteError('');
                  setError('');
                  setForm((f) => ({
                    ...f,
                    serviceId: nextSvcId,
                    assetType: nextAssetType,
                    vehicleId: nextAssetType === 'vehicle' ? f.vehicleId : '',
                    solarId: nextAssetType === 'solar' ? f.solarId : '',
                    locationId: '',
                    scheduledTime: '',
                    assignedStaffId: '',
                  }));
                }}
              />
              {!form.serviceId ? (
                <p className="text-[11px] text-slate-500">
                  Select a service above to choose the applicable vehicle or solar installation.
                </p>
              ) : null}
            </div>
          ) : null}

          {/* 2b. Asset Type (only Package flow needs Solar AMC vs Vehicle choice) */}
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

          {/* 3. Asset & Service Location (shown only when assetType is known) */}
          {form.customerId && profile && (flow === 'package' || Boolean(effectiveAssetType)) ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {effectiveAssetType === 'vehicle' ? (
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
                    setForm((f) => ({ ...f, vehicleId: e.target.value, locationId: veh?.location_id || f.locationId || '' }));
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
                        label: `${s.site_label || 'Solar'} · ${formatSolarPanelsLabel(s)}${s.kw_load ? ` (${s.kw_load} kW)` : ''}`,
                      })),
                    ]}
                    onChange={(e) => {
                      const sol = solars.find((s) => String(s.id) === String(e.target.value));
                      setSolarQuotePreview(null);
                      setForm((f) => ({ ...f, solarId: e.target.value, locationId: sol?.location_id || f.locationId || '' }));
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
                    (() => {
                      const pInfo = resolveSolarPanelInfo(newSolarSiteForm);
                      return (
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-2.5 space-y-2">
                          <div className="grid grid-cols-3 gap-2">
                            <Input label="Label" value={newSolarSiteForm.siteLabel} onChange={(e) => setNewSolarSiteForm((s) => ({ ...s, siteLabel: e.target.value }))} />
                            <Input
                              label="Panels"
                              type="number"
                              min="1"
                              placeholder={pInfo.isEstimated ? `~${pInfo.panelCount} (est.)` : 'e.g. 12'}
                              value={newSolarSiteForm.panelCount}
                              onChange={(e) => setNewSolarSiteForm((s) => ({ ...s, panelCount: e.target.value }))}
                            />
                            <Input
                              label="kW"
                              type="number"
                              step="0.1"
                              min="0.1"
                              placeholder="e.g. 5.5"
                              value={newSolarSiteForm.kwLoad}
                              onChange={(e) => setNewSolarSiteForm((s) => ({ ...s, kwLoad: e.target.value }))}
                            />
                          </div>
                          {pInfo.isEstimated && pInfo.panelCount && (
                            <p className="text-[11px] text-amber-800">
                              Auto-estimated: <strong>~{pInfo.panelCount} panels</strong> from {pInfo.kwLoad} kW (@ {DEFAULT_SOLAR_PANEL_WATTS}W avg) — verify on-site.
                            </p>
                          )}
                          <div className="flex gap-2">
                            <Button
                              type="button"
                              size="xs"
                              variant="primary"
                              loading={addSolarSiteMutation.isPending}
                              onClick={() => {
                                const rawPanels = String(newSolarSiteForm.panelCount ?? '').trim();
                                if (rawPanels !== '' && (!Number.isInteger(Number(rawPanels)) || Number(rawPanels) <= 0)) {
                                  return toast.error('Panel count must be a positive integer.');
                                }
                                const rawKw = String(newSolarSiteForm.kwLoad ?? '').trim();
                                if (rawKw !== '' && (!Number.isFinite(Number(rawKw)) || Number(rawKw) <= 0)) {
                                  return toast.error('Capacity (kW) must be greater than 0.');
                                }
                                if (!pInfo.panelCount) {
                                  return toast.error('Enter Panel Count or Capacity (kW) to estimate panels.');
                                }
                                const notes = pInfo.isEstimated && pInfo.kwLoad
                                  ? `Est. ~${pInfo.panelCount} panels from ${pInfo.kwLoad} kW (@ ${DEFAULT_SOLAR_PANEL_WATTS}W) — verify on-site`
                                  : undefined;
                                addSolarSiteMutation.mutate({
                                  customerId: form.customerId,
                                  locationId: form.locationId || addresses[0]?.id || undefined,
                                  siteLabel: newSolarSiteForm.siteLabel.trim() || 'Solar Rooftop',
                                  panelCount: pInfo.panelCount,
                                  kwLoad: pInfo.kwLoad || undefined,
                                  ...(notes ? { notes } : {}),
                                });
                              }}
                            >
                              Save Site
                            </Button>
                            <Button type="button" size="xs" variant="ghost" onClick={() => setAddingSolarSite(false)}>Cancel</Button>
                          </div>
                        </div>
                      );
                    })()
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

          {form.customerId && profileQuery.isError && <div role="alert" className="text-sm text-rose-700">Unable to load customer assets. <Button size="sm" variant="secondary" onClick={() => profileQuery.refetch()}>Retry</Button></div>}
          </div>}
          {step === 1 && <div className="space-y-4">
          <h3 className="font-semibold text-base text-slate-900">What service and when?</h3>
          <p className="text-xs text-slate-600">Select the offering, timing and assignment. Review the catalogue price before continuing.</p>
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
              <div className="space-y-1 text-[11px] text-amber-900">
                {activeMatchingBookings.slice(0, 2).map((b, idx) => {
                  const total = Number(b.total_count ?? b.purchased_quantity ?? b.quantity);
                  const rem = Number(b.remaining_count ?? 0);
                  const used = b.used_count != null ? Number(b.used_count) : (Number.isFinite(total) ? Math.max(0, total - rem) : null);
                  return (
                    <div key={b.id || idx}>
                      <strong>{b.package_name || b.service_name || 'Active Plan'}</strong>:{' '}
                      {Number.isFinite(total) ? `Purchased ${total} · ` : ''}
                      {used !== null ? `Used ${used} · ` : ''}
                      <strong>{rem} remaining</strong> · Valid until{' '}
                      {b.end_date ? formatIstDateDisplay(b.end_date, { compact: true }) : 'Open'}
                    </div>
                  );
                })}
                <p className="text-[10.5px] text-amber-800">
                  Tip: Purchasing a new package creates an additional plan; use &ldquo;Open Active Plan to Schedule&rdquo; if this visit should consume an existing included credit.
                </p>
              </div>
            </div>
          ) : null}

          {/* FLOW A — VEHICLE PACKAGE */}
          {flow === 'package' && form.assetType === 'vehicle' ? (
            <div className="space-y-3">
              {catalogueError ? (
                <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 flex items-center justify-between gap-2">
                  <span>{catalogueError}</span>
                  {onRetryCatalogue ? (
                    <Button type="button" size="xs" variant="secondary" onClick={onRetryCatalogue}>
                      Retry
                    </Button>
                  ) : null}
                </div>
              ) : null}
              <Select
                label="Package / Subscription"
                required
                value={form.packageId}
                options={[
                  {
                    value: '',
                    label: packagesLoading
                      ? 'Loading packages…'
                      : vehiclePackages.length
                        ? 'Select Package / Subscription'
                        : 'No active vehicle packages available for this city',
                  },
                  ...vehiclePackages.map((p) => ({
                    value: p.id,
                    label: p.name,
                  })),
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
                    {packagePriceMeta ? (
                      <span>{packagePriceMeta.label}</span>
                    ) : null}
                  </div>
                  <p className="text-sky-900">
                    Validity: <strong>{selectedPackage.validity_days || 30} days</strong> · Includes:{' '}
                    {(selectedPackage.items || [])
                      .map((it) => `${it.service_name || 'Service'} (${it.frequency || 'one_time'} × ${it.quantity || 1})`)
                      .join(', ') || 'Included services configured in pricing'}
                  </p>
                  <p className="text-[11px] text-sky-800">
                    Final payable amount is confirmed when the booking is created.
                  </p>
                </div>
              ) : null}

              {packageHasDcc ? (
                <div className="space-y-3">
                {Number(selectedPackage?.validity_days || 30)>=28 && Number(selectedPackage?.validity_days || 30)<=31 ?
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={form.autoRenew} onChange={(e) => setForm(f => ({...f,autoRenew:e.target.checked}))} /> Auto-renew DCC each monthly cycle</label> :
                <div className="text-xs text-slate-600">Fixed-duration DCC package; monthly auto-renew is not applicable.</div>}
                <p className="text-xs text-slate-500">If enabled, the next cycle activates automatically unless renewal is stopped.</p>
                <Select
                  label="Assigned DCC Staff (Optional)"
                  value={form.assignedDccStaffId}
                  options={dccStaffOptions}
                  hint="Unassigned DCC vehicles appear in Route Planning (/admin/routes)."
                  onChange={(e) => setForm((f) => ({ ...f, assignedDccStaffId: e.target.value }))}
                />
                </div>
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
                      label: `${c.contract_number} · ${c.panel_count_snapshot ? `${c.panel_count_snapshot} panels` : 'panel count pending'} (ends ${extractIstDate(c.end_date)})`,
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
              {catalogueError ? (
                <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800 flex items-center justify-between gap-2">
                  <span>{catalogueError}</span>
                  {onRetryCatalogue ? (
                    <Button type="button" size="xs" variant="secondary" onClick={onRetryCatalogue}>
                      Retry
                    </Button>
                  ) : null}
                </div>
              ) : null}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Select
                  label="Service"
                  required
                  value={form.serviceId}
                  options={[
                    {
                      value: '',
                      label: servicesLoading
                        ? 'Loading services…'
                        : oneTimeServices.length
                          ? 'Select an individual service'
                          : 'No active individual services available for this city',
                    },
                    ...oneTimeServices.map((s) => ({
                      value: s.id,
                      label: s.name,
                    })),
                  ]}
                  onChange={(e) => {
                    const nextSvcId = e.target.value;
                    const nextSvc = oneTimeServices.find((s) => String(s.id) === String(nextSvcId)) || null;
                    const nextAssetType = nextSvc ? classifyService(nextSvc).assetType : '';
                    setForm((f) => ({
                      ...f,
                      serviceId: nextSvcId,
                      assetType: nextAssetType,
                      vehicleId: nextAssetType === 'vehicle' ? f.vehicleId : '',
                      solarId: nextAssetType === 'solar' ? f.solarId : '',
                      scheduledTime: '',
                      assignedStaffId: '',
                    }));
                  }}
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
                    {(() => {
                      const catLabel = DOMAIN_LABELS[classifyService(selectedService).domain];
                      return catLabel ? ` · ${catLabel}` : '';
                    })()}
                    {selectedService.duration_minutes ? ` · ${selectedService.duration_minutes} min` : ' · Duration not configured'}
                  </span>
                  {servicePriceMeta?.label ? (
                    <span className={`font-bold tabular-nums ${servicePriceMeta.status === 'resolved' ? 'text-emerald-900' : 'text-amber-800'}`}>
                      {servicePriceMeta.label}
                    </span>
                  ) : null}
                </div>
              ) : null}

              {isSolarOneTime ? (
                <p className="text-[11px] text-slate-600 rounded-md border border-slate-200 bg-slate-50 px-2.5 py-1.5">
                  Time slot is optional for solar cleaning. Leaving it blank saves the booking as <strong>Pending scheduling</strong>.
                </p>
              ) : null}

              {/* Real Embedded Slot Picker */}
              {form.serviceId ? (
                <EmbeddedSlotPicker
                  date={form.startDate}
                  serviceId={form.serviceId}
                  selectedTime={form.scheduledTime}
                  onSelectTime={(time) => setForm((f) => ({ ...f, scheduledTime: time }))}
                />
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

          </div>}
          {step === 2 && <div className="space-y-4">
          <h3 className="font-semibold text-base text-slate-900 dark:text-slate-100">Review &amp; Checkout</h3>
          <dl className="rounded-lg border border-slate-200 dark:border-slate-700 divide-y divide-slate-200 dark:divide-slate-700 bg-white dark:bg-slate-900">{reviewRows.filter(([label, value]) => value != null && value !== '' && !['Estimated price', 'Payment status'].includes(label)).map(([label,value]) => <div key={label} className="grid grid-cols-[minmax(100px,1fr)_2fr] gap-3 px-3 py-2"><dt className="text-xs text-slate-600 dark:text-slate-400">{label}</dt><dd className="text-xs font-medium text-slate-900 dark:text-slate-100 break-words">{value}</dd></div>)}</dl>
          {flow === 'package' && form.assetType === 'solar' && form.solarBookingMode === 'existing_amc' ? (
            <div className="rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/40 px-3 py-2.5 text-xs text-sky-900 dark:text-sky-200 flex items-start gap-2">
              <AppIcon name="verified" size={16} className="shrink-0 mt-0.5 text-sky-600" />
              <div>
                <p className="font-semibold">Covered by existing Solar AMC contract — no duplicate charge</p>
                <p className="text-[11px] opacity-90">This schedules a visit against the selected active AMC entitlement without generating a duplicate bill or payment requirement.</p>
              </div>
            </div>
          ) : (
            <BookingCheckoutSection
              value={checkoutState}
              onChange={setCheckoutState}
              customerId={form.customerId}
              businessUnitId={profile?.business_unit_id || selectedCustomerSnapshot?.business_unit_id || ''}
              serviceLabel={
                flow === 'package' && form.assetType === 'solar'
                  ? (selectedSolarOffering?.label || 'Solar AMC Plan')
                  : flow === 'package'
                    ? (selectedPackage?.name || 'Package')
                    : (selectedService?.name || 'One-Time Service')
              }
              assetLabel={
                effectiveAssetType === 'solar'
                  ? (selectedSolar ? `${selectedSolar.site_label || 'Solar Site'} (${selectedSolar.panel_count} panels)` : '')
                  : (selectedVehicle ? (selectedVehicle.registration_no || selectedVehicle.car_model || 'Vehicle') : '')
              }
              baseAmount={
                flow === 'package' && form.assetType === 'solar'
                  ? Number(solarQuotePreview?.totalAmount || 0)
                  : Number((flow === 'package' ? packagePriceDisplay : servicePriceDisplay) || 0)
              }
              addonsTotal={0}
              docType="standard_service_bill"
              onContextLoaded={setCheckoutContext}
            />
          )}
          <Textarea
            label="Notes / Instructions (Optional)"
            rows={2}
            placeholder="Special requests, parking instructions, etc."
            value={form.notes}
            onChange={(e) => setForm((f) => ({ ...f, notes: e.target.value }))}
          />
          </div>}
        </form>
      )}
    </Dialog>
  );
}

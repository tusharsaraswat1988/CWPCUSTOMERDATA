import React, { useState, useEffect, useRef, useMemo } from 'react';
import { restRequest, formatCurrency, formatIstDate } from '../lib/apiClient';
import { formatIstDateDisplay, formatIstTime } from '../lib/dateTime';
import {
  DEFAULT_SOLAR_PANEL_WATTS,
  classifyPackage,
  formatSolarPanelsLabel,
  isPackageEligible,
  isServiceEligible,
  resolveItemPricing,
  resolveSolarPanelInfo,
} from '../lib/serviceClassification';
import { isStaffActive, staffMatchesCategory } from '../lib/staffFilters';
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

function formatSuccessSummary(baseMsg, res) {
  const s = res?.settlement;
  const docPart = s?.billingDocument?.documentNumber ? ` · Bill ${s.billingDocument.documentNumber}` : '';
  const payPart = s?.payment?.receiptNumber ? ` · Receipt ${s.payment.receiptNumber}` : '';
  return `${baseMsg}${docPart}${payPart}`;
}

function getStaffChips(st) {
  const chips = [];
  if (st.workloadCount > 0) {
    chips.push({ label: `${st.workloadCount} job${st.workloadCount === 1 ? '' : 's'}`, tone: 'neutral', title: `${st.workloadCount} scheduled job(s) on this date` });
  }
  if (st.dccAssigned) {
    chips.push({
      label: 'DCC route',
      tone: 'warning',
      title: st.dccRoutes?.length ? `Active DCC route: ${st.dccRoutes.join(', ')}` : 'Assigned to active DCC route',
    });
  }
  if ((st.warnings || []).some((w) => /attendance|check-in/i.test(w))) {
    chips.push({ label: 'No check-in', tone: 'warning', title: 'Same-day attendance check-in not yet recorded' });
  }
  return chips;
}

function isRecurringDccBooking(b, packages = [], services = []) {
  const f = String(b?.frequency || '').toLowerCase();
  if (f === 'daily' || f === 'alternate') return true;
  const rc = String(b?.resolved_category || b?.service_category || '').toLowerCase();
  if (rc === 'dcc' || rc === 'daily_car_cleaning') return true;
  if (b?.route_id) return true;
  if (/\bdcc\b|daily\s*car\s*clean/i.test(String(b?.package_name || ''))) return true;
  if (/\bdcc\b|daily\s*car\s*clean/i.test(String(b?.service_name || ''))) return true;
  if (b?.package_id) {
    const pkg = packages.find((p) => String(p.id) === String(b.package_id));
    if (pkg) {
      if (pkg.includes_dcc) return true;
      if (pkg.main_service_id) {
        const mainSvc = services.find((s) => String(s.id) === String(pkg.main_service_id));
        const mc = String(mainSvc?.category || '').toLowerCase();
        if (mc === 'dcc' || mc === 'daily_car_cleaning') return true;
      }
      if (/\bdcc\b|daily\s*car\s*clean/i.test(String(pkg.name || ''))) return true;
    }
  }
  if (b?.service_id) {
    const svc = services.find((s) => String(s.id) === String(b.service_id));
    const sc = String(svc?.category || '').toLowerCase();
    if (sc === 'dcc' || sc === 'daily_car_cleaning') return true;
  }
  return false;
}

function isDccEntitlement(e) {
  const cat = String(e?.service_category || '').toLowerCase();
  const mode = String(e?.cadence_mode || '').toLowerCase();
  return cat === 'dcc' || cat === 'daily_car_cleaning' || mode === 'dcc_recurring';
}

/**
 * Unified Context-Aware Booking, Package Purchase, Entitlement Scheduling & Staff Assignment Dialog
 *
 * Modes: new_booking | schedule_entitlement | assign_job | reassign_job | edit_booking | reschedule_job
 * Commercial modes inside new_booking:
 *   - one_time_paid        : One-Time Car Wash / Detailing / Solar service (atomic booking + slot + staff + checkout)
 *   - new_package          : Vehicle Package / DCC Subscription OR Solar AMC Quote -> Contract -> Activate + checkout
 *   - existing_entitlement : Redeem active Vehicle package visit OR active Solar AMC contract visit (zero charge)
 */
export function JobBookingAssignmentDialog({
  open,
  onClose,
  mode = 'new_booking',
  initialCommercialMode = null,
  initialCustomerId = null,
  initialAssetType = null,
  initialVehicleId = null,
  initialSolarId = null,
  initialServiceId = null,
  initialPackageId = null,
  initialSolarPlanTarget = null,
  initialLocationId = null,
  initialBookingId = null,
  initialConsumableId = null,
  initialJob = null,
  initialDate = null,
  initialTime = null,
  initialStaffId = null,
  initialDccStaffId = null,
  initialNotes = '',
  handoffQueueMeta = null,
  catalogueError = '',
  onRetryCatalogue = null,
  packages = [],
  services = [],
  staffList = [],
  onSuccess,
}) {
  const isJobMode = mode === 'assign_job' || mode === 'reassign_job' || mode === 'reschedule_job';
  const meta = MODE_META[mode] || MODE_META.new_booking;

  // Customer search state
  const [customerSearch, setCustomerSearch] = useState('');
  const [customerResults, setCustomerResults] = useState([]);
  const [recentCustomers, setRecentCustomers] = useState([]);
  const [loadingRecentCustomers, setLoadingRecentCustomers] = useState(false);
  const [searchingCust, setSearchingCust] = useState(false);
  const [customerSearchError, setCustomerSearchError] = useState('');

  // Canonical customer context
  const [customerId, setCustomerId] = useState(initialCustomerId || initialJob?.customer_id || '');
  const [context, setContext] = useState(null);
  const [contextVersion, setContextVersion] = useState(0);
  const [loadingCtx, setLoadingCtx] = useState(false);
  const [ctxError, setCtxError] = useState('');

  // Asset & inline solar creation
  const [assetType, setAssetType] = useState(initialAssetType || initialJob?.asset_type || 'vehicle');
  const [vehicleId, setVehicleId] = useState(initialVehicleId || initialJob?.vehicle_id || '');
  const [solarId, setSolarId] = useState(initialSolarId || initialJob?.solar_id || '');
  const [addingSolarSite, setAddingSolarSite] = useState(false);
  const [newSolarForm, setNewSolarForm] = useState({ siteLabel: '', panelCount: '', kwLoad: '', isEstimated: true });
  const [savingSolarSite, setSavingSolarSite] = useState(false);
  const [solarSiteError, setSolarSiteError] = useState('');
  const [addingVehicle, setAddingVehicle] = useState(false);
  const [newVehicleForm, setNewVehicleForm] = useState({ platePending: false, registrationNo: '', carModel: '', carColor: '', seaterType: '5_seater' });
  const [savingVehicle, setSavingVehicle] = useState(false);
  const [vehicleFormError, setVehicleFormError] = useState('');

  // Commercial basis & selection
  const [commercialMode, setCommercialMode] = useState(
    mode === 'schedule_entitlement' ? 'existing_entitlement' : (initialCommercialMode || 'one_time_paid')
  );
  const [serviceId, setServiceId] = useState(initialServiceId || initialJob?.service_id || '');
  const [packageId, setPackageId] = useState(initialPackageId || '');
  const [packageAutoRenew, setPackageAutoRenew] = useState(true);
  const [sharedVehicleIds, setSharedVehicleIds] = useState([]);
  const [assignedDccStaffId, setAssignedDccStaffId] = useState('');

  // Existing entitlements & Solar AMC contracts
  const [consumableId, setConsumableId] = useState(initialConsumableId || initialJob?.consumable_id || '');
  const [solarContracts, setSolarContracts] = useState([]);
  const [loadingSolarContracts, setLoadingSolarContracts] = useState(false);
  const [solarContractsError, setSolarContractsError] = useState('');
  const [solarContractId, setSolarContractId] = useState('');

  // New Solar Package / AMC Quote
  const [solarPlanTarget, setSolarPlanTarget] = useState('');
  const [solarVisitsCount, setSolarVisitsCount] = useState('1');
  const [solarFrequency, setSolarFrequency] = useState('quarterly');
  const [solarCustomDates, setSolarCustomDates] = useState('');
  const [solarQuotePreview, setSolarQuotePreview] = useState(null);
  const [loadingSolarQuote, setLoadingSolarQuote] = useState(false);
  const [solarQuoteError, setSolarQuoteError] = useState('');

  // Address, schedule, staff, notes
  const [locationId, setLocationId] = useState(initialLocationId || initialJob?.location_id || '');
  const [scheduledDate, setScheduledDate] = useState(
    initialDate || (initialJob?.scheduled_date ? String(initialJob.scheduled_date).slice(0, 10) : getTodayIst())
  );
  const [scheduledTime, setScheduledTime] = useState(
    initialTime || (initialJob?.scheduled_time ? String(initialJob.scheduled_time).slice(0, 5) : '')
  );
  const [staffId, setStaffId] = useState(initialStaffId || '');
  const [notes, setNotes] = useState('');
  const [showNotes, setShowNotes] = useState(Boolean(initialNotes));
  const [showUnavailableStaff, setShowUnavailableStaff] = useState(false);
  const [reason, setReason] = useState('');

  // Checkout state
  const [checkoutState, setCheckoutState] = useState(() => createDefaultCheckoutState());
  const [checkoutContext, setCheckoutContext] = useState(null);

  // Server checks & errors (never silently swallowed)
  const [serviceability, setServiceability] = useState(null);
  const [loadingSvcbl, setLoadingSvcbl] = useState(false);
  const [serviceabilityError, setServiceabilityError] = useState('');
  const [slotsData, setSlotsData] = useState(null);
  const [loadingSlots, setLoadingSlots] = useState(false);
  const [slotsError, setSlotsError] = useState('');
  const [staffData, setStaffData] = useState(null);
  const [loadingStaff, setLoadingStaff] = useState(false);
  const [staffError, setStaffError] = useState('');
  const [validation, setValidation] = useState(null);
  const [validationError, setValidationError] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  const [idemKey, setIdemKey] = useState(() => makeIdemKey(mode));

  const ctxAbort = useRef(null);
  const svcblAbort = useRef(null);
  const slotsAbort = useRef(null);
  const staffAbort = useRef(null);
  const valAbort = useRef(null);
  const dialogRef = useRef(null);

  // Use native HTML <dialog> Top Layer so JobBookingAssignmentDialog NEVER renders
  // behind Customer 360 Drawer or any other native <dialog>.
  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
      window.dispatchEvent(new Event('cwp:dialog-opened'));
    } else if (!open && el.open) {
      el.close();
    }
  }, [open]);

  useEffect(() => {
    const el = dialogRef.current;
    if (!el) return;
    const handleCancel = (e) => {
      e.preventDefault();
      if (!submitting) onClose?.();
    };
    const handleClose = () => {
      el.returnValue = '';
    };
    el.addEventListener('cancel', handleCancel);
    el.addEventListener('close', handleClose);
    return () => {
      el.removeEventListener('cancel', handleCancel);
      el.removeEventListener('close', handleClose);
    };
  }, [open, submitting, onClose]);

  // Reset & sync dialog open state
  useEffect(() => {
    if (!open) return;
    setSubmitError('');
    setCustomerSearch('');
    setCustomerResults([]);
    setSearchingCust(false);
    setCustomerSearchError('');
    setContext(null);
    setCtxError('');
    setAddingSolarSite(false);
    setNewSolarForm({ siteLabel: '', panelCount: '', kwLoad: '', isEstimated: true });
    setSolarSiteError('');
    setAddingVehicle(false);
    setNewVehicleForm({ platePending: false, registrationNo: '', carModel: '', carColor: '', seaterType: '5_seater' });
    setVehicleFormError('');
    setSolarContracts([]);
    setSolarContractsError('');
    setSolarContractId('');
    setSolarPlanTarget(initialSolarPlanTarget || '');
    setSolarVisitsCount('1');
    setSolarFrequency('quarterly');
    setSolarCustomDates('');
    setSolarQuotePreview(null);
    setSolarQuoteError('');
    setPackageId(initialPackageId || '');
    setPackageAutoRenew(true);
    setSharedVehicleIds([]);
    setAssignedDccStaffId(initialDccStaffId || '');
    setServiceability(null);
    setServiceabilityError('');
    setSlotsData(null);
    setSlotsError('');
    setStaffData(null);
    setStaffError('');
    setValidation(null);
    setValidationError('');
    setCheckoutState(createDefaultCheckoutState());
    setCheckoutContext(null);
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
    setStaffId(initialStaffId || '');
    setNotes(initialNotes || '');
    setShowNotes(Boolean(initialNotes));
    setShowUnavailableStaff(false);
    setReason('');
    setCommercialMode(
      mode === 'schedule_entitlement'
        ? 'existing_entitlement'
        : (initialCommercialMode || 'one_time_paid')
    );
  }, [
    open,
    mode,
    initialCommercialMode,
    initialCustomerId,
    initialAssetType,
    initialVehicleId,
    initialSolarId,
    initialServiceId,
    initialPackageId,
    initialSolarPlanTarget,
    initialLocationId,
    initialConsumableId,
    initialJob,
    initialDate,
    initialTime,
    initialStaffId,
    initialDccStaffId,
    initialNotes,
  ]);

  // Load recent active customers so the initial Step 1 screen is immediately actionable
  useEffect(() => {
    if (!open || isJobMode || customerId) return;
    const ctrl = new AbortController();
    setLoadingRecentCustomers(true);
    restRequest('/api/v1/crm/customers?limit=6&includeSummary=false', { signal: ctrl.signal })
      .then((res) => {
        if (!ctrl.signal.aborted) {
          setRecentCustomers((res?.customers || res?.items || []).filter((c) => c.is_active !== false && !c.is_lead));
        }
      })
      .catch(() => {
        if (!ctrl.signal.aborted) setRecentCustomers([]);
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoadingRecentCustomers(false);
      });
    return () => ctrl.abort();
  }, [open, isJobMode, customerId]);

  // Customer search (canonical /api/v1/crm/customers server-side search API)
  useEffect(() => {
    if (!open || isJobMode || customerId) return;
    const q = customerSearch.trim();
    if (q.length < 2) {
      setCustomerResults([]);
      setSearchingCust(false);
      setCustomerSearchError('');
      return;
    }
    const ctrl = new AbortController();
    setSearchingCust(true);
    setCustomerSearchError('');
    const t = setTimeout(() => {
      restRequest(`/api/v1/crm/customers?search=${encodeURIComponent(q)}&limit=20&includeSummary=false`, { signal: ctrl.signal })
        .then((res) => {
          if (ctrl.signal.aborted) return;
          setCustomerResults(res?.customers || res?.items || []);
        })
        .catch((err) => {
          if (ctrl.signal.aborted || err?.name === 'AbortError') return;
          setCustomerResults([]);
          setCustomerSearchError(err?.message || 'Customer search failed. Please retry.');
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setSearchingCust(false);
        });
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
      setLoadingCtx(false);
      return;
    }
    ctxAbort.current?.abort();
    const ctrl = new AbortController();
    ctxAbort.current = ctrl;
    setLoadingCtx(true);
    setCtxError('');
    restRequest(`/api/v1/bookings/context?customerId=${encodeURIComponent(customerId)}&date=${encodeURIComponent(scheduledDate)}`, { signal: ctrl.signal })
      .then((res) => {
        if (ctrl.signal.aborted) return;
        setContext(res);
        if (!isJobMode) {
          const activeLocs = (res?.locations || []).filter((l) => l.is_active !== false);
          if (!locationId && activeLocs.length === 1) {
            setLocationId(activeLocs[0].id);
          }
          // Auto-select the only active asset so existing packages & pricing show immediately
          const activeVehs = (res?.vehicles || []).filter((v) => v.is_active !== false);
          const activeSols = (res?.solarInstallations || []).filter((s) => s.is_active !== false);
          if (!vehicleId && !solarId) {
            if (activeVehs.length === 1 && activeSols.length === 0) {
              setAssetType('vehicle');
              setVehicleId(activeVehs[0].id);
              if (!locationId && activeVehs[0].location_id && activeLocs.length > 1) {
                setLocationId(activeVehs[0].location_id);
              }
            } else if (activeVehs.length === 0 && activeSols.length === 1) {
              setAssetType('solar');
              setSolarId(activeSols[0].id);
              if (!locationId && activeSols[0].location_id && activeLocs.length > 1) {
                setLocationId(activeSols[0].location_id);
              }
            } else if (assetType === 'vehicle' && activeVehs.length === 1) {
              setVehicleId(activeVehs[0].id);
              if (!locationId && activeVehs[0].location_id && activeLocs.length > 1) {
                setLocationId(activeVehs[0].location_id);
              }
            } else if (assetType === 'solar' && activeSols.length === 1) {
              setSolarId(activeSols[0].id);
              if (!locationId && activeSols[0].location_id && activeLocs.length > 1) {
                setLocationId(activeSols[0].location_id);
              }
            }
          }
        }
      })
      .catch((err) => {
        if (!ctrl.signal.aborted && err?.name !== 'AbortError') {
          setCtxError(err?.message || 'Could not load customer booking context.');
        }
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoadingCtx(false);
      });
    return () => ctrl.abort();
  }, [open, customerId, scheduledDate, contextVersion]);

  // Load active Solar AMC contracts when customer + solar assetType selected
  useEffect(() => {
    if (!open || isJobMode || !customerId || assetType !== 'solar') {
      setSolarContracts([]);
      setSolarContractsError('');
      setLoadingSolarContracts(false);
      return;
    }
    const ctrl = new AbortController();
    setLoadingSolarContracts(true);
    setSolarContractsError('');
    restRequest(`/api/v1/contracts?contractType=solar_amc&customerId=${encodeURIComponent(customerId)}`, { signal: ctrl.signal })
      .then((res) => {
        if (ctrl.signal.aborted) return;
        setSolarContracts(res?.contracts || []);
      })
      .catch((err) => {
        if (ctrl.signal.aborted || err?.name === 'AbortError') return;
        setSolarContracts([]);
        setSolarContractsError(err?.message || 'Could not load Solar AMC contracts.');
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoadingSolarContracts(false);
      });
    return () => ctrl.abort();
  }, [open, isJobMode, customerId, assetType, contextVersion]);

  // Reset dependent state when switching customer
  const handleSelectCustomer = (cust) => {
    setCustomerId(cust.id);
    setCustomerSearch('');
    setCustomerResults([]);
    setCustomerSearchError('');
    setVehicleId('');
    setSolarId('');
    setServiceId('');
    setPackageId('');
    setAssignedDccStaffId('');
    setLocationId('');
    setConsumableId('');
    setSolarContractId('');
    setSolarPlanTarget('');
    setSolarQuotePreview(null);
    setSolarQuoteError('');
    setAddingSolarSite(false);
    setSolarSiteError('');
    setStaffId('');
    setServiceability(null);
    setServiceabilityError('');
    setSlotsData(null);
    setSlotsError('');
    setStaffData(null);
    setStaffError('');
    setValidation(null);
    setValidationError('');
    setCheckoutState(createDefaultCheckoutState());
    setCheckoutContext(null);
  };

  // Serviceability validation on location / service / date change
  useEffect(() => {
    if (!open || isJobMode || !customerId || !locationId) {
      setServiceability(null);
      setServiceabilityError('');
      setLoadingSvcbl(false);
      return;
    }
    svcblAbort.current?.abort();
    const ctrl = new AbortController();
    svcblAbort.current = ctrl;
    setLoadingSvcbl(true);
    setServiceabilityError('');
    restRequest('/api/v1/bookings/serviceability', {
      method: 'POST',
      body: {
        customerId,
        locationId,
        serviceId: (commercialMode === 'one_time_paid' || commercialMode === 'existing_entitlement') ? (serviceId || null) : null,
        scheduledDate,
        businessUnitId: context?.customer?.business_unit_id || null,
        strictForNewConfirmation: false,
      },
      signal: ctrl.signal,
    })
      .then((res) => {
        if (!ctrl.signal.aborted) setServiceability(res);
      })
      .catch((err) => {
        if (ctrl.signal.aborted || err?.name === 'AbortError') return;
        setServiceability(null);
        setServiceabilityError(err?.message || 'Could not verify address serviceability.');
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoadingSvcbl(false);
      });
    return () => ctrl.abort();
  }, [open, isJobMode, customerId, locationId, serviceId, commercialMode, scheduledDate, context?.customer?.business_unit_id]);

  // Derived flags
  const isEntitlementScheduleFlow =
    mode === 'schedule_entitlement' || (mode === 'new_booking' && commercialMode === 'existing_entitlement');
  const isNewPackageFlow = mode === 'new_booking' && commercialMode === 'new_package';
  const isOneTimeFlow = mode === 'new_booking' && commercialMode === 'one_time_paid';
  const isSolarAmcSchedule = isEntitlementScheduleFlow && assetType === 'solar' && Boolean(solarContractId) && !consumableId;
  const needsSlotAndStaffPicker =
    isJobMode ||
    isOneTimeFlow ||
    (isEntitlementScheduleFlow && !isSolarAmcSchedule);

  // Slot capacity lookup
  useEffect(() => {
    if (!open || !needsSlotAndStaffPicker || !scheduledDate || !serviceId) {
      setSlotsData(null);
      setSlotsError('');
      setLoadingSlots(false);
      return;
    }
    slotsAbort.current?.abort();
    const ctrl = new AbortController();
    slotsAbort.current = ctrl;
    setLoadingSlots(true);
    setSlotsError('');
    const params = new URLSearchParams({ date: scheduledDate, serviceId });
    const bu = context?.customer?.business_unit_id;
    const loc = (context?.locations || []).find((l) => String(l.id) === String(locationId));
    if (bu) params.set('businessUnitId', bu);
    if (loc?.city_id) params.set('cityId', loc.city_id);
    if (loc?.zone_id) params.set('zoneId', loc.zone_id);
    restRequest(`/api/v1/bookings/slots?${params.toString()}`, { signal: ctrl.signal })
      .then((res) => {
        if (!ctrl.signal.aborted) setSlotsData(res);
      })
      .catch((err) => {
        if (ctrl.signal.aborted || err?.name === 'AbortError') return;
        setSlotsData(null);
        setSlotsError(err?.message || 'Could not load available time slots.');
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoadingSlots(false);
      });
    return () => ctrl.abort();
  }, [open, needsSlotAndStaffPicker, scheduledDate, serviceId, locationId, context]);

  // Ranked staff availability lookup — only runs once a service/job is chosen
  const canQueryStaff = Boolean(
    open &&
    needsSlotAndStaffPicker &&
    mode !== 'reschedule_job' &&
    scheduledDate &&
    (isJobMode || serviceId || consumableId)
  );
  useEffect(() => {
    if (!canQueryStaff) {
      setStaffData(null);
      setStaffError('');
      setLoadingStaff(false);
      return;
    }
    staffAbort.current?.abort();
    const ctrl = new AbortController();
    staffAbort.current = ctrl;
    setLoadingStaff(true);
    setStaffError('');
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
      .then((res) => {
        if (!ctrl.signal.aborted) setStaffData(res);
      })
      .catch((err) => {
        if (ctrl.signal.aborted || err?.name === 'AbortError') return;
        setStaffData(null);
        setStaffError(err?.message || 'Could not load staff availability.');
      })
      .finally(() => {
        if (!ctrl.signal.aborted) setLoadingStaff(false);
      });
    return () => ctrl.abort();
  }, [canQueryStaff, scheduledDate, scheduledTime, serviceId, locationId, context, initialJob?.id, initialJob?.service_category]);

  // Full readiness validation for one-time & vehicle package bookings
  useEffect(() => {
    if (!open || isJobMode || !customerId || !locationId) {
      setValidation(null);
      setValidationError('');
      return;
    }
    const shouldValidateOneTime = isOneTimeFlow && Boolean(serviceId);
    const shouldValidateVehiclePackage = isNewPackageFlow && assetType === 'vehicle' && Boolean(packageId);
    const shouldValidateEntitlement = isEntitlementScheduleFlow && Boolean(consumableId) && Boolean(serviceId);
    if (!shouldValidateOneTime && !shouldValidateVehiclePackage && !shouldValidateEntitlement) {
      setValidation(null);
      setValidationError('');
      return;
    }
    valAbort.current?.abort();
    const ctrl = new AbortController();
    valAbort.current = ctrl;
    setValidationError('');
    restRequest('/api/v1/bookings/validate', {
      method: 'POST',
      body: {
        customerId,
        assetType,
        vehicleId: assetType === 'vehicle' ? vehicleId : null,
        solarId: assetType === 'solar' ? solarId : null,
        serviceId: (shouldValidateOneTime || shouldValidateEntitlement) ? (serviceId || null) : null,
        packageId: shouldValidateVehiclePackage ? (packageId || null) : null,
        locationId,
        scheduledDate,
        commercialMode,
        consumableId: shouldValidateEntitlement ? consumableId : null,
      },
      signal: ctrl.signal,
    })
      .then((res) => {
        if (!ctrl.signal.aborted) setValidation(res);
      })
      .catch((err) => {
        if (ctrl.signal.aborted || err?.name === 'AbortError') return;
        setValidation(null);
        setValidationError(err?.message || 'Could not run booking readiness validation.');
      });
    return () => ctrl.abort();
  }, [
    open,
    isJobMode,
    isOneTimeFlow,
    isNewPackageFlow,
    isEntitlementScheduleFlow,
    customerId,
    assetType,
    vehicleId,
    solarId,
    serviceId,
    packageId,
    locationId,
    scheduledDate,
    commercialMode,
    consumableId,
  ]);

  // Derived selections & catalogue filtering
  const customerCityId = context?.customer?.city_id || '';
  const customerBuId = context?.customer?.business_unit_id || '';

  const resolveBookingLabel = (b) => {
    if (!b) return 'Active Plan';
    if (b.package_name) return b.package_name;
    if (b.service_name) return b.service_name;
    const pkg = b.package_id ? (packages || []).find((p) => String(p.id) === String(b.package_id)) : null;
    if (pkg?.name) return pkg.name;
    const svc = b.service_id ? (services || []).find((s) => String(s.id) === String(b.service_id)) : null;
    if (svc?.name) return svc.name;
    return isRecurringDccBooking(b, packages, services) ? 'Daily Car Cleaning Plan' : 'Active Plan';
  };

  // Schedulable one-off visits vs active recurring DCC subscriptions
  const activeAssetEntitlements = useMemo(() => {
    const all = context?.entitlements || [];
    return all.filter((e) => {
      if (isDccEntitlement(e)) return false;
      if (Number(e.available_qty || 0) <= 0) return false;
      const eligibleIds = Array.isArray(e.eligible_asset_ids) ? e.eligible_asset_ids.map(String) : [];
      if (assetType === 'vehicle') {
        if (!vehicleId) return false;
        return String(e.vehicle_id) === String(vehicleId) || eligibleIds.includes(String(vehicleId));
      }
      if (!solarId) return false;
      return String(e.solar_id) === String(solarId) || eligibleIds.includes(String(solarId));
    });
  }, [context?.entitlements, assetType, vehicleId, solarId]);

  const expiredAssetExceptions = useMemo(() => {
    const all = context?.expiredExceptionEntitlements || [];
    return all.filter((e) => {
      const eligibleIds = Array.isArray(e.eligible_asset_ids) ? e.eligible_asset_ids.map(String) : [];
      if (assetType === 'vehicle') {
        if (!vehicleId) return true;
        return eligibleIds.length === 0 || eligibleIds.includes(String(vehicleId)) || String(e.vehicle_id) === String(vehicleId);
      }
      if (!solarId) return true;
      return eligibleIds.length === 0 || eligibleIds.includes(String(solarId)) || String(e.asset_id) === String(solarId);
    });
  }, [context?.expiredExceptionEntitlements, assetType, vehicleId, solarId]);

  const activeAssetRecurringPlans = useMemo(() => {
    if (assetType !== 'vehicle' || !vehicleId) return [];
    const fromBookings = (context?.activeBookings || []).filter(
      (b) => String(b.status || '').toLowerCase() === 'active' &&
        (!b.vehicle_id || String(b.vehicle_id) === String(vehicleId)) &&
        isRecurringDccBooking(b, packages, services)
    );
    const seen = new Set(fromBookings.map((b) => String(b.id)));
    const fromEntitlements = (context?.entitlements || [])
      .filter((e) => isDccEntitlement(e) && (!e.vehicle_id || String(e.vehicle_id) === String(vehicleId) || (Array.isArray(e.eligible_asset_ids) && e.eligible_asset_ids.map(String).includes(String(vehicleId)))) && e.booking_id && !seen.has(String(e.booking_id)))
      .map((e) => ({
        id: e.booking_id,
        package_id: null,
        service_id: e.service_id,
        label: e.package_name || e.service_name || 'Daily Car Cleaning Plan',
        frequency: e.frequency || 'daily',
        end_date: e.valid_until || null,
        route_name: null,
        route_staff_name: null,
      }));
    const fromContracts = (context?.activeDccContracts || [])
      .filter((c) => {
        const eligibleIds = Array.isArray(c.eligible_asset_ids) ? c.eligible_asset_ids.map(String) : [];
        return !c.asset_id || String(c.asset_id) === String(vehicleId) || eligibleIds.includes(String(vehicleId));
      })
      .map((c) => ({
        id: `contract:${c.id}`,
        package_id: null,
        service_id: null,
        label: c.package_name || (c.contract_number ? `DCC Contract (${c.contract_number})` : 'Daily Car Cleaning Contract'),
        contract_number: c.contract_number || null,
        frequency: c.service_frequency || 'daily',
        end_date: c.end_date || null,
        route_name: c.route_name || null,
        route_staff_name: c.assigned_staff_name || null,
        asset_sharing_mode: c.asset_sharing_mode || 'single',
        eligible_asset_count: Array.isArray(c.eligible_asset_ids) ? c.eligible_asset_ids.length : 1,
      }));
    const mappedBookings = fromBookings.map((b) => ({
      id: b.id,
      package_id: b.package_id,
      service_id: b.service_id,
      label: resolveBookingLabel(b),
      frequency: b.frequency || 'daily',
      end_date: b.end_date || null,
      route_name: b.route_name || null,
      route_staff_name: b.route_staff_name || null,
    }));
    const combined = [...mappedBookings, ...fromEntitlements];
    if (combined.length === 0 && fromContracts.length > 0) return fromContracts;
    return combined;
  }, [context?.activeBookings, context?.entitlements, context?.activeDccContracts, assetType, vehicleId, packages, services]);

  const activeSolarContractsForAsset = useMemo(() => {
    return (solarContracts || []).filter((c) => {
      if (!['active', 'visits_due'].includes(String(c.status || '').toLowerCase())) return false;
      if (Number(c.remaining_visits ?? c.planned_visits ?? 0) <= 0) return false;
      if (solarId && c.solar_installation_id && String(c.solar_installation_id) !== String(solarId)) return false;
      return true;
    });
  }, [solarContracts, solarId]);

  const activeMatchingVehicleBookings = useMemo(() => {
    if (!customerId || assetType !== 'vehicle' || !vehicleId) return [];
    return (context?.activeBookings || []).filter(
      (b) => String(b.status || '').toLowerCase() === 'active' && String(b.vehicle_id || '') === String(vehicleId)
    );
  }, [context?.activeBookings, customerId, assetType, vehicleId]);

  const existingOptionCount =
    activeAssetEntitlements.length +
    (assetType === 'solar' ? activeSolarContractsForAsset.length : activeAssetRecurringPlans.length);
  const isDccInfoOnly =
    isEntitlementScheduleFlow &&
    assetType === 'vehicle' &&
    activeAssetRecurringPlans.length > 0 &&
    activeAssetEntitlements.length === 0;
  const showSlotAndStaffPicker = needsSlotAndStaffPicker && !isDccInfoOnly;

  // If the selected asset has no usable plan/visit, don't trap the user in an empty "Use Existing Plan" tab
  useEffect(() => {
    if (
      open &&
      mode === 'new_booking' &&
      commercialMode === 'existing_entitlement' &&
      context &&
      !loadingSolarContracts &&
      existingOptionCount === 0
    ) {
      setCommercialMode('one_time_paid');
      setConsumableId('');
      setSolarContractId('');
    }
  }, [open, mode, commercialMode, context, loadingSolarContracts, existingOptionCount]);

  const selectedEntitlement = (context?.entitlements || []).find((e) => String(e.consumable_id) === String(consumableId));
  const selectedSolarContract = activeSolarContractsForAsset.find((c) => String(c.id) === String(solarContractId));
  const selectedVehicle = (context?.vehicles || []).find((v) => String(v.id) === String(vehicleId));
  const selectedSolar = (context?.solarInstallations || []).find((s) => String(s.id) === String(solarId));
  const selectedLocation = (context?.locations || []).find((l) => String(l.id) === String(locationId));
  const selectedService = services.find((s) => String(s.id) === String(serviceId));
  const selectedStaff = (staffData?.staff || []).find((s) => String(s.staffId) === String(staffId));

  const filteredServices = useMemo(() => {
    return (services || []).filter((s) => {
      if (!isServiceEligible(s, { cityId: customerCityId })) return false;
      const cat = String(s.category || '').toLowerCase();
      if (cat === 'dcc' || cat === 'daily_car_cleaning') return false;
      if (assetType === 'solar') return cat === 'solar' || cat === 'solar_cleaning';
      return cat !== 'solar' && cat !== 'solar_cleaning';
    });
  }, [services, assetType, customerCityId]);

  const vehiclePackages = useMemo(() => {
    return (packages || []).filter((p) => {
      if (!isPackageEligible(p, { cityId: customerCityId })) return false;
      const cls = classifyPackage(p);
      return cls.requiresVehicle || cls.unresolvedComposition;
    });
  }, [packages, customerCityId]);

  const selectedPackage = vehiclePackages.find((p) => String(p.id) === String(packageId)) || null;
  const packageHasDcc = useMemo(() => {
    if (!selectedPackage) return false;
    if (classifyPackage(selectedPackage).hasDcc) return true;
    const mainSvc = (services || []).find((s) => String(s.id) === String(selectedPackage.main_service_id || ''));
    const mainCat = String(mainSvc?.category || '').toLowerCase();
    return mainCat === 'dcc' || mainCat === 'daily_car_cleaning';
  }, [selectedPackage, services]);

  const dccStaffOptions = useMemo(() => {
    return (staffList || []).filter((s) => {
      if (!isStaffActive(s) || !staffMatchesCategory(s, 'dcc')) return false;
      if (customerBuId && s.business_unit_id && String(s.business_unit_id) !== String(customerBuId)) return false;
      if (customerCityId && s.city_id && String(s.city_id) !== String(customerCityId)) return false;
      return true;
    });
  }, [staffList, customerBuId, customerCityId]);

  const publishedSolarOptions = useMemo(() => {
    const out = [];
    for (const p of packages || []) {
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
        });
      }
    }
    for (const s of services || []) {
      if (!isServiceEligible(s, { cityId: customerCityId })) continue;
      const cat = String(s.category || '').toLowerCase();
      if (cat !== 'solar' && cat !== 'solar_cleaning') continue;
      const pubVer = (s.versions || []).find((v) => v.status === 'published');
      if (pubVer) {
        out.push({
          value: `service:${pubVer.id}`,
          label: `${s.name} — One-Time`,
          cfg: pubVer.config_json || {},
        });
      }
    }
    return out;
  }, [packages, services, customerCityId]);

  const selectedSolarOffering = publishedSolarOptions.find((o) => o.value === solarPlanTarget) || null;

  // Authoritative pricing calculation for Checkout
  const servicePriceMeta = useMemo(() => {
    if (!selectedService) return null;
    return resolveItemPricing(selectedService, {
      kind: 'service',
      vehicle: assetType === 'vehicle' ? selectedVehicle : null,
      solar: assetType === 'solar' ? selectedSolar : null,
    });
  }, [selectedService, assetType, selectedVehicle, selectedSolar]);

  const packagePriceMeta = useMemo(() => {
    if (!selectedPackage || !selectedVehicle) return null;
    return resolveItemPricing(selectedPackage, { kind: 'package', vehicle: selectedVehicle });
  }, [selectedPackage, selectedVehicle]);

  const checkoutBaseAmount = useMemo(() => {
    if (isOneTimeFlow) {
      if (validation?.commercial?.totalAmount != null) return Number(validation.commercial.totalAmount || 0);
      return servicePriceMeta?.status === 'resolved' ? Number(servicePriceMeta.amount || 0) : 0;
    }
    if (isNewPackageFlow && assetType === 'vehicle') {
      if (validation?.commercial?.totalAmount != null) return Number(validation.commercial.totalAmount || 0);
      return packagePriceMeta?.status === 'resolved' ? Number(packagePriceMeta.amount || 0) : 0;
    }
    if (isNewPackageFlow && assetType === 'solar') {
      return Number(solarQuotePreview?.totalAmount || 0);
    }
    return 0;
  }, [isOneTimeFlow, isNewPackageFlow, assetType, validation, servicePriceMeta, packagePriceMeta, solarQuotePreview]);

  const showCheckout =
    (isOneTimeFlow || isNewPackageFlow) &&
    Boolean(customerId) &&
    checkoutBaseAmount > 0;

  // Preview Solar quote helper
  const handleCalculateSolarQuote = async () => {
    if (!solarId || !solarPlanTarget || !customerId) return;
    setLoadingSolarQuote(true);
    setSolarQuoteError('');
    try {
      const [targetKind, versionId] = String(solarPlanTarget).split(':');
      const res = await restRequest('/api/v1/catalogue/pricing/quote', {
        method: 'POST',
        body: {
          ...(targetKind === 'package' ? { packageVersionId: versionId } : { serviceVersionId: versionId }),
          customerId,
          solarInstallationId: solarId,
          visitCount: Math.max(1, Number(solarVisitsCount || 1)),
        },
      });
      setSolarQuotePreview(res?.quote || res);
    } catch (err) {
      setSolarQuotePreview(null);
      setSolarQuoteError(err?.message || 'Unable to calculate Solar quote.');
    } finally {
      setLoadingSolarQuote(false);
    }
  };

  // Auto-calculate solar quote with AbortController whenever inputs are complete
  useEffect(() => {
    if (!open || !isNewPackageFlow || assetType !== 'solar' || !customerId || !solarId || !solarPlanTarget) {
      setLoadingSolarQuote(false);
      return;
    }
    const vc = Number(solarVisitsCount || 0);
    if (!Number.isInteger(vc) || vc < 1) return;
    const ctrl = new AbortController();
    setLoadingSolarQuote(true);
    setSolarQuoteError('');
    const t = setTimeout(() => {
      const [targetKind, versionId] = String(solarPlanTarget).split(':');
      restRequest('/api/v1/catalogue/pricing/quote', {
        method: 'POST',
        body: {
          ...(targetKind === 'package' ? { packageVersionId: versionId } : { serviceVersionId: versionId }),
          customerId,
          solarInstallationId: solarId,
          visitCount: Math.max(1, vc),
        },
        signal: ctrl.signal,
      })
        .then((res) => {
          if (!ctrl.signal.aborted) setSolarQuotePreview(res?.quote || res);
        })
        .catch((err) => {
          if (ctrl.signal.aborted || err?.name === 'AbortError') return;
          setSolarQuotePreview(null);
          setSolarQuoteError(err?.message || 'Unable to calculate Solar quote.');
        })
        .finally(() => {
          if (!ctrl.signal.aborted) setLoadingSolarQuote(false);
        });
    }, 120);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [open, isNewPackageFlow, assetType, customerId, solarId, solarPlanTarget, solarVisitsCount]);

  // Inline Solar installation create
  const handleSaveNewSolarSite = async () => {
    const pInfo = resolveSolarPanelInfo(newSolarForm);
    const rawPanels = String(newSolarForm.panelCount ?? '').trim();
    if (rawPanels !== '' && (!Number.isInteger(Number(rawPanels)) || Number(rawPanels) <= 0)) {
      setSolarSiteError('Panel count must be a positive integer.');
      return;
    }
    const rawKw = String(newSolarForm.kwLoad ?? '').trim();
    if (rawKw !== '' && (!Number.isFinite(Number(rawKw)) || Number(rawKw) <= 0)) {
      setSolarSiteError('Capacity (kW) must be greater than 0.');
      return;
    }
    if (!pInfo.panelCount) {
      setSolarSiteError('Enter Panel Count or Capacity (kW) to estimate panels.');
      return;
    }
    setSavingSolarSite(true);
    setSolarSiteError('');
    try {
      const notesTxt = pInfo.isEstimated && pInfo.kwLoad
        ? `Est. ~${pInfo.panelCount} panels from ${pInfo.kwLoad} kW (@ ${DEFAULT_SOLAR_PANEL_WATTS}W) — verify on-site`
        : undefined;
      const res = await restRequest('/api/v1/crm/solar-installations', {
        method: 'POST',
        body: {
          customerId,
          locationId: locationId || context?.locations?.[0]?.id || undefined,
          siteLabel: newSolarForm.siteLabel.trim() || 'Solar Rooftop',
          panelCount: pInfo.panelCount,
          isEstimated: Boolean(newSolarForm.isEstimated || pInfo.isEstimated),
          verificationStatus: (newSolarForm.isEstimated || pInfo.isEstimated) ? 'estimated' : 'unverified',
          kwLoad: pInfo.kwLoad || undefined,
          ...(notesTxt ? { notes: notesTxt } : {}),
        },
      });
      const createdId = res?.solarInstallation?.id;
      setAddingSolarSite(false);
      setNewSolarForm({ siteLabel: '', panelCount: '', kwLoad: '', isEstimated: true });
      setContextVersion((v) => v + 1);
      if (createdId) setSolarId(createdId);
    } catch (err) {
      setSolarSiteError(err?.message || 'Failed to add solar installation.');
    } finally {
      setSavingSolarSite(false);
    }
  };

  const handleSaveNewVehicle = async () => {
    const locId = locationId || context?.locations?.[0]?.id || '';
    if (!locId) {
      setVehicleFormError('Select or add a service location first.');
      return;
    }
    const cleanReg = newVehicleForm.platePending ? null : String(newVehicleForm.registrationNo || '').trim().toUpperCase();
    if (!newVehicleForm.platePending && !cleanReg) {
      setVehicleFormError('Enter a registration number or tick "Registration number not available yet".');
      return;
    }
    setSavingVehicle(true);
    setVehicleFormError('');
    try {
      const res = await restRequest('/api/v1/crm/vehicles', {
        method: 'POST',
        body: {
          vehicle: {
            customerId,
            locationId: locId,
            registrationNo: cleanReg,
            platePending: Boolean(newVehicleForm.platePending),
            carModel: newVehicleForm.carModel.trim() || null,
            carColor: newVehicleForm.carColor.trim() || null,
            seaterType: newVehicleForm.seaterType || '5_seater',
          },
        },
      });
      const createdId = res?.vehicle?.id;
      setAddingVehicle(false);
      setNewVehicleForm({ platePending: false, registrationNo: '', carModel: '', carColor: '', seaterType: '5_seater' });
      setContextVersion((v) => v + 1);
      if (createdId) setVehicleId(createdId);
      if (locId && !locationId) setLocationId(locId);
    } catch (err) {
      setVehicleFormError(err?.message || 'Failed to add vehicle.');
    } finally {
      setSavingVehicle(false);
    }
  };

  // Submission gate
  const canSubmit = useMemo(() => {
    if (submitting) return false;
    if (mode === 'assign_job' || mode === 'reassign_job') {
      return Boolean(initialJob?.id && staffId && selectedStaff?.available);
    }
    if (mode === 'reschedule_job') {
      return Boolean(initialJob?.id && scheduledDate && reason.trim());
    }
    if (!customerId || !locationId || !scheduledDate) return false;
    if (serviceability?.blocking) return false;
    if (isEntitlementScheduleFlow) {
      if (isSolarAmcSchedule) {
        return Boolean(solarId && solarContractId && scheduledDate);
      }
      if (!selectedEntitlement || !consumableId) return false;
      if (selectedEntitlement.source === 'entitlement_account') {
        return Boolean(
          selectedEntitlement.entitlement_account_id &&
          scheduledDate &&
          (!staffId || selectedStaff?.available)
        );
      }
      const bId = initialBookingId || selectedEntitlement?.booking_id;
      return Boolean(
        bId &&
        consumableId &&
        scheduledTime &&
        (!staffId || selectedStaff?.available)
      );
    }
    if (isNewPackageFlow) {
      if (assetType === 'solar') {
        const vc = Number(solarVisitsCount || 0);
        const customOk = solarFrequency !== 'custom' || Boolean(solarCustomDates.trim());
        return Boolean(
          solarId &&
          solarPlanTarget &&
          Number.isInteger(vc) &&
          vc >= 1 &&
          customOk &&
          solarQuotePreview &&
          Number(solarQuotePreview.totalAmount || 0) >= 0 &&
          !solarQuoteError
        );
      }
      return Boolean(
        vehicleId &&
        packageId &&
        (!validation || validation.ready)
      );
    }
    // one_time_paid
    return Boolean(
      ((assetType === 'vehicle' && vehicleId) || (assetType === 'solar' && solarId)) &&
      serviceId &&
      (!validation || validation.ready) &&
      (!staffId || selectedStaff?.available)
    );
  }, [
    submitting,
    mode,
    initialJob,
    staffId,
    selectedStaff,
    customerId,
    locationId,
    scheduledDate,
    scheduledTime,
    reason,
    serviceability,
    isEntitlementScheduleFlow,
    isSolarAmcSchedule,
    isNewPackageFlow,
    initialBookingId,
    selectedEntitlement,
    consumableId,
    assetType,
    vehicleId,
    solarId,
    serviceId,
    packageId,
    solarPlanTarget,
    solarVisitsCount,
    solarFrequency,
    solarCustomDates,
    solarQuotePreview,
    solarQuoteError,
    validation,
  ]);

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
        onSuccess?.(res, 'Staff assigned successfully.');
      } else if (mode === 'reassign_job') {
        res = await restRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(initialJob.id)}/reassign`, {
          method: 'POST',
          body: { newStaffId: staffId, reason: reason || 'Admin reassignment', idempotencyKey: idemKey },
        });
        onSuccess?.(res, 'Job reassigned successfully.');
      } else if (mode === 'reschedule_job') {
        res = await restRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(initialJob.id)}/reschedule`, {
          method: 'POST',
          body: { scheduledDate, scheduledTime: scheduledTime || null, staffId: staffId || undefined, reason, idempotencyKey: idemKey },
        });
        onSuccess?.(res, 'Appointment rescheduled successfully.');
      } else if (isEntitlementScheduleFlow) {
        if (isSolarAmcSchedule) {
          res = await restRequest(`/api/v1/contracts/${encodeURIComponent(solarContractId)}/solar-book-visit`, {
            method: 'POST',
            body: { scheduledDate, notes: notes || undefined },
          });
          onSuccess?.(res, 'Solar AMC visit scheduled (no additional charge).');
        } else if (selectedEntitlement?.source === 'entitlement_account' && selectedEntitlement?.entitlement_account_id) {
          res = await restRequest('/api/v1/bookings/service-jobs', {
            method: 'POST',
            body: {
              customerId,
              entitlementAccountId: selectedEntitlement.entitlement_account_id,
              serviceId: selectedEntitlement.service_id || serviceId || null,
              serviceCategory: selectedEntitlement.service_category || 'car_wash',
              serviceName: selectedEntitlement.service_name || null,
              locationId,
              vehicleId: assetType === 'vehicle' ? vehicleId : null,
              solarId: assetType === 'solar' ? solarId : null,
              scheduledDate,
              scheduledTime: scheduledTime || null,
              staffId: staffId || null,
              notes: notes || null,
              idempotencyKey: idemKey,
            },
          });
          onSuccess?.(res, 'Package visit scheduled (no additional charge).');
        } else {
          const bId = initialBookingId || selectedEntitlement?.booking_id;
          res = await restRequest(`/api/v1/bookings/${encodeURIComponent(bId)}/visits/schedule`, {
            method: 'POST',
            body: { consumableId, scheduledDate, scheduledTime, staffId: staffId || null, notes: notes || null, idempotencyKey: idemKey },
          });
          onSuccess?.(res, 'Package visit scheduled (no additional charge).');
        }
      } else {
        // Chargeable flows: validate checkout first
        if (checkoutBaseAmount > 0) {
          const checkoutErr = validateCheckoutState(checkoutState, checkoutBaseAmount, 0, checkoutContext);
          if (checkoutErr) {
            setSubmitError(checkoutErr);
            setSubmitting(false);
            return;
          }
        }
        const checkoutPayload = checkoutBaseAmount > 0
          ? buildCheckoutPayload(checkoutState, { skipAutoStatutory: true, docType: 'standard_service_bill' })
          : undefined;

        if (isNewPackageFlow && assetType === 'solar') {
          const [targetKind, versionId] = String(solarPlanTarget).split(':');
          const quoteRes = await restRequest('/api/v1/catalogue/pricing/quote', {
            method: 'POST',
            body: {
              ...(targetKind === 'package' ? { packageVersionId: versionId } : { serviceVersionId: versionId }),
              customerId,
              solarInstallationId: solarId,
              visitCount: Math.max(1, Number(solarVisitsCount || 1)),
              saveQuote: true,
            },
          });
          const savedQuoteId = quoteRes?.savedQuote?.id;
          if (!savedQuoteId) throw new Error('Failed to save Solar quote.');
          const contractRes = await restRequest('/api/v1/contracts/solar/from-quote', {
            method: 'POST',
            body: {
              quoteId: savedQuoteId,
              startDate: scheduledDate,
              serviceFrequency: solarFrequency,
              billingModel: 'advance',
            },
          });
          const contractId = contractRes?.contract?.id;
          if (!contractId) throw new Error('Failed to create Solar contract.');
          const customDatesList = solarFrequency === 'custom' && solarCustomDates.trim()
            ? solarCustomDates.split(',').map((d) => d.trim()).filter(Boolean)
            : null;
          res = await restRequest(`/api/v1/contracts/${encodeURIComponent(contractId)}/solar-activate`, {
            method: 'POST',
            body: {
              issueAdvanceInvoice: true,
              checkout: checkoutPayload,
              ...(customDatesList?.length ? { customVisitDates: customDatesList } : {}),
            },
          });
          onSuccess?.(res, formatSuccessSummary('Solar plan activated & visits scheduled', res));
        } else if (isNewPackageFlow) {
          const orderedEligibleVehicleIds = selectedPackage?.multi_asset_enabled
            ? Array.from(new Set([vehicleId, ...sharedVehicleIds].filter(Boolean)))
            : undefined;
          res = await restRequest('/api/v1/bookings/legacy-create', {
            method: 'POST',
            body: {
              customerId,
              assetType: 'vehicle',
              vehicleId,
              locationId,
              packageId,
              frequency: selectedPackage?.items?.[0]?.frequency || 'monthly',
              validityDays: Number(selectedPackage?.validity_days || 30),
              assignedDccStaffId: packageHasDcc && assignedDccStaffId ? assignedDccStaffId : undefined,
              autoRenew: packageHasDcc ? packageAutoRenew : undefined,
              eligibleVehicleIds: orderedEligibleVehicleIds && orderedEligibleVehicleIds.length > 1 ? orderedEligibleVehicleIds : undefined,
              startDate: scheduledDate,
              notes: notes || undefined,
              checkout: checkoutPayload,
              idempotencyKey: idemKey,
            },
          });
          onSuccess?.(res, formatSuccessSummary('Package booking created', res));
        } else {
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
          const ref = res?.booking?.booking_code || (res?.booking?.id ? `BK-${String(res.booking.id).slice(0, 8).toUpperCase()}` : '');
          onSuccess?.(res, formatSuccessSummary(ref ? `Service booked (${ref})` : 'Service booked', res));
        }
      }
      onClose?.();
    } catch (err) {
      setSubmitError(err?.message || 'Action failed. Please check availability and retry.');
      setIdemKey(makeIdemKey(mode));
    } finally {
      setSubmitting(false);
    }
  };

  const availableEligibleStaff = useMemo(() => {
    return (staffData?.staff || []).filter((st) => st.available && st.eligible !== false);
  }, [staffData]);

  const unavailableOrIneligibleStaff = useMemo(() => {
    return (staffData?.staff || []).filter((st) => !st.available || st.eligible === false);
  }, [staffData]);

  if (!open) return null;

  const badge = serviceability ? outcomeBadge(serviceability.outcome) : null;
  const assetReady = Boolean(isJobMode || (assetType === 'vehicle' ? vehicleId : solarId));
  const offeringReady = Boolean(
    isJobMode ||
    (isOneTimeFlow && serviceId) ||
    (isNewPackageFlow && (assetType === 'vehicle' ? packageId : (solarPlanTarget && solarQuotePreview))) ||
    (isEntitlementScheduleFlow && (consumableId || solarContractId))
  );
  const addressReady = Boolean(isJobMode || (locationId && serviceability && !serviceability.blocking));
  const staffReady = Boolean(
    mode === 'reschedule_job' ||
    (isNewPackageFlow) ||
    isSolarAmcSchedule ||
    (customerId && (!staffId || selectedStaff?.available) && (isJobMode || Boolean(staffData) || Boolean(serviceId) || Boolean(consumableId)))
  );

  const commercialLabel = isOneTimeFlow
    ? 'One-Time Paid Service'
    : isNewPackageFlow
      ? (assetType === 'solar' ? 'New Solar Plan / AMC' : 'New Package / Subscription')
      : isEntitlementScheduleFlow
        ? 'Existing Package / AMC (No Charge)'
        : meta.title;

  const offeringSummaryLabel = isEntitlementScheduleFlow
    ? (selectedEntitlement?.service_name || selectedEntitlement?.package_name || selectedSolarContract?.contract_number || '—')
    : isNewPackageFlow
      ? (assetType === 'solar' ? (selectedSolarOffering?.label || '—') : (selectedPackage?.name || '—'))
      : (selectedService?.name || initialJob?.service_name_snapshot || initialJob?.service_name || '—');

  const confirmCtaLabel = submitting
    ? 'Processing...'
    : isEntitlementScheduleFlow
      ? 'Schedule Visit'
      : (mode === 'new_booking' && checkoutBaseAmount > 0)
        ? getCheckoutConfirmLabel(checkoutState, checkoutBaseAmount, 0)
        : isNewPackageFlow
          ? (assetType === 'solar' ? 'Activate Solar Plan' : 'Create Package Booking')
          : meta.cta;

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby="jbad-title"
      className="cwp-dialog-sheet m-auto w-full h-dvh max-h-dvh sm:h-auto sm:max-h-[92vh] sm:w-[calc(100%-2rem)] sm:max-w-5xl rounded-none sm:rounded-2xl border border-[var(--cwp-border,#e2e8f0)] bg-[var(--cwp-surface,#ffffff)] text-[var(--cwp-text,#0f172a)] shadow-2xl overflow-hidden p-0"
      onClick={(e) => {
        if (e.target === dialogRef.current && !submitting) onClose?.();
      }}
    >
      <div className="flex flex-col w-full h-full max-h-dvh sm:max-h-[92vh] overflow-hidden">
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-[var(--cwp-border,#e2e8f0)] bg-[var(--cwp-surface-subtle,#f8fafc)] shrink-0">
          <div>
            <h2 id="jbad-title" className="text-base font-semibold leading-tight">{meta.title}</h2>
            <p className="text-xs text-[var(--cwp-text-muted,#64748b)] mt-0.5">
              Book a service, sell a plan, or schedule a package visit
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close dialog" className="cwp-icon-action rounded-lg p-1.5 hover:bg-black/5">
            <AppIcon name="close" size={18} />
          </button>
        </div>

        {/* Body — independent scrolling panes on desktop; single smooth scroll on mobile/tablet */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-y-auto lg:overflow-hidden">
          {/* Left Form Pane */}
          <div className="lg:flex-1 lg:min-h-0 lg:overflow-y-auto p-4 sm:p-5 space-y-4">
            {handoffQueueMeta && handoffQueueMeta.total > 1 ? (
              <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-3 py-2 text-xs text-blue-950 flex items-center justify-between gap-2">
                <span>
                  <strong>Onboarding Booking {handoffQueueMeta.current} of {handoffQueueMeta.total}:</strong> {handoffQueueMeta.label}
                </span>
              </div>
            ) : null}
            {catalogueError ? (
              <div role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 flex items-center justify-between gap-2">
                <span>{catalogueError}</span>
                {onRetryCatalogue ? (
                  <Button type="button" size="sm" variant="secondary" onClick={onRetryCatalogue}>
                    Retry
                  </Button>
                ) : null}
              </div>
            ) : null}
            {/* Compact 3-step flow guide */}
            {!isJobMode && (
              <div className="flex items-center gap-2 text-[11px] font-medium text-slate-500 flex-wrap pb-1 border-b border-[var(--cwp-border,#e2e8f0)]">
                {[
                  { num: '1', label: 'Customer', done: Boolean(customerId), active: !customerId },
                  { num: '2', label: 'Asset & service', done: Boolean(assetReady && offeringReady), active: Boolean(customerId && (!assetReady || !offeringReady)) },
                  { num: '3', label: isNewPackageFlow ? 'Start date & pay' : 'Schedule & staff', done: Boolean(canSubmit), active: Boolean(customerId && assetReady && offeringReady) },
                ].map((s, i) => (
                  <React.Fragment key={s.num}>
                    {i > 0 && <span className="text-slate-300">→</span>}
                    <span
                      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full ${
                        s.done
                          ? 'bg-emerald-50 text-emerald-700'
                          : s.active
                            ? 'bg-blue-50 text-blue-700 font-semibold'
                            : 'text-slate-400'
                      }`}
                    >
                      <span className={`w-4 h-4 rounded-full inline-flex items-center justify-center text-[10px] ${s.done ? 'bg-emerald-600 text-white' : s.active ? 'bg-blue-600 text-white' : 'bg-slate-200 text-slate-500'}`}>
                        {s.done ? '✓' : s.num}
                      </span>
                      {s.label}
                    </span>
                  </React.Fragment>
                ))}
              </div>
            )}

            {/* Customer */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--cwp-text-muted,#64748b)]">Customer</h3>
                {!isJobMode && !customerId && (
                  <span className="text-[11px] text-slate-400">Type 2+ characters to search</span>
                )}
              </div>
              {!isJobMode && !customerId ? (
                <div className="space-y-3">
                  <div className="relative">
                    <AppIcon name="search" size={16} className="absolute left-3 top-2.5 text-slate-400" />
                    <input
                      type="text"
                      autoFocus
                      value={customerSearch}
                      onChange={(e) => setCustomerSearch(e.target.value)}
                      placeholder="Search name, phone, customer ID, or vehicle registration..."
                      aria-label="Search customer"
                      className="cwp-field w-full pl-9 pr-8 py-2.5 text-sm rounded-xl border border-[var(--cwp-border,#cbd5e1)] bg-[var(--cwp-surface,#fff)] focus:border-blue-600 focus:ring-2 focus:ring-blue-100 outline-none"
                    />
                    {customerSearch && (
                      <button
                        type="button"
                        onClick={() => setCustomerSearch('')}
                        aria-label="Clear search"
                        className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600"
                      >
                        <AppIcon name="close" size={16} />
                      </button>
                    )}
                  </div>
                  {searchingCust && (
                    <div className="text-xs text-slate-500 flex items-center gap-1.5 px-1">
                      <AppIcon name="progress_activity" size={13} className="animate-spin" />
                      Searching customers...
                    </div>
                  )}
                  {customerSearchError && (
                    <div role="alert" className="text-xs text-red-600 rounded-lg border border-red-200 bg-red-50 px-3 py-2">
                      {customerSearchError}
                    </div>
                  )}
                  {!searchingCust && !customerSearchError && customerSearch.trim().length >= 2 && customerResults.length === 0 && (
                    <div className="text-xs text-slate-500 rounded-xl border border-[var(--cwp-border,#e2e8f0)] bg-[var(--cwp-surface-subtle,#f8fafc)] px-4 py-6 text-center">
                      No matching active customers found for "{customerSearch.trim()}".
                    </div>
                  )}
                  {(() => {
                    const isSearchingMode = customerSearch.trim().length >= 2;
                    const list = isSearchingMode ? customerResults : recentCustomers;
                    if (isSearchingMode && searchingCust) return null;
                    if (!isSearchingMode && loadingRecentCustomers) {
                      return (
                        <div className="text-xs text-slate-500 flex items-center gap-1.5 px-1">
                          <AppIcon name="progress_activity" size={13} className="animate-spin" />
                          Loading recent customers...
                        </div>
                      );
                    }
                    if (list.length === 0) return null;
                    return (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-medium text-slate-500 px-0.5">
                          {isSearchingMode ? `Matching customers (${list.length})` : 'Recent customers'}
                        </div>
                        <div className="border border-[var(--cwp-border,#e2e8f0)] rounded-xl divide-y divide-[var(--cwp-border,#f1f5f9)] overflow-hidden bg-white max-h-72 overflow-y-auto">
                          {list.map((c) => {
                            const displayName = c.customerName || c.name || c.full_name || 'Unnamed Customer';
                            const displayPhone = c.phone || c.customerNumber || c.customer_phone || 'No phone';
                            const displayCode = c.customerCode || c.customer_code || '';
                            const regs = Array.isArray(c.vehicles)
                              ? c.vehicles.map((v) => v?.registration_no || v?.registrationNo).filter(Boolean).join(', ')
                              : '';
                            return (
                              <button
                                key={c.id}
                                type="button"
                                onClick={() => handleSelectCustomer(c)}
                                className="w-full text-left px-3.5 py-2.5 hover:bg-blue-50/70 flex items-center justify-between gap-3 text-sm transition group"
                              >
                                <div className="flex items-center gap-3 min-w-0">
                                  <span className="w-8 h-8 rounded-full bg-slate-100 text-slate-600 text-xs font-semibold inline-flex items-center justify-center shrink-0 group-hover:bg-blue-100 group-hover:text-blue-700">
                                    {String(displayName).trim().slice(0, 1).toUpperCase() || 'C'}
                                  </span>
                                  <div className="min-w-0">
                                    <div className="font-medium text-slate-900 truncate">{displayName}</div>
                                    <div className="text-xs text-slate-500 truncate">
                                      {[displayPhone, displayCode, regs].filter(Boolean).join(' · ')}
                                    </div>
                                  </div>
                                </div>
                                <div className="flex items-center gap-2 shrink-0">
                                  {c.is_lead && <StatusBadge label="Lead" tone="warning" />}
                                  {c.is_active === false && <StatusBadge label="Inactive" tone="danger" />}
                                  <span className="text-xs font-medium text-blue-600 opacity-0 group-hover:opacity-100 transition">
                                    Select →
                                  </span>
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })()}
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
                    <Button
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setCustomerId('');
                        setContext(null);
                        setVehicleId('');
                        setSolarId('');
                        setServiceId('');
                        setPackageId('');
                        setLocationId('');
                        setConsumableId('');
                        setSolarContractId('');
                        setSolarPlanTarget('');
                        setSolarQuotePreview(null);
                        setStaffId('');
                        setCheckoutState(createDefaultCheckoutState());
                        setCheckoutContext(null);
                      }}
                    >
                      Change
                    </Button>
                  )}
                </div>
              )}
              {ctxError && <div role="alert" className="text-xs text-red-600">{ctxError}</div>}
              {loadingCtx && (
                <div className="text-xs text-slate-500 flex items-center gap-1">
                  <AppIcon name="progress_activity" size={13} className="animate-spin" />
                  Loading assets, packages &amp; addresses...
                </div>
              )}
            </section>

            {/* Asset */}
            {customerId && (
              <section className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--cwp-text-muted,#64748b)]">Asset</h3>
                {!isJobMode && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setAssetType('vehicle');
                        setSolarId('');
                        setConsumableId('');
                        setSolarContractId('');
                        setServiceId('');
                        setSolarPlanTarget('');
                        setSolarQuotePreview(null);
                        setSolarQuoteError('');
                      }}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border ${assetType === 'vehicle' ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-[var(--cwp-border,#e2e8f0)]'}`}
                    >
                      <AppIcon name="directions_car" size={14} /> Vehicle ({(context?.vehicles || []).length})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setAssetType('solar');
                        setVehicleId('');
                        setConsumableId('');
                        setPackageId('');
                        setServiceId('');
                        setAssignedDccStaffId('');
                      }}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border ${assetType === 'solar' ? 'border-amber-600 bg-amber-50 text-amber-800' : 'border-[var(--cwp-border,#e2e8f0)]'}`}
                    >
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
                      const ents = (context?.entitlements || []).filter((e) => !isDccEntitlement(e) && String(e.vehicle_id) === String(v.id) && Number(e.available_qty || 0) > 0);
                      const dccPlans = (context?.activeBookings || []).filter((b) => String(b.status || '').toLowerCase() === 'active' && (!b.vehicle_id || String(b.vehicle_id) === String(v.id)) && isRecurringDccBooking(b, packages, services));
                      const dccContracts = dccPlans.length === 0 ? (context?.activeDccContracts || []).filter((c) => !c.asset_id || String(c.asset_id) === String(v.id)) : [];
                      const active = String(vehicleId) === String(v.id);
                      return (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() => {
                            setVehicleId(v.id);
                            setConsumableId('');
                            if (v.location_id && !locationId) setLocationId(v.location_id);
                          }}
                          className={`text-left rounded-xl border p-2.5 text-xs space-y-1 transition ${active ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600' : 'border-[var(--cwp-border,#e2e8f0)] hover:border-blue-300'}`}
                        >
                          <div className="font-semibold text-sm flex items-center justify-between gap-2">
                            <span className="truncate">{v.brand_or_model || v.car_model || 'Vehicle'}</span>
                            <span className="font-mono text-[11px] text-slate-600 shrink-0">
                              {v.registration_no || <span className="font-sans text-amber-800 bg-amber-100 px-1.5 py-0.5 rounded font-semibold">Number Plate Pending</span>}
                            </span>
                          </div>
                          <div className="text-slate-500 flex flex-wrap items-center gap-1.5">
                            <span>
                              {v.seater_type === '5_plus_seater' ? '5+ Seater' : v.seater_type === '5_seater' ? '5 Seater' : 'Seater unconfirmed'}
                              {v.car_color ? ` · ${v.car_color}` : ''}
                            </span>
                            {v.verification_status === 'verified' && <span className="text-[10px] text-emerald-700 font-semibold">· Verified</span>}
                            {v.verification_status === 'recheck_required' && <span className="text-[10px] text-amber-700 font-semibold">· Recheck</span>}
                          </div>
                          {(dccPlans.length > 0 || dccContracts.length > 0 || ents.length > 0) && (
                            <div className="pt-0.5 flex flex-wrap gap-1">
                              {dccPlans.map((b) => (
                                <span key={b.id} className="inline-flex items-center gap-1 rounded-md bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 text-[10px] font-medium text-indigo-800">
                                  Active DCC: {resolveBookingLabel(b)}
                                </span>
                              ))}
                              {dccContracts.map((c) => (
                                <span key={c.id} className="inline-flex items-center gap-1 rounded-md bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 text-[10px] font-medium text-indigo-800">
                                  Active DCC{c.contract_number ? `: ${c.contract_number}` : ''}
                                </span>
                              ))}
                              {ents.map((e) => (
                                <span key={e.consumable_id} className="inline-flex items-center gap-1 rounded-md bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 text-[10px] font-medium text-emerald-800">
                                  {e.package_name || e.service_name} · {e.available_qty} left
                                </span>
                              ))}
                            </div>
                          )}
                        </button>
                      );
                    })}
                    {context && (context.vehicles || []).length === 0 && (
                      <div className="text-xs text-slate-500">No vehicles registered for this customer.</div>
                    )}
                    <div className="sm:col-span-2">
                      {!addingVehicle ? (
                        <button
                          type="button"
                          onClick={() => setAddingVehicle(true)}
                          className="text-xs font-medium text-sky-700 hover:underline inline-flex items-center gap-1"
                        >
                          <AppIcon name="add" size={14} /> Add Vehicle
                        </button>
                      ) : (
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                          <label className="flex items-center gap-2 text-xs font-medium text-amber-950 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(newVehicleForm.platePending)}
                              onChange={(e) => setNewVehicleForm((f) => ({ ...f, platePending: e.target.checked, registrationNo: e.target.checked ? '' : f.registrationNo }))}
                              className="w-4 h-4 accent-amber-600"
                            />
                            Registration number not available yet
                          </label>
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <input
                              type="text"
                              disabled={Boolean(newVehicleForm.platePending)}
                              placeholder={newVehicleForm.platePending ? 'Pending on-site capture' : 'Reg No. (e.g. UP32AB1234)'}
                              value={newVehicleForm.registrationNo}
                              onChange={(e) => setNewVehicleForm((f) => ({ ...f, registrationNo: e.target.value }))}
                              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white disabled:bg-slate-100"
                            />
                            <select
                              value={newVehicleForm.seaterType}
                              onChange={(e) => setNewVehicleForm((f) => ({ ...f, seaterType: e.target.value }))}
                              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
                            >
                              <option value="5_seater">5 Seater (Hatchback / Sedan)</option>
                              <option value="5_plus_seater">5+ Seater (SUV / MUV)</option>
                            </select>
                            <input
                              type="text"
                              placeholder="Model (e.g. Hyundai Creta)"
                              value={newVehicleForm.carModel}
                              onChange={(e) => setNewVehicleForm((f) => ({ ...f, carModel: e.target.value }))}
                              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
                            />
                            <input
                              type="text"
                              placeholder="Colour (e.g. White)"
                              value={newVehicleForm.carColor}
                              onChange={(e) => setNewVehicleForm((f) => ({ ...f, carColor: e.target.value }))}
                              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
                            />
                          </div>
                          {vehicleFormError && <div role="alert" className="text-xs text-red-600">{vehicleFormError}</div>}
                          <div className="flex gap-2">
                            <Button size="sm" variant="primary" loading={savingVehicle} onClick={handleSaveNewVehicle}>
                              Save Vehicle
                            </Button>
                            <Button size="sm" variant="secondary" onClick={() => { setAddingVehicle(false); setVehicleFormError(''); }}>
                              Cancel
                            </Button>
                          </div>
                        </div>
                      )}
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {(context?.solarInstallations || []).map((s) => {
                        const ents = (context?.entitlements || []).filter((e) => String(e.solar_id) === String(s.id) && Number(e.available_qty || 0) > 0);
                        const amcs = (solarContracts || []).filter((c) => ['active', 'visits_due'].includes(String(c.status || '').toLowerCase()) && Number(c.remaining_visits ?? c.planned_visits ?? 0) > 0 && (!c.solar_installation_id || String(c.solar_installation_id) === String(s.id)));
                        const active = String(solarId) === String(s.id);
                        return (
                          <button
                            key={s.id}
                            type="button"
                            onClick={() => {
                              setSolarId(s.id);
                              setConsumableId('');
                              setSolarContractId('');
                              setSolarQuotePreview(null);
                              if (s.location_id && !locationId) setLocationId(s.location_id);
                            }}
                            className={`text-left rounded-xl border p-3 text-xs space-y-1 transition ${active ? 'border-amber-600 bg-amber-50/70 ring-1 ring-amber-600' : 'border-[var(--cwp-border,#e2e8f0)] hover:border-amber-300'}`}
                          >
                            <div className="font-semibold text-sm flex items-center justify-between gap-2">
                              <span>{s.site_label || 'Solar Site'}</span>
                              {(s.is_estimated || s.verification_status === 'estimated') && (
                                <span className="text-[10px] font-semibold bg-amber-100 text-amber-800 px-1.5 py-0.5 rounded">Estimated</span>
                              )}
                              {s.verification_status === 'verified' && (
                                <span className="text-[10px] font-semibold bg-emerald-100 text-emerald-800 px-1.5 py-0.5 rounded">Verified</span>
                              )}
                            </div>
                            <div className="text-slate-500">{formatSolarPanelsLabel(s)}{s.kw_load ? ` · ${s.kw_load} kW` : ''}</div>
                            {ents.map((e) => (
                              <div key={e.consumable_id} className="text-[11px] text-emerald-700 font-medium">
                                {e.package_name || e.service_name} — {e.available_qty} visits left
                              </div>
                            ))}
                            {amcs.map((c) => (
                              <div key={c.id} className="text-[11px] text-emerald-700 font-medium">
                                AMC {c.contract_number || ''} — {c.remaining_visits ?? c.planned_visits} visits left
                              </div>
                            ))}
                            {ents.length === 0 && amcs.length === 0 && (
                              <div className="text-[11px] text-slate-500">No active AMC — buy plan or book one-time</div>
                            )}
                          </button>
                        );
                      })}
                      {context && (context.solarInstallations || []).length === 0 && (
                        <div className="text-xs text-slate-500">No solar installations registered.</div>
                      )}
                    </div>

                    {/* Inline Add Solar Installation */}
                    {!addingSolarSite ? (
                      <button
                        type="button"
                        onClick={() => setAddingSolarSite(true)}
                        className="text-xs font-medium text-sky-700 hover:underline inline-flex items-center gap-1"
                      >
                        <AppIcon name="add" size={14} /> Add Solar Installation
                      </button>
                    ) : (() => {
                      const pInfo = resolveSolarPanelInfo(newSolarForm);
                      return (
                        <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-2">
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                            <input
                              type="text"
                              placeholder="Site label (e.g. Terrace)"
                              value={newSolarForm.siteLabel}
                              onChange={(e) => setNewSolarForm((f) => ({ ...f, siteLabel: e.target.value }))}
                              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
                            />
                            <input
                              type="number"
                              min="1"
                              placeholder={pInfo.isEstimated ? `~${pInfo.panelCount} (est.)` : 'Panels (e.g. 12)'}
                              value={newSolarForm.panelCount}
                              onChange={(e) => setNewSolarForm((f) => ({ ...f, panelCount: e.target.value }))}
                              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
                            />
                            <input
                              type="number"
                              step="0.1"
                              min="0.1"
                              placeholder="kW (e.g. 5.5)"
                              value={newSolarForm.kwLoad}
                              onChange={(e) => setNewSolarForm((f) => ({ ...f, kwLoad: e.target.value }))}
                              className="px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 bg-white"
                            />
                          </div>
                          <label className="flex items-center gap-2 text-xs font-medium text-amber-950 cursor-pointer">
                            <input
                              type="checkbox"
                              checked={Boolean(newSolarForm.isEstimated || pInfo.isEstimated)}
                              onChange={(e) => setNewSolarForm((f) => ({ ...f, isEstimated: e.target.checked }))}
                              className="w-4 h-4 accent-amber-600"
                            />
                            Estimated panel count – verify on site
                          </label>
                          {pInfo.isEstimated && pInfo.panelCount && (
                            <p className="text-[11px] text-amber-800">
                              Auto-estimated: <strong>~{pInfo.panelCount} panels</strong> from {pInfo.kwLoad} kW (@ {DEFAULT_SOLAR_PANEL_WATTS}W avg) — verify on-site.
                            </p>
                          )}
                          {solarSiteError && <div role="alert" className="text-xs text-red-600">{solarSiteError}</div>}
                          <div className="flex gap-2">
                            <Button size="sm" variant="primary" loading={savingSolarSite} onClick={handleSaveNewSolarSite}>
                              Save Site
                            </Button>
                            <Button size="sm" variant="secondary" onClick={() => { setAddingSolarSite(false); setSolarSiteError(''); }}>
                              Cancel
                            </Button>
                          </div>
                        </div>
                      );
                    })()}
                  </div>
                )}
              </section>
            )}

            {/* Booking Type & Service */}
            {customerId && !isJobMode && (
              <section className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--cwp-text-muted,#64748b)]">What are you booking?</h3>
                {mode !== 'schedule_entitlement' && (
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setCommercialMode('one_time_paid');
                        setConsumableId('');
                        setSolarContractId('');
                        setPackageId('');
                        setSolarPlanTarget('');
                        setSolarQuotePreview(null);
                      }}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border ${commercialMode === 'one_time_paid' ? 'border-blue-600 bg-blue-50 text-blue-700' : 'border-[var(--cwp-border,#e2e8f0)]'}`}
                    >
                      <AppIcon name="event_available" size={14} /> One-Time Paid Service
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setCommercialMode('new_package');
                        setConsumableId('');
                        setSolarContractId('');
                        setServiceId('');
                        setScheduledTime('');
                        setStaffId('');
                      }}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border ${commercialMode === 'new_package' ? 'border-indigo-600 bg-indigo-50 text-indigo-800' : 'border-[var(--cwp-border,#e2e8f0)]'}`}
                    >
                      <AppIcon name="inventory_2" size={14} /> New Package / Plan
                    </button>
                    {(existingOptionCount > 0 || mode === 'schedule_entitlement') && (
                      <button
                        type="button"
                        onClick={() => {
                          setCommercialMode('existing_entitlement');
                          setPackageId('');
                          setSolarPlanTarget('');
                          setSolarQuotePreview(null);
                        }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border ${commercialMode === 'existing_entitlement' ? 'border-emerald-600 bg-emerald-50 text-emerald-800' : 'border-[var(--cwp-border,#e2e8f0)]'}`}
                      >
                        <AppIcon name="verified" size={14} />
                        Use Existing Plan ({existingOptionCount})
                      </button>
                    )}
                  </div>
                )}

                {/* Mode 1: Existing Package / Entitlement / Recurring DCC / Solar AMC */}
                {isEntitlementScheduleFlow && (
                  <div className="space-y-2">
                    {loadingSolarContracts && assetType === 'solar' && (
                      <div className="text-xs text-slate-500">Loading Solar AMC contracts...</div>
                    )}
                    {solarContractsError && assetType === 'solar' && (
                      <div role="alert" className="text-xs text-red-600">{solarContractsError}</div>
                    )}
                    {assetType === 'vehicle' && activeAssetRecurringPlans.length > 0 && (
                      <div className="space-y-1.5">
                        {activeAssetRecurringPlans.map((rp) => (
                          <div key={rp.id} className="rounded-xl border border-indigo-200 bg-indigo-50/70 p-3 text-xs text-indigo-950 space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-semibold text-sm">{rp.label}</span>
                              <div className="flex items-center gap-1">
                                {rp.asset_sharing_mode === 'shared_multi_asset' && (
                                  <StatusBadge label={`Shared · ${rp.eligible_asset_count || 2} vehicles`} tone="neutral" />
                                )}
                                <StatusBadge label={rp.frequency === 'alternate' ? 'Alternate Days' : 'Daily DCC'} tone="info" />
                              </div>
                            </div>
                            <p className="text-indigo-900/90">
                              Active recurring plan{rp.end_date ? ` (valid until ${formatIstDateDisplay(rp.end_date)})` : ''}
                              {rp.route_name ? ` · Route: ${rp.route_name}` : ''}
                              {rp.route_staff_name ? ` (${rp.route_staff_name})` : ''}.
                              {' '}Daily cleaning runs automatically in <strong>Route Planning</strong> — no manual booking needed for daily wipes.
                            </p>
                          </div>
                        ))}
                        {activeAssetEntitlements.length === 0 && (
                          <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900 space-y-2">
                            <p className="font-semibold">No manually bookable credits available for the current period</p>
                            <p className="text-[11px] text-amber-800">
                              Daily cleaning is scheduled automatically. Bookable wash/detailing credits for the current active package are either not included or fully used/reserved.
                            </p>
                            <div className="flex flex-wrap gap-2 pt-0.5">
                              <Button
                                type="button"
                                size="sm"
                                variant="secondary"
                                onClick={() => setCommercialMode('one_time_paid')}
                              >
                                Book One-Time Paid Service
                              </Button>
                              {expiredAssetExceptions.length > 0 && (
                                <span className="inline-flex items-center gap-1 rounded-md border border-amber-300 bg-white px-2 py-1 text-[11px] font-medium text-amber-900">
                                  <AppIcon name="history" size={13} />
                                  {expiredAssetExceptions.length} expired-period entitlement{expiredAssetExceptions.length === 1 ? '' : 's'} with unused credits — use Customer 360 → Packages &amp; Services → History for authorized exception.
                                </span>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                    {activeAssetEntitlements.length === 0 && (assetType !== 'solar' || activeSolarContractsForAsset.length === 0) && activeAssetRecurringPlans.length === 0 ? (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                        {!vehicleId && !solarId
                          ? 'Select a vehicle or solar site above to view active plans.'
                          : 'No active package visits apply to this asset. Switch to "One-Time Paid Service" or "New Package / Plan".'}
                      </div>
                    ) : (
                      <>
                        {activeAssetEntitlements.map((e) => (
                          <button
                            key={e.consumable_id}
                            type="button"
                            onClick={() => {
                              setConsumableId(e.consumable_id);
                              setSolarContractId('');
                              setServiceId(e.service_id || serviceId);
                            }}
                            className={`w-full text-left rounded-xl border p-3 text-xs ${String(consumableId) === String(e.consumable_id) ? 'border-emerald-600 bg-emerald-50/70 ring-1 ring-emerald-600' : 'border-[var(--cwp-border,#e2e8f0)]'}`}
                          >
                            <div className="font-semibold text-sm flex items-center justify-between gap-2">
                              <span>{e.service_name || e.package_name}</span>
                              {e.asset_sharing_mode === 'shared_multi_asset' && (
                                <StatusBadge label={`Shared · ${e.eligible_asset_ids?.length || 2} vehicles`} tone="info" />
                              )}
                            </div>
                            <div className="text-slate-600 mt-1 flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums">
                              <span className="text-emerald-700 font-semibold">{e.available_qty} available</span>
                              <span>of {e.total_qty} total</span>
                              {e.reserved_qty > 0 && <span>· {e.reserved_qty} booked</span>}
                              {e.valid_until && <span>· Valid until {formatIstDateDisplay(e.valid_until)}</span>}
                              {e.package_name && e.package_name !== e.service_name && <span>· {e.package_name}</span>}
                            </div>
                          </button>
                        ))}
                        {assetType === 'solar' && activeSolarContractsForAsset.map((c) => (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => {
                              setSolarContractId(c.id);
                              setConsumableId('');
                              setScheduledTime('');
                              setStaffId('');
                            }}
                            className={`w-full text-left rounded-xl border p-3 text-xs ${String(solarContractId) === String(c.id) ? 'border-emerald-600 bg-emerald-50/70 ring-1 ring-emerald-600' : 'border-[var(--cwp-border,#e2e8f0)]'}`}
                          >
                            <div className="font-semibold text-sm">Solar AMC {c.contract_number || ''}</div>
                            <div className="text-slate-600 mt-1 flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums">
                              <span><strong className="text-emerald-700">{c.remaining_visits ?? c.planned_visits}</strong> visits left</span>
                              {c.end_date && <span>· Valid until {formatIstDateDisplay(c.end_date)}</span>}
                            </div>
                          </button>
                        ))}
                      </>
                    )}
                  </div>
                )}

                {/* Mode 2: One-Time Paid Service */}
                {isOneTimeFlow && (
                  <div className="space-y-1.5">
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
                      <div className="text-xs text-slate-600 pt-0.5">
                        Authoritative price: <strong>{formatCurrency(validation.commercial.totalAmount)}</strong> · {validation.commercial.basisLabel}
                      </div>
                    )}
                    {!validation?.commercial && servicePriceMeta?.label && (
                      <div className="text-xs text-slate-600 pt-0.5">
                        Estimate: <strong>{servicePriceMeta.label}</strong>
                      </div>
                    )}
                  </div>
                )}

                {/* Mode 3: New Package / Subscription / Solar AMC */}
                {isNewPackageFlow && assetType === 'vehicle' && (
                  <div className="space-y-2.5">
                    {activeMatchingVehicleBookings.length > 0 && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
                        <span>This vehicle already has <strong>{activeMatchingVehicleBookings.length}</strong> active package/booking.</span>
                        {activeAssetEntitlements.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setCommercialMode('existing_entitlement');
                              setPackageId('');
                            }}
                            className="font-semibold underline text-amber-900"
                          >
                            Switch to Existing Package
                          </button>
                        )}
                      </div>
                    )}
                    <div className="space-y-1">
                      <label htmlFor="jbad-package" className="text-xs font-medium">Select Vehicle Package / Subscription</label>
                      <select
                        id="jbad-package"
                        value={packageId}
                        onChange={(e) => setPackageId(e.target.value)}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--cwp-border,#cbd5e1)] bg-[var(--cwp-surface,#fff)]"
                      >
                        <option value="">— Choose a package —</option>
                        {vehiclePackages.map((p) => {
                          const pr = resolveItemPricing(p, { kind: 'package', vehicle: selectedVehicle });
                          return (
                            <option key={p.id} value={p.id}>
                              {p.name}{p.validity_days ? ` (${p.validity_days} days)` : ''}{pr?.status === 'resolved' ? ` — ${formatCurrency(pr.amount)}` : ''}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                    {selectedPackage && (
                      <div className="text-xs text-slate-600 flex flex-wrap gap-x-3 gap-y-1">
                        <span>Price: <strong>{checkoutBaseAmount > 0 ? formatCurrency(checkoutBaseAmount) : (packagePriceMeta?.label || 'Not configured')}</strong></span>
                        <span>Validity: <strong>{selectedPackage.validity_days || 30} days</strong></span>
                        {packageHasDcc && <span className="text-indigo-700 font-medium">Includes Daily Car Cleaning (DCC)</span>}
                      </div>
                    )}
                    {packageHasDcc && (
                      <div className="rounded-lg border border-indigo-200 bg-indigo-50/50 p-3 space-y-2.5">
                        {selectedPackage?.multi_asset_enabled && (context?.vehicles || []).length > 1 && (
                          <div className="space-y-1.5 border-b border-indigo-200/70 pb-2.5">
                            <div className="flex items-center justify-between gap-2 text-xs">
                              <span className="font-semibold text-indigo-950">
                                Shared Eligible Vehicles (up to {selectedPackage.max_eligible_assets || 2})
                              </span>
                              <span className="text-[11px] text-indigo-800">
                                {selectedPackage.daily_slot_count || 1} daily slot · {String(selectedPackage.rotation_policy || 'alternate_days').replace(/_/g, ' ')}
                              </span>
                            </div>
                            <div className="flex flex-wrap gap-1.5">
                              {(context?.vehicles || []).filter((v) => v.is_active !== false).map((v) => {
                                const isPrimary = String(v.id) === String(vehicleId);
                                const isSelected = isPrimary || sharedVehicleIds.includes(String(v.id));
                                const orderList = Array.from(new Set([vehicleId, ...sharedVehicleIds].filter(Boolean)));
                                const orderIdx = orderList.indexOf(String(v.id));
                                const maxAllowed = Number(selectedPackage.max_eligible_assets || 2);
                                return (
                                  <button
                                    key={v.id}
                                    type="button"
                                    disabled={isPrimary || (!isSelected && orderList.length >= maxAllowed)}
                                    onClick={() => {
                                      const vid = String(v.id);
                                      setSharedVehicleIds((prev) =>
                                        prev.includes(vid) ? prev.filter((x) => x !== vid) : [...prev, vid]
                                      );
                                    }}
                                    className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 text-[11px] font-medium transition cursor-pointer disabled:opacity-70 ${
                                      isSelected
                                        ? 'border-indigo-700 bg-indigo-700 text-white'
                                        : 'border-indigo-200 bg-white text-indigo-950 hover:border-indigo-400'
                                    }`}
                                  >
                                    {isSelected && orderIdx >= 0 && (
                                      <span className="rounded-full bg-white/25 px-1 text-[10px] font-bold">#{orderIdx + 1}</span>
                                    )}
                                    <span className="font-mono">{v.registration_no || 'Plate Pending'}</span>
                                    {isPrimary && <span className="text-[10px] opacity-85">(Primary)</span>}
                                  </button>
                                );
                              })}
                            </div>
                            <p className="text-[11px] text-indigo-900/80">
                              Click vehicles to include/exclude them in rotation order. Service credits are <strong>shared</strong> across selected vehicles and never multiplied.
                            </p>
                          </div>
                        )}
                        <div className="space-y-1">
                          <label htmlFor="jbad-dcc-staff" className="text-xs font-medium text-indigo-950">Preferred DCC Staff (optional)</label>
                          <select
                            id="jbad-dcc-staff"
                            value={assignedDccStaffId}
                            onChange={(e) => setAssignedDccStaffId(e.target.value)}
                            className="w-full px-3 py-2 text-sm rounded-lg border border-indigo-200 bg-white"
                          >
                            <option value="">Assign later in Route Planning</option>
                            {dccStaffOptions.map((s) => (
                              <option key={s.id} value={s.id}>
                                {s.name || s.staff_name}{s.staff_code ? ` (${s.staff_code})` : ''}
                              </option>
                            ))}
                          </select>
                        </div>
                        <label className="flex items-center gap-2 text-xs text-indigo-950 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={packageAutoRenew}
                            onChange={(e) => setPackageAutoRenew(e.target.checked)}
                            className="rounded border-indigo-300"
                          />
                          <span>Enable automatic monthly renewal (recommended for DCC subscriptions)</span>
                        </label>
                      </div>
                    )}
                  </div>
                )}

                {isNewPackageFlow && assetType === 'solar' && (
                  <div className="space-y-2.5 rounded-xl border border-amber-200 bg-amber-50/40 p-3">
                    <div className="space-y-1">
                      <label htmlFor="jbad-solar-plan" className="text-xs font-medium">Select Published Solar Plan / Offering</label>
                      <select
                        id="jbad-solar-plan"
                        value={solarPlanTarget}
                        onChange={(e) => {
                          const val = e.target.value;
                          const opt = publishedSolarOptions.find((o) => o.value === val);
                          setSolarPlanTarget(val);
                          setSolarQuotePreview(null);
                          setSolarQuoteError('');
                          if (opt?.cfg?.visits_count) setSolarVisitsCount(String(opt.cfg.visits_count));
                          if (opt?.cfg?.schedule_config?.interval) setSolarFrequency(opt.cfg.schedule_config.interval);
                        }}
                        className="w-full px-3 py-2 text-sm rounded-lg border border-amber-200 bg-white"
                      >
                        <option value="">— Choose a solar plan —</option>
                        {publishedSolarOptions.map((o) => (
                          <option key={o.value} value={o.value}>{o.label}</option>
                        ))}
                      </select>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                      <div>
                        <label htmlFor="jbad-solar-visits" className="text-xs font-medium">Visits Count</label>
                        <input
                          id="jbad-solar-visits"
                          type="number"
                          min="1"
                          value={solarVisitsCount}
                          onChange={(e) => { setSolarVisitsCount(e.target.value); setSolarQuotePreview(null); }}
                          className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-amber-200 bg-white"
                        />
                      </div>
                      <div>
                        <label htmlFor="jbad-solar-freq" className="text-xs font-medium">Visit Frequency</label>
                        <select
                          id="jbad-solar-freq"
                          value={solarFrequency}
                          onChange={(e) => setSolarFrequency(e.target.value)}
                          className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-amber-200 bg-white"
                        >
                          <option value="one_time">One-Time</option>
                          <option value="monthly">Monthly</option>
                          <option value="quarterly">Quarterly</option>
                          <option value="semi_annual">Half-Yearly</option>
                          <option value="custom">Custom Dates</option>
                        </select>
                      </div>
                    </div>
                    {solarFrequency === 'custom' && (
                      <div>
                        <label htmlFor="jbad-solar-custom" className="text-xs font-medium">Custom Visit Dates (YYYY-MM-DD, comma-separated)</label>
                        <input
                          id="jbad-solar-custom"
                          type="text"
                          value={solarCustomDates}
                          onChange={(e) => setSolarCustomDates(e.target.value)}
                          placeholder="2027-01-15, 2027-04-15"
                          className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-amber-200 bg-white"
                        />
                      </div>
                    )}
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <div className="text-xs">
                        {loadingSolarQuote && <span className="text-slate-500">Calculating quote...</span>}
                        {!loadingSolarQuote && solarQuotePreview && (
                          <span className="font-semibold text-emerald-800">
                            Quote Total ({solarQuotePreview.visitCount || solarVisitsCount} visits): {formatCurrency(solarQuotePreview.totalAmount)}
                          </span>
                        )}
                      </div>
                      <Button
                        size="sm"
                        variant="secondary"
                        disabled={!solarId || !solarPlanTarget || loadingSolarQuote}
                        loading={loadingSolarQuote}
                        onClick={handleCalculateSolarQuote}
                      >
                        Refresh Quote
                      </Button>
                    </div>
                    {solarQuoteError && <div role="alert" className="text-xs text-red-600">{solarQuoteError}</div>}
                  </div>
                )}
              </section>
            )}

            {/* Service Address (single clean warning, no triple banners) */}
            {customerId && !isJobMode && (
              <section className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--cwp-text-muted,#64748b)]">Service address</h3>
                  {loadingSvcbl && <span className="text-[11px] text-slate-500">Checking...</span>}
                  {!loadingSvcbl && badge && serviceability?.outcome !== 'needs_address_review' && (
                    <StatusBadge label={badge.label} tone={badge.tone} />
                  )}
                </div>
                <div className="space-y-1.5">
                  {(context?.locations || []).filter((l) => l.is_active !== false).map((l) => {
                    const active = String(locationId) === String(l.id);
                    const needsReview = Boolean(l.needsAddressReview || (active && serviceability?.outcome === 'needs_address_review'));
                    return (
                      <button
                        key={l.id}
                        type="button"
                        onClick={() => setLocationId(l.id)}
                        className={`w-full text-left rounded-xl border px-3 py-2.5 text-xs space-y-0.5 ${active ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600' : 'border-[var(--cwp-border,#e2e8f0)] hover:border-blue-300'}`}
                      >
                        <div className="font-semibold text-sm flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 min-w-0">
                            <AppIcon name="location_on" size={14} className="text-slate-500 shrink-0" />
                            <span className="truncate">{l.label || l.location_name || 'Address'}</span>
                          </span>
                          <span className="inline-flex items-center gap-1.5 shrink-0">
                            {needsReview && <StatusBadge label="Needs review" tone="warning" />}
                            {!needsReview && l.latitude == null && <span className="text-[10px] text-amber-700 font-normal">No GPS pin</span>}
                          </span>
                        </div>
                        <div className="text-slate-600">
                          {l.address_text || l.house_unit_details || 'Address details incomplete'}
                          {(l.city_name || l.zone_name) ? ` · ${[l.zone_name, l.city_name].filter(Boolean).join(', ')}` : ''}
                        </div>
                      </button>
                    );
                  })}
                  {serviceabilityError && (
                    <div role="alert" className="rounded-lg p-2 text-xs bg-red-50 text-red-800 border border-red-200">
                      {serviceabilityError}
                    </div>
                  )}
                  {serviceability?.blocking && serviceability?.reasons?.length > 0 && (
                    <div role="alert" className="rounded-lg p-2 text-xs bg-red-50 text-red-800 border border-red-200">
                      {serviceability.reasons[0]}
                    </div>
                  )}
                </div>
              </section>
            )}

            {/* Schedule */}
            {customerId && !isDccInfoOnly && (
              <section className="space-y-2">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--cwp-text-muted,#64748b)]">
                  {isNewPackageFlow ? 'Start date (IST)' : 'Schedule (IST)'}
                </h3>
                <div className={`grid grid-cols-1 ${showSlotAndStaffPicker ? 'sm:grid-cols-2' : ''} gap-3`}>
                  <div>
                    <label htmlFor="jbad-date" className="text-xs font-medium flex items-center gap-1">
                      <AppIcon name="calendar_today" size={14} />{isNewPackageFlow ? 'Start Date' : 'Date'}
                    </label>
                    <input
                      id="jbad-date"
                      type="date"
                      value={scheduledDate}
                      onChange={(e) => { setScheduledDate(e.target.value); setScheduledTime(''); }}
                      className="cwp-field mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[var(--cwp-border,#cbd5e1)] bg-[var(--cwp-surface,#fff)]"
                    />
                  </div>
                  {showSlotAndStaffPicker && (
                    <div>
                      <label htmlFor="jbad-time" className="text-xs font-medium flex items-center gap-1">
                        <AppIcon name="schedule" size={14} />Time Slot{isEntitlementScheduleFlow && !isSolarAmcSchedule ? ' *' : ''}
                      </label>
                      {!isJobMode && !serviceId && !consumableId ? (
                        <div className="mt-1 px-3 py-2 text-xs text-slate-500 rounded-lg border border-dashed border-slate-300 bg-slate-50/70">
                          Select a service above to view time slots.
                        </div>
                      ) : loadingSlots ? (
                        <div className="mt-2 text-xs text-slate-500">Loading slots...</div>
                      ) : slotsData?.slots?.length > 0 ? (
                        <select
                          id="jbad-time"
                          value={scheduledTime}
                          onChange={(e) => setScheduledTime(e.target.value)}
                          className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[var(--cwp-border,#cbd5e1)] bg-[var(--cwp-surface,#fff)]"
                        >
                          <option value="">— Select time slot —</option>
                          {slotsData.slots.map((sl) => (
                            <option key={sl.time} value={sl.time} disabled={!sl.available}>
                              {formatIstTime(sl.time, { includeSeconds: false })}{sl.available ? '' : ` (Unavailable${sl.reason ? `: ${sl.reason}` : ''})`}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          id="jbad-time"
                          type="time"
                          value={scheduledTime}
                          onChange={(e) => setScheduledTime(e.target.value)}
                          className="mt-1 w-full px-3 py-2 text-sm rounded-lg border border-[var(--cwp-border,#cbd5e1)] bg-[var(--cwp-surface,#fff)]"
                        />
                      )}
                    </div>
                  )}
                </div>
                {slotsError && <div role="alert" className="text-xs text-red-600">{slotsError}</div>}
                {slotsData?.warning && <div className="text-xs text-amber-700">{slotsData.warning}</div>}
              </section>
            )}

            {/* Staff Selection — hidden until service/job chosen, compact rows with chips */}
            {customerId && showSlotAndStaffPicker && mode !== 'reschedule_job' && canQueryStaff && (
              <section className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--cwp-text-muted,#64748b)]">
                      Staff {isJobMode ? '*' : '(optional)'}
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Matched for {selectedService?.name || selectedEntitlement?.service_name || initialJob?.service_name || 'this service'} · {formatIstDateDisplay(scheduledDate)}
                    </p>
                  </div>
                  {staffData && (
                    <span className="text-[11px] text-slate-500">
                      {availableEligibleStaff.length} available
                    </span>
                  )}
                </div>
                {staffError && <div role="alert" className="text-xs text-red-600">{staffError}</div>}
                {loadingStaff ? (
                  <div className="text-xs text-slate-500 flex items-center gap-1">
                    <AppIcon name="progress_activity" size={13} className="animate-spin" />
                    Checking eligible staff...
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    {!isJobMode && (
                      <button
                        type="button"
                        onClick={() => setStaffId('')}
                        className={`w-full text-left rounded-lg border px-3 py-2 text-xs flex items-center justify-between transition ${
                          !staffId ? 'border-blue-600 bg-blue-50/60 font-semibold text-blue-900' : 'border-[var(--cwp-border,#e2e8f0)] text-slate-600 hover:border-blue-300'
                        }`}
                      >
                        <span>Assign later (leave unassigned)</span>
                        {!staffId && <AppIcon name="check" size={14} className="text-blue-600" />}
                      </button>
                    )}
                    <div className="max-h-48 overflow-y-auto space-y-1 pr-0.5">
                      {availableEligibleStaff.map((st) => {
                        const active = String(staffId) === String(st.staffId);
                        const chips = getStaffChips(st);
                        return (
                          <button
                            key={st.staffId}
                            type="button"
                            onClick={() => setStaffId(active ? '' : st.staffId)}
                            className={`w-full text-left rounded-lg border px-3 py-2 text-xs flex items-center justify-between gap-2 transition ${
                              active
                                ? 'border-blue-600 bg-blue-50/70 ring-1 ring-blue-600'
                                : 'border-[var(--cwp-border,#e2e8f0)] hover:border-blue-300'
                            }`}
                          >
                            <div className="flex items-center gap-2 min-w-0 flex-wrap">
                              <span className="font-semibold text-slate-900 truncate">{st.name}</span>
                              {chips.map((ch) => (
                                <span
                                  key={ch.label}
                                  title={ch.title}
                                  className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                    ch.tone === 'warning'
                                      ? 'bg-amber-100 text-amber-800'
                                      : 'bg-slate-100 text-slate-600'
                                  }`}
                                >
                                  {ch.label}
                                </span>
                              ))}
                            </div>
                            <span className="text-[11px] font-medium text-emerald-700 shrink-0">
                              {active ? 'Selected' : 'Available'}
                            </span>
                          </button>
                        );
                      })}
                      {staffData && availableEligibleStaff.length === 0 && (
                        <div className="text-xs text-slate-500 px-1 py-1">No eligible staff available for this slot.</div>
                      )}
                    </div>
                    {selectedStaff?.warnings?.length > 0 && (
                      <div className="text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                        Note: {selectedStaff.warnings[0]}
                      </div>
                    )}
                    {unavailableOrIneligibleStaff.length > 0 && (
                      <div className="pt-0.5">
                        <button
                          type="button"
                          onClick={() => setShowUnavailableStaff((v) => !v)}
                          className="text-[11px] font-medium text-slate-500 hover:text-slate-800 underline"
                        >
                          {showUnavailableStaff
                            ? 'Hide unavailable staff'
                            : `Show unavailable / other skills (${unavailableOrIneligibleStaff.length})`}
                        </button>
                        {showUnavailableStaff && (
                          <div className="mt-1.5 space-y-1 max-h-36 overflow-y-auto">
                            {unavailableOrIneligibleStaff.map((st) => (
                              <div key={st.staffId} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-[11px] flex items-center justify-between gap-2 text-slate-500">
                                <span className="truncate font-medium text-slate-700">{st.name}</span>
                                <span className="truncate text-right">{st.reasons?.[0] || 'Unavailable'}</span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </section>
            )}

            {/* Existing package zero-charge assurance banner — ONLY when a valid entitlement or AMC is actually selected */}
            {isEntitlementScheduleFlow && customerId && Boolean(consumableId || solarContractId) && (
              <div className="rounded-xl border border-sky-200 dark:border-sky-800 bg-sky-50/70 dark:bg-sky-950/40 px-3 py-2.5 text-xs text-sky-900 dark:text-sky-200 flex items-start gap-2">
                <AppIcon name="verified" size={16} className="shrink-0 mt-0.5 text-sky-600" />
                <div>
                  <p className="font-semibold">Covered by existing package / AMC — no duplicate charge</p>
                  <p className="text-[11px] opacity-90">This visit consumes an existing entitlement or AMC visit. No new bill or payment requirement will be created.</p>
                </div>
              </div>
            )}

            {/* Universal Financial Checkout Section */}
            {showCheckout && (
              <BookingCheckoutSection
                value={checkoutState}
                onChange={setCheckoutState}
                customerId={customerId}
                businessUnitId={customerBuId}
                serviceLabel={
                  isNewPackageFlow
                    ? (assetType === 'solar' ? (selectedSolarOffering?.label || 'Solar Plan') : (selectedPackage?.name || 'Package'))
                    : (selectedService?.name || 'One-Time Service')
                }
                assetLabel={assetType === 'vehicle' ? (selectedVehicle?.registration_no || '') : (selectedSolar ? formatSolarPanelsLabel(selectedSolar) : '')}
                baseAmount={checkoutBaseAmount}
                addonsTotal={0}
                docType="standard_service_bill"
                onContextLoaded={setCheckoutContext}
              />
            )}

            {/* Notes / Reason — hidden until customer selected & collapsed by default */}
            {(mode === 'reassign_job' || mode === 'reschedule_job') ? (
              <section className="space-y-1.5">
                <label htmlFor="jbad-reason" className="text-xs font-medium">Reason *</label>
                <input
                  id="jbad-reason"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Why is this job being changed?"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--cwp-border,#cbd5e1)] bg-[var(--cwp-surface,#fff)]"
                />
              </section>
            ) : customerId ? (
              <section>
                {!showNotes && !notes ? (
                  <button
                    type="button"
                    onClick={() => setShowNotes(true)}
                    className="text-xs font-medium text-slate-500 hover:text-slate-800 inline-flex items-center gap-1"
                  >
                    <AppIcon name="add" size={14} /> Add instructions / notes (optional)
                  </button>
                ) : (
                  <div className="space-y-1">
                    <label htmlFor="jbad-notes" className="text-xs font-medium text-slate-700">Instructions / Notes (optional)</label>
                    <textarea
                      id="jbad-notes"
                      rows={2}
                      value={notes}
                      onChange={(e) => setNotes(e.target.value)}
                      placeholder="Access or work instructions for staff..."
                      className="w-full px-3 py-2 text-sm rounded-lg border border-[var(--cwp-border,#cbd5e1)] bg-[var(--cwp-surface,#fff)]"
                    />
                  </div>
                )}
              </section>
            ) : null}
          </div>

          {/* Right Summary Sidebar — pinned on desktop, flows below form on mobile/tablet */}
          <aside className="w-full lg:w-[290px] shrink-0 lg:overflow-y-auto border-t lg:border-t-0 lg:border-l border-[var(--cwp-border,#e2e8f0)] p-4 bg-[var(--cwp-surface-subtle,#f8fafc)] space-y-3.5">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-[var(--cwp-text-muted,#64748b)]">Summary</h3>
            {!customerId && !isJobMode ? (
              <div className="rounded-xl border border-dashed border-slate-300 bg-white/80 p-3.5 text-xs text-slate-600 space-y-1.5">
                <div className="font-semibold text-slate-800 flex items-center gap-1.5">
                  <AppIcon name="person_search" size={15} className="text-blue-600" />
                  Start by selecting a customer
                </div>
                <p className="text-[11px] leading-relaxed text-slate-500">
                  Once selected, their vehicles, solar sites, active plans, prices, service address &amp; time slots appear automatically.
                </p>
              </div>
            ) : (
              <dl className="space-y-2 text-xs">
                <div><dt className="text-slate-500">Customer</dt><dd className="font-medium text-slate-900">{context?.customer?.name || initialJob?.customer_name || '—'}</dd></div>
                <div><dt className="text-slate-500">Asset</dt><dd className="font-medium text-slate-900">{isJobMode ? ([initialJob?.registration_no, initialJob?.car_model].filter(Boolean).join(' · ') || 'Job asset') : assetType === 'vehicle' ? (selectedVehicle ? `${selectedVehicle.brand_or_model || 'Vehicle'} — ${selectedVehicle.registration_no || 'Plate pending'}` : '—') : (selectedSolar ? `${selectedSolar.site_label || 'Solar'} (${formatSolarPanelsLabel(selectedSolar)})` : '—')}</dd></div>
                <div><dt className="text-slate-500">Type</dt><dd className="font-medium text-slate-900">{commercialLabel}</dd></div>
                <div><dt className="text-slate-500">Offering</dt><dd className="font-medium text-slate-900">{offeringSummaryLabel}</dd></div>
                {checkoutBaseAmount > 0 && (
                  <div><dt className="text-slate-500">Amount</dt><dd className="font-semibold text-slate-900 tabular-nums">{formatCurrency(checkoutBaseAmount)}</dd></div>
                )}
                <div><dt className="text-slate-500">Location</dt><dd className="font-medium text-slate-900">{isJobMode ? (initialJob?.address_snapshot?.addressText || initialJob?.address_text || 'Booked address') : (selectedLocation ? `${selectedLocation.label || 'Address'}` : '—')}</dd></div>
                <div><dt className="text-slate-500">{isNewPackageFlow ? 'Start Date' : 'Date & Time'}</dt><dd className="font-medium text-slate-900">{formatIstDateDisplay(scheduledDate)}{needsSlotAndStaffPicker && scheduledTime ? ` · ${formatIstTime(scheduledTime, { includeSeconds: false })}` : ''}</dd></div>
                <div><dt className="text-slate-500">Staff</dt><dd className="font-medium text-slate-900">{isNewPackageFlow && packageHasDcc ? (dccStaffOptions.find((s) => String(s.id) === String(assignedDccStaffId))?.name || 'Route Planning') : (selectedStaff?.name || (mode === 'reschedule_job' ? (initialJob?.assigned_staff_name || 'Unchanged') : 'Unassigned'))}</dd></div>
              </dl>
            )}

            <div className="border-t border-[var(--cwp-border,#e2e8f0)] pt-3 space-y-1.5 text-xs">
              {[
                { label: 'Customer', ok: Boolean(customerId) },
                { label: 'Asset', ok: assetReady },
                { label: 'Offering', ok: offeringReady },
                { label: 'Address', ok: addressReady },
                { label: isNewPackageFlow ? 'Plan ready' : 'Schedule ready', ok: staffReady && (!needsSlotAndStaffPicker || isJobMode || Boolean(serviceId || consumableId)) },
              ].map(({ label, ok }) => (
                <div key={label} className="flex items-center gap-2">
                  {ok ? <AppIcon name="check_circle" size={14} className="text-emerald-600 shrink-0" /> : <AppIcon name="radio_button_unchecked" size={14} className="text-slate-300 shrink-0" />}
                  <span className={ok ? 'text-slate-800 font-medium' : 'text-slate-400'}>{label}</span>
                </div>
              ))}
            </div>

            {validationError && (
              <div role="alert" className="rounded-lg border border-red-200 bg-red-50 p-2.5 text-xs text-red-800">
                {validationError}
              </div>
            )}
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
              {confirmCtaLabel}
            </Button>
          </div>
        </div>
      </div>
    </dialog>
  );
}

export default JobBookingAssignmentDialog;

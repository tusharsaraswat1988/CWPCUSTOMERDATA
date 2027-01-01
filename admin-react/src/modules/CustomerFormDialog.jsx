import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AppIcon, Button, Dialog, Input, Select, StatusBadge, Tabs, Textarea } from '../components/ui';
import {
  CustomerAddressForm,
  createEmptyAddressDraft,
  draftToLocationPayload,
  validateAddressDraft,
} from '../components/CustomerAddressForm';
import {
  BookingCheckoutSection,
  buildCheckoutPayload,
  createDefaultCheckoutState,
  validateCheckoutState,
} from '../components/BookingCheckoutSection';
import { restRequest as getV1, formatIstDate } from '../lib/apiClient';
import { useAuth } from '../lib/authContext';
import {
  formatDisplayCustomerCode,
  isValidIndianPhone,
  normalizeIndianPhoneDigits,
} from '../lib/customerDisplay';
import { formatIstDateDisplay } from '../lib/dateTime';
import {
  DEFAULT_SOLAR_PANEL_WATTS,
  DOMAIN_LABELS,
  classifyPackage,
  classifyService,
  filterEligibleStaff,
  formatSolarPanelsLabel,
  isPackageEligible,
  isServiceEligible,
  resolveItemPricing,
  resolveOperationalDomains,
  resolveSolarPanelInfo,
} from '../lib/serviceClassification';

const SEATER_OPTIONS = [
  { value: '5_seater', label: 'Hatchback / Sedan (Up to 5 Seater)' },
  { value: '5_plus_seater', label: 'SUV / MUV (5+ Seater)' },
];

const CREATE_STEPS = [
  { id: 0, label: 'Customer Info', icon: 'person' },
  { id: 1, label: 'Vehicles & Assets', icon: 'directions_car' },
  { id: 2, label: 'Services & Packages', icon: 'loyalty' },
  { id: 3, label: 'Service Operations', icon: 'tune' },
  { id: 4, label: 'Review & Save', icon: 'fact_check' },
];

const EDIT_TABS = [
  { id: 'info', label: 'Info', icon: 'person' },
  { id: 'vehicles', label: 'Vehicles', icon: 'directions_car' },
  { id: 'plan', label: 'Services & Plans', icon: 'loyalty' },
  { id: 'operations', label: 'Operations', icon: 'tune' },
];

function emptyVehicle(isPrimary = false) {
  return {
    id: null,
    registrationNo: '',
    platePending: false,
    carMake: '',
    carModel: '',
    seaterType: '5_seater',
    carColor: '',
    locationId: '',
    isPrimary,
  };
}

function emptySolar() {
  return {
    id: null,
    siteLabel: '',
    panelCount: '',
    isEstimated: true,
    kwLoad: '',
    notes: '',
  };
}

function formatStaffLabel(staff) {
  const name = staff.name || staff.staff_name || 'Staff';
  return staff.staff_code ? `${name} (${staff.staff_code})` : name;
}

export function CustomerFormDialog({
  open,
  mode = 'create',
  initialCustomer = null,
  onClose,
  onSaved,
}) {
  const isEdit = mode === 'edit' && Boolean(initialCustomer);
  const { user, hasPermission } = useAuth();
  const isSuperadmin = hasPermission('*') || String(user?.role || '').toLowerCase() === 'superadmin';

  // Wizard / tab state
  const [step, setStep] = useState(0);
  const [editTab, setEditTab] = useState('info');

  // Step 1: Customer Info
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [altPhone, setAltPhone] = useState('');
  const [email, setEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [isActive, setIsActive] = useState(true);

  const [businessUnitId, setBusinessUnitId] = useState('');
  const [cityId, setCityId] = useState('');
  const [zoneId, setZoneId] = useState('');

  const [primaryLocationDraft, setPrimaryLocationDraft] = useState(() => createEmptyAddressDraft({ isPrimary: true }));
  const [showAddressErrors, setShowAddressErrors] = useState(false);

  // Step 2: Vehicles & Solar Assets
  const [vehicles, setVehicles] = useState([]);
  const [solars, setSolars] = useState([]);
  const [existingLocations, setExistingLocations] = useState([]);

  // Step 3: Services & Packages (typed independent selections — never fabricates payment/entitlement)
  const [services, setServices] = useState([]);
  const [packages, setPackages] = useState([]);
  const [solarTiers, setSolarTiers] = useState([]);
  const [selectedServiceIds, setSelectedServiceIds] = useState([]);
  const [selectedPackageIds, setSelectedPackageIds] = useState([]);
  const [itemAssetMap, setItemAssetMap] = useState({});
  const [existingBookings, setExistingBookings] = useState([]);
  const [existingContracts, setExistingContracts] = useState([]);

  // Step 4: Service Operations (domain-conditional)
  const [routes, setRoutes] = useState([]);
  const [staffList, setStaffList] = useState([]);

  // DCC domain preferences
  const [selectedRouteId, setSelectedRouteId] = useState('');
  const [dccStaffId, setDccStaffId] = useState('');
  const [dccStartDate, setDccStartDate] = useState(() => formatIstDate());
  const [dccSchedule, setDccSchedule] = useState('daily');
  const [dccNotes, setDccNotes] = useState('');

  // Car Wash / Detailing domain preferences
  const [washStaffId, setWashStaffId] = useState('');
  const [washStartDate, setWashStartDate] = useState(() => formatIstDate());
  const [washPreferredTime, setWashPreferredTime] = useState('');
  const [washNotes, setWashNotes] = useState('');

  // Shared vehicle parking & access (shown only when vehicle domain is active)
  const [parkingNote, setParkingNote] = useState('');
  const [keyNote, setKeyNote] = useState('');

  // Solar domain preferences
  const [solarStaffId, setSolarStaffId] = useState('');
  const [solarStartDate, setSolarStartDate] = useState(() => formatIstDate());
  const [rooftopAccess, setRooftopAccess] = useState('');
  const [waterAvailability, setWaterAvailability] = useState('');
  const [solarNotes, setSolarNotes] = useState('');

  // Reference data & explicit loading/error states
  const [businessUnits, setBusinessUnits] = useState([]);
  const [cities, setCities] = useState([]);
  const [zones, setZones] = useState([]);

  const [catalogueLoading, setCatalogueLoading] = useState(false);
  const [catalogueError, setCatalogueError] = useState('');
  const [routesLoading, setRoutesLoading] = useState(false);
  const [routesError, setRoutesError] = useState('');
  const [staffLoading, setStaffLoading] = useState(false);
  const [staffError, setStaffError] = useState('');

  // Form status
  const [phoneMatch, setPhoneMatch] = useState(null);
  const [checkingPhone, setCheckingPhone] = useState(false);
  const [loadingEditDetails, setLoadingEditDetails] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [isDirty, setIsDirty] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const [createdCustomerId, setCreatedCustomerId] = useState(null);
  const [createdPrimaryLocationId, setCreatedPrimaryLocationId] = useState(null);
  const [onboardingKey, setOnboardingKey] = useState('');
  const [onboardingResult, setOnboardingResult] = useState(null);
  const [checkoutState, setCheckoutState] = useState(() => createDefaultCheckoutState());
  const [checkoutContext, setCheckoutContext] = useState(null);
  const [retryingFailed, setRetryingFailed] = useState(false);

  // Reset / Initialize
  useEffect(() => {
    if (!open) return;
    setError('');
    setPhoneMatch(null);
    setConfirmDiscard(false);
    setIsDirty(false);
    setShowAddressErrors(false);
    setStep(0);
    setEditTab('info');
    setSelectedServiceIds([]);
    setSelectedPackageIds([]);
    setItemAssetMap({});
    setSelectedRouteId('');
    setDccStaffId('');
    setDccStartDate(formatIstDate());
    setDccSchedule('daily');
    setDccNotes('');
    setWashStaffId('');
    setWashStartDate(formatIstDate());
    setWashPreferredTime('');
    setWashNotes('');
    setParkingNote('');
    setKeyNote('');
    setSolarStaffId('');
    setSolarStartDate(formatIstDate());
    setRooftopAccess('');
    setWaterAvailability('');
    setSolarNotes('');
    setSolars([]);
    setCreatedCustomerId(null);
    setCreatedPrimaryLocationId(null);
    setOnboardingResult(null);
    setCheckoutState(createDefaultCheckoutState());
    setCheckoutContext(null);
    setRetryingFailed(false);
    setOnboardingKey(
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? `onb-${crypto.randomUUID()}`
        : `onb-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
    );

    if (isEdit && initialCustomer) {
      setName(initialCustomer.customerName || initialCustomer.name || '');
      setPhone(initialCustomer.customerNumber || initialCustomer.phone || '');
      setAltPhone(initialCustomer.altPhone || initialCustomer.alt_phone || '');
      setEmail(initialCustomer.email || '');
      setNotes(initialCustomer.notes || '');
      setIsActive(initialCustomer.isActive !== false && String(initialCustomer.status || '').toLowerCase() !== 'inactive');
      setBusinessUnitId(initialCustomer.businessUnitId || initialCustomer.business_unit_id || '');
      setCityId(initialCustomer.cityId || initialCustomer.city_id || '');
      setZoneId(initialCustomer.zoneId || initialCustomer.zone_id || '');
      setSelectedRouteId(initialCustomer.routeId || '');
      setParkingNote(initialCustomer.parkingDetails || '');

      setLoadingEditDetails(true);
      getV1(`/api/v1/crm/customers/${encodeURIComponent(initialCustomer.id)}/profile`)
        .then((res) => {
          const prof = res?.profile;
          if (!prof) return;
          const locs = Array.isArray(prof.addresses) ? prof.addresses : [];
          setExistingLocations(locs);
          const primaryLoc = locs.find((l) => l.is_primary) || locs[0];
          if (primaryLoc?.parking_details) setParkingNote(primaryLoc.parking_details);
          if (primaryLoc?.gate_entry_instructions) setKeyNote(primaryLoc.gate_entry_instructions);
          if (prof.customer?.alt_phone) setAltPhone(prof.customer.alt_phone);

          const vehList = (Array.isArray(prof.vehicles) ? prof.vehicles : []).map((v, idx) => ({
            id: v.id,
            registrationNo: v.registration_no || '',
            platePending: !v.registration_no,
            carMake: v.car_make || '',
            carModel: v.car_model || '',
            seaterType: v.seater_type || '5_seater',
            carColor: v.car_color || '',
            locationId: v.location_id || primaryLoc?.id || '',
            isPrimary: idx === 0 || Boolean(v.is_primary),
          }));
          setVehicles(vehList);
          const solarList = (Array.isArray(prof.solarInstallations) ? prof.solarInstallations : []).map((s) => ({
            id: s.id,
            siteLabel: s.site_label || '',
            panelCount: s.panel_count != null ? String(s.panel_count) : '',
            isEstimated: Boolean(s.is_estimated || s.verification_status === 'estimated'),
            kwLoad: s.kw_load != null ? String(s.kw_load) : '',
            notes: s.notes || '',
          }));
          setSolars(solarList);
          setExistingBookings(Array.isArray(prof.bookings) ? prof.bookings : []);
          setExistingContracts(Array.isArray(prof.contracts) ? prof.contracts : []);
        })
        .catch(() => {})
        .finally(() => setLoadingEditDetails(false));
    } else {
      const defaultBu = !isSuperadmin && user?.scope?.businessUnitIds?.length === 1 ? user.scope.businessUnitIds[0] : '';
      const defaultCity = !isSuperadmin && user?.scope?.cityIds?.length === 1 ? user.scope.cityIds[0] : '';
      setName('');
      setPhone('');
      setAltPhone('');
      setEmail('');
      setNotes('');
      setIsActive(true);
      setBusinessUnitId(defaultBu);
      setCityId(defaultCity);
      setZoneId('');
      setPrimaryLocationDraft(createEmptyAddressDraft({ isPrimary: true }));
      setVehicles([]);
      setExistingLocations([]);
      setExistingBookings([]);
      setExistingContracts([]);
    }
  }, [open, isEdit, initialCustomer, isSuperadmin, user]);

  // Load Business Units
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    getV1('/api/v1/org/business-units')
      .then((res) => {
        if (!cancelled) {
          const list = Array.isArray(res?.businessUnits) ? res.businessUnits : (Array.isArray(res?.items) ? res.items : []);
          setBusinessUnits(list);
          if (!isEdit && !businessUnitId && list.length === 1) setBusinessUnitId(list[0].id);
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [open, isEdit]);

  // Load Catalogue (Services, Packages, Solar Pricing Tiers) with explicit error & retry
  const loadCatalogue = useCallback(async () => {
    setCatalogueLoading(true);
    setCatalogueError('');
    try {
      const [svcRes, pkgRes, tiersRes] = await Promise.all([
        getV1('/api/v1/catalogue/services'),
        getV1('/api/v1/catalogue/packages'),
        getV1('/api/v1/catalogue/solar-pricing-tiers').catch(() => ({ tiers: [] })),
      ]);
      setServices(Array.isArray(svcRes?.services) ? svcRes.services : []);
      setPackages(Array.isArray(pkgRes?.packages) ? pkgRes.packages : []);
      setSolarTiers(Array.isArray(tiersRes?.tiers) ? tiersRes.tiers : []);
    } catch (err) {
      setCatalogueError(err?.message || 'Unable to load services & packages catalogue.');
    } finally {
      setCatalogueLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    loadCatalogue();
  }, [open, loadCatalogue]);

  // Derived eligible services and packages for selected city
  const eligibleServices = useMemo(
    () => services.filter((s) => isServiceEligible(s, { cityId })),
    [services, cityId]
  );

  const eligiblePackages = useMemo(
    () => packages.filter((p) => isPackageEligible(p, { cityId })),
    [packages, cityId]
  );

  // Revalidate selections when city/eligibility changes so stale selections never persist
  useEffect(() => {
    if (catalogueLoading || (services.length === 0 && packages.length === 0)) return;
    const validSvcIds = new Set(eligibleServices.map((s) => String(s.id)));
    const validPkgIds = new Set(eligiblePackages.map((p) => String(p.id)));
    setSelectedServiceIds((prev) => {
      const next = prev.filter((id) => validSvcIds.has(String(id)));
      return next.length === prev.length ? prev : next;
    });
    setSelectedPackageIds((prev) => {
      const next = prev.filter((id) => validPkgIds.has(String(id)));
      return next.length === prev.length ? prev : next;
    });
  }, [eligibleServices, eligiblePackages, catalogueLoading, services.length, packages.length]);

  const selectedServices = useMemo(
    () => eligibleServices.filter((s) => selectedServiceIds.includes(s.id)),
    [eligibleServices, selectedServiceIds]
  );

  const selectedPackages = useMemo(
    () => eligiblePackages.filter((p) => selectedPackageIds.includes(p.id)),
    [eligiblePackages, selectedPackageIds]
  );

  const domainSummary = useMemo(
    () => resolveOperationalDomains({ selectedServices, selectedPackages }),
    [selectedServices, selectedPackages]
  );

  // Load DCC Routes ONLY when DCC is actually applicable (or in edit mode operations tab)
  const loadRoutes = useCallback(async () => {
    setRoutesLoading(true);
    setRoutesError('');
    try {
      const res = await getV1('/api/v1/ops/routes');
      const list = Array.isArray(res?.routes) ? res.routes : [];
      setRoutes(list.filter((r) => r.is_active !== false));
    } catch (err) {
      setRoutesError(err?.message || 'Unable to load DCC operational routes.');
    } finally {
      setRoutesLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    if (domainSummary.hasDcc || (isEdit && editTab === 'operations')) {
      loadRoutes();
    }
  }, [open, domainSummary.hasDcc, isEdit, editTab, loadRoutes]);

  // Load Staff when any service or package is selected
  const loadStaff = useCallback(async () => {
    setStaffLoading(true);
    setStaffError('');
    try {
      const res = await getV1('/api/v1/workforce/staff');
      setStaffList(Array.isArray(res?.staff) ? res.staff : []);
    } catch (err) {
      setStaffError(err?.message || 'Unable to load staff list.');
    } finally {
      setStaffLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open || isEdit) return;
    if (domainSummary.hasAny && staffList.length === 0 && !staffLoading && !staffError) {
      loadStaff();
    }
  }, [open, isEdit, domainSummary.hasAny, staffList.length, staffLoading, staffError, loadStaff]);

  // Clear stale operational preferences when their applicable domain is deselected
  useEffect(() => {
    if (isEdit) return;
    if (!domainSummary.hasDcc) {
      setSelectedRouteId('');
      setDccStaffId('');
      setDccNotes('');
    }
    if (!domainSummary.hasVehicleWashOrDetailing) {
      setWashStaffId('');
      setWashPreferredTime('');
      setWashNotes('');
    }
    if (!domainSummary.hasSolar) {
      setSolarStaffId('');
      setRooftopAccess('');
      setWaterAvailability('');
      setSolarNotes('');
    }
    if (!domainSummary.requiresVehicle) {
      setParkingNote('');
      setKeyNote('');
    }
  }, [isEdit, domainSummary.hasDcc, domainSummary.hasVehicleWashOrDetailing, domainSummary.hasSolar, domainSummary.requiresVehicle]);

  // Eligible staff per domain (filtered by active status, capability, BU & city scope)
  const eligibleDccStaff = useMemo(
    () => filterEligibleStaff(staffList, { domain: 'dcc', businessUnitId, cityId }),
    [staffList, businessUnitId, cityId]
  );
  const eligibleCarWashStaff = useMemo(
    () => filterEligibleStaff(staffList, { domain: domainSummary.hasCarWash ? 'car_wash' : 'detailing', businessUnitId, cityId }),
    [staffList, domainSummary.hasCarWash, businessUnitId, cityId]
  );
  const eligibleSolarStaff = useMemo(
    () => filterEligibleStaff(staffList, { domain: 'solar', businessUnitId, cityId }),
    [staffList, businessUnitId, cityId]
  );

  // Clear selected staff if they are no longer eligible after BU/City change
  useEffect(() => {
    if (dccStaffId && !eligibleDccStaff.some((s) => String(s.id) === String(dccStaffId))) {
      setDccStaffId('');
    }
    if (washStaffId && !eligibleCarWashStaff.some((s) => String(s.id) === String(washStaffId))) {
      setWashStaffId('');
    }
    if (solarStaffId && !eligibleSolarStaff.some((s) => String(s.id) === String(solarStaffId))) {
      setSolarStaffId('');
    }
  }, [dccStaffId, washStaffId, solarStaffId, eligibleDccStaff, eligibleCarWashStaff, eligibleSolarStaff]);

  // Load Cities
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    const qs = businessUnitId ? `?businessUnitId=${encodeURIComponent(businessUnitId)}` : '';
    getV1(`/api/v1/org/cities${qs}`)
      .then((res) => {
        if (!cancelled) {
          const list = Array.isArray(res?.cities) ? res.cities : (Array.isArray(res?.items) ? res.items : []);
          setCities(list);
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [open, businessUnitId]);

  // Load Zones
  useEffect(() => {
    if (!open || !cityId) {
      setZones([]);
      return;
    }
    let cancelled = false;
    getV1(`/api/v1/org/zones?cityId=${encodeURIComponent(cityId)}`)
      .then((res) => {
        if (!cancelled) {
          const list = Array.isArray(res?.zones) ? res.zones : (Array.isArray(res?.items) ? res.items : []);
          setZones(list);
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [open, cityId]);

  // Duplicate phone check
  useEffect(() => {
    if (!open) return;
    const norm = normalizeIndianPhoneDigits(phone);
    if (!/^[6-9]\d{9}$/.test(norm)) {
      setPhoneMatch(null);
      return;
    }
    let cancelled = false;
    const timer = setTimeout(async () => {
      setCheckingPhone(true);
      try {
        const res = await getV1(
          `/api/v1/crm/customers/lookup-phone?phone=${encodeURIComponent(norm)}${isEdit && initialCustomer?.id ? `&excludeId=${encodeURIComponent(initialCustomer.id)}` : ''}`
        );
        if (!cancelled && res && res.success) {
          setPhoneMatch(res.customer || res.lead ? res : null);
        }
      } catch {
        if (!cancelled) setPhoneMatch(null);
      } finally {
        if (!cancelled) setCheckingPhone(false);
      }
    }, 250);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, phone, isEdit, initialCustomer?.id]);

  const markDirty = () => {
    if (!isDirty) setIsDirty(true);
    if (confirmDiscard) setConfirmDiscard(false);
  };

  const handleRequestClose = () => {
    if (submitting || retryingFailed) return;
    if (onboardingResult?.customerId) {
      onSaved?.(onboardingResult.customerId, {
        mode: 'create',
        customerName: onboardingResult.customer?.name || name.trim(),
        onboarded: true,
        openCustomer360: true,
      });
      return;
    }
    if (isDirty && !confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    onClose?.();
  };

  const validateStep0 = () => {
    if (!name.trim()) return 'Customer full name is required.';
    if (!isValidIndianPhone(phone)) return 'Please enter a valid 10-digit Indian mobile number (starting with 6–9).';
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) return 'Please enter a valid email address.';
    if (!isEdit) {
      setShowAddressErrors(true);
      const addrErrs = validateAddressDraft(primaryLocationDraft);
      if (Object.keys(addrErrs).length > 0) return Object.values(addrErrs)[0];
    }
    return '';
  };

  const validateVehicles = () => {
    for (let i = 0; i < vehicles.length; i++) {
      const v = vehicles[i];
      if (!v.platePending && !String(v.registrationNo || '').trim()) {
        return `Vehicle #${i + 1}: enter a registration number or tick "Registration number not available yet".`;
      }
    }
    if (!isEdit) {
      for (let i = 0; i < solars.length; i++) {
        const s = solars[i];
        const rawPanels = String(s.panelCount ?? '').trim();
        if (rawPanels !== '') {
          const parsedPanels = Number(rawPanels);
          if (!Number.isInteger(parsedPanels) || parsedPanels <= 0) {
            return `Solar Site #${i + 1}: Panel Count must be a positive whole number.`;
          }
        }
        const rawKw = String(s.kwLoad ?? '').trim();
        if (rawKw !== '') {
          const parsedKw = Number(rawKw);
          if (!Number.isFinite(parsedKw) || parsedKw <= 0) {
            return `Solar Site #${i + 1}: Capacity (kW) must be greater than 0.`;
          }
        }
        const pInfo = resolveSolarPanelInfo(s);
        if (!pInfo.panelCount) {
          return `Solar Site #${i + 1}: enter Panel Count or Capacity (kW) to estimate panels.`;
        }
      }
    }
    return '';
  };

  const goNext = () => {
    setError('');
    if (step === 0) {
      const err = validateStep0();
      if (err) { setError(err); return; }
    }
    if (step === 1) {
      const err = validateVehicles();
      if (err) { setError(err); return; }
    }
    setStep((s) => Math.min(CREATE_STEPS.length - 1, s + 1));
  };

  const toggleService = (svcId) => {
    markDirty();
    setSelectedServiceIds((prev) =>
      prev.includes(svcId) ? prev.filter((id) => id !== svcId) : [...prev, svcId]
    );
  };

  const togglePackage = (pkgId) => {
    markDirty();
    setSelectedPackageIds((prev) =>
      prev.includes(pkgId) ? prev.filter((id) => id !== pkgId) : [...prev, pkgId]
    );
  };

  const clearAllSelections = () => {
    markDirty();
    setSelectedServiceIds([]);
    setSelectedPackageIds([]);
    setItemAssetMap({});
  };

  const setItemAsset = (key, assetField, idxVal) => {
    markDirty();
    setItemAssetMap((prev) => ({
      ...prev,
      [key]: { ...(prev[key] || {}), [assetField]: idxVal === '' ? null : Number(idxVal) },
    }));
  };

  const getPrimaryVehicleIdx = () => {
    const idx = vehicles.findIndex((v) => v.isPrimary);
    return idx >= 0 ? idx : (vehicles.length > 0 ? 0 : null);
  };

  const getAssociatedVehicle = (key) => {
    const mappedIdx = itemAssetMap[key]?.vehicleIdx;
    if (mappedIdx !== undefined && mappedIdx !== null && vehicles[mappedIdx]) return vehicles[mappedIdx];
    const pIdx = getPrimaryVehicleIdx();
    return pIdx !== null ? vehicles[pIdx] : null;
  };

  const getAssociatedSolar = (key) => {
    const mappedIdx = itemAssetMap[key]?.solarIdx;
    if (mappedIdx !== undefined && mappedIdx !== null && solars[mappedIdx]) return solars[mappedIdx];
    return solars.length > 0 ? solars[0] : null;
  };

  const updateVehicle = (idx, key, val) => {
    markDirty();
    setVehicles((prev) =>
      prev.map((v, i) => {
        if (key === 'isPrimary') return { ...v, isPrimary: i === idx };
        return i === idx ? { ...v, [key]: val } : v;
      })
    );
  };

  const selectedBuName = useMemo(
    () => businessUnits.find((b) => String(b.id) === String(businessUnitId))?.name || 'Not specified',
    [businessUnits, businessUnitId]
  );
  const selectedCityName = useMemo(
    () => cities.find((c) => String(c.id) === String(cityId))?.name || 'Not specified',
    [cities, cityId]
  );
  const selectedRouteName = useMemo(
    () => routes.find((r) => String(r.id) === String(selectedRouteId))?.name || '',
    [routes, selectedRouteId]
  );
  const dccStaffObj = useMemo(
    () => eligibleDccStaff.find((s) => String(s.id) === String(dccStaffId)) || null,
    [eligibleDccStaff, dccStaffId]
  );
  const washStaffObj = useMemo(
    () => eligibleCarWashStaff.find((s) => String(s.id) === String(washStaffId)) || null,
    [eligibleCarWashStaff, washStaffId]
  );
  const solarStaffObj = useMemo(
    () => eligibleSolarStaff.find((s) => String(s.id) === String(solarStaffId)) || null,
    [eligibleSolarStaff, solarStaffId]
  );

  const buildOnboardingPayloadItems = () => {
    const items = [];

    for (const pkg of selectedPackages) {
      const info = classifyPackage(pkg);
      const key = `package:${pkg.id}`;
      const isSolarOnly = info.hasSolar && !info.requiresVehicle;
      const vIdx = !isSolarOnly ? (itemAssetMap[key]?.vehicleIdx ?? getPrimaryVehicleIdx()) : null;
      const sIdx = isSolarOnly ? (itemAssetMap[key]?.solarIdx ?? (solars.length > 0 ? 0 : null)) : null;
      const assocVeh = vIdx !== null && vehicles[vIdx] ? vehicles[vIdx] : null;
      const assocSol = sIdx !== null && solars[sIdx] ? solars[sIdx] : null;
      const pkgDomain = isSolarOnly ? 'solar' : (info.hasDcc ? 'dcc' : (info.hasDetailing ? 'detailing' : 'car_wash'));
      const noteParts = [
        info.hasDcc && dccNotes.trim() ? `DCC: ${dccNotes.trim()}` : '',
        (info.hasCarWash || info.hasDetailing) && washNotes.trim() ? `Wash: ${washNotes.trim()}` : '',
        info.hasSolar && solarNotes.trim() ? `Solar: ${solarNotes.trim()}` : '',
      ].filter(Boolean);

      items.push({
        itemKey: `pkg:${pkg.id}`,
        kind: 'package',
        packageId: pkg.id,
        label: pkg.name,
        domain: pkgDomain,
        assetType: isSolarOnly ? 'solar' : 'vehicle',
        vehicleIdx: isSolarOnly ? null : vIdx,
        vehicleRegistrationNo: assocVeh && !assocVeh.platePending ? String(assocVeh.registrationNo || '').trim().toUpperCase() : null,
        solarIdx: isSolarOnly ? sIdx : null,
        solarSiteLabel: assocSol?.siteLabel?.trim() || null,
        scheduledDate: isSolarOnly ? solarStartDate : (info.hasDcc ? dccStartDate : washStartDate),
        assignedStaffId: isSolarOnly ? (solarStaffId || null) : (info.hasDcc ? null : (washStaffId || null)),
        assignedDccStaffId: info.hasDcc ? (dccStaffId || null) : null,
        dccSchedule: info.hasDcc ? dccSchedule : null,
        preferredRouteName: info.hasDcc ? (selectedRouteName || null) : null,
        preferredTimeWindow: (info.hasCarWash || info.hasDetailing) && washPreferredTime ? washPreferredTime : null,
        rooftopAccess: info.hasSolar && rooftopAccess.trim() ? rooftopAccess.trim() : null,
        waterAvailability: info.hasSolar && waterAvailability ? waterAvailability : null,
        notes: noteParts.join(' | ') || null,
      });
    }

    for (const svc of selectedServices) {
      const info = classifyService(svc);
      const key = `service:${svc.id}`;
      const isSolar = info.domain === 'solar';
      const isDcc = info.domain === 'dcc';
      const vIdx = !isSolar ? (itemAssetMap[key]?.vehicleIdx ?? getPrimaryVehicleIdx()) : null;
      const sIdx = isSolar ? (itemAssetMap[key]?.solarIdx ?? (solars.length > 0 ? 0 : null)) : null;
      const assocVeh = vIdx !== null && vehicles[vIdx] ? vehicles[vIdx] : null;
      const assocSol = sIdx !== null && solars[sIdx] ? solars[sIdx] : null;

      items.push({
        itemKey: `svc:${svc.id}`,
        kind: 'service',
        serviceId: svc.id,
        label: svc.name,
        domain: info.domain,
        assetType: isSolar ? 'solar' : 'vehicle',
        vehicleIdx: isSolar ? null : vIdx,
        vehicleRegistrationNo: assocVeh && !assocVeh.platePending ? String(assocVeh.registrationNo || '').trim().toUpperCase() : null,
        solarIdx: isSolar ? sIdx : null,
        solarSiteLabel: assocSol?.siteLabel?.trim() || null,
        scheduledDate: isSolar ? solarStartDate : (isDcc ? dccStartDate : washStartDate),
        assignedStaffId: isSolar ? (solarStaffId || null) : (isDcc ? null : (washStaffId || null)),
        assignedDccStaffId: isDcc ? (dccStaffId || null) : null,
        dccSchedule: isDcc ? dccSchedule : null,
        preferredRouteName: isDcc ? (selectedRouteName || null) : null,
        preferredTimeWindow: !isSolar && !isDcc && washPreferredTime ? washPreferredTime : null,
        rooftopAccess: isSolar && rooftopAccess.trim() ? rooftopAccess.trim() : null,
        waterAvailability: isSolar && waterAvailability ? waterAvailability : null,
        notes: isSolar ? (solarNotes.trim() || null) : (isDcc ? (dccNotes.trim() || null) : (washNotes.trim() || null)),
      });
    }

    return items;
  };

  const buildCleanedSolarInstallations = () => {
    const out = [];
    for (const s of solars) {
      const pInfo = resolveSolarPanelInfo(s);
      if (!pInfo.panelCount) continue;
      const noteParts = [];
      if (s.notes.trim()) noteParts.push(s.notes.trim());
      if (pInfo.isEstimated && pInfo.kwLoad) {
        noteParts.push(`Est. ~${pInfo.panelCount} panels from ${pInfo.kwLoad} kW (@ ${DEFAULT_SOLAR_PANEL_WATTS}W) — verify on-site`);
      }
      out.push({
        siteLabel: s.siteLabel?.trim() || null,
        panelCount: pInfo.panelCount,
        isEstimated: Boolean(s.isEstimated || pInfo.isEstimated),
        verificationStatus: (s.isEstimated || pInfo.isEstimated) ? 'estimated' : 'unverified',
        kwLoad: pInfo.kwLoad,
        notes: noteParts.join(' · ') || null,
      });
    }
    return out;
  };

  const buildCreateCustomerPayload = () => {
    const normPhone = normalizeIndianPhoneDigits(phone);
    const normAlt = altPhone.trim() ? normalizeIndianPhoneDigits(altPhone) : null;
    const noteLines = [];
    if (notes.trim()) noteLines.push(notes.trim());
    if (domainSummary.hasDcc) {
      if (selectedRouteName) noteLines.push(`Preferred DCC Route: ${selectedRouteName}`);
      if (dccStaffObj) noteLines.push(`Preferred DCC Staff: ${formatStaffLabel(dccStaffObj)}`);
      if (dccSchedule) noteLines.push(`Preferred DCC Schedule: ${dccSchedule}`);
      if (dccNotes.trim()) noteLines.push(`DCC Notes: ${dccNotes.trim()}`);
    }
    if (domainSummary.hasVehicleWashOrDetailing) {
      if (washStaffObj) noteLines.push(`Preferred Car Wash Staff: ${formatStaffLabel(washStaffObj)}`);
      if (washPreferredTime.trim()) noteLines.push(`Preferred Wash Time: ${washPreferredTime.trim()}`);
      if (washNotes.trim()) noteLines.push(`Car Wash Notes: ${washNotes.trim()}`);
    }
    if (domainSummary.hasSolar) {
      if (solarStaffObj) noteLines.push(`Preferred Solar Staff: ${formatStaffLabel(solarStaffObj)}`);
      if (rooftopAccess.trim()) noteLines.push(`Solar Rooftop Access: ${rooftopAccess.trim()}`);
      if (waterAvailability) noteLines.push(`Solar Water Availability: ${waterAvailability}`);
      if (solarNotes.trim()) noteLines.push(`Solar Notes: ${solarNotes.trim()}`);
    }
    if (domainSummary.requiresVehicle && keyNote.trim()) {
      noteLines.push(`Key / Access: ${keyNote.trim()}`);
    }

    const primaryLocPayload = draftToLocationPayload(
      {
        ...primaryLocationDraft,
        parkingDetails: domainSummary.requiresVehicle ? (parkingNote.trim() || primaryLocationDraft.parkingDetails) : primaryLocationDraft.parkingDetails,
        gateEntryInstructions: domainSummary.requiresVehicle ? (keyNote.trim() || primaryLocationDraft.gateEntryInstructions) : primaryLocationDraft.gateEntryInstructions,
      },
      { cityId: cityId || null, zoneId: zoneId || null, isPrimary: true }
    );

    const cleanedVehicles = vehicles
      .filter((v) => v.platePending || String(v.registrationNo || '').trim())
      .map((v) => ({
        registrationNo: v.platePending ? '' : String(v.registrationNo || '').trim().toUpperCase(),
        platePending: Boolean(v.platePending),
        carMake: String(v.carMake || '').trim() || null,
        carModel: [String(v.carMake || '').trim(), String(v.carModel || '').trim()].filter(Boolean).join(' ') || null,
        seaterType: v.seaterType || '5_seater',
        carColor: String(v.carColor || '').trim() || null,
      }));

    return {
      customerData: {
        profileOnly: true,
        customerName: name.trim(),
        customerNumber: normPhone,
        altPhone: normAlt || null,
        email: email.trim() || null,
        notes: noteLines.join('\n') || null,
        businessUnitId: businessUnitId || null,
        cityId: cityId || null,
        zoneId: zoneId || null,
        locations: [primaryLocPayload],
        vehicles: cleanedVehicles,
      },
      solarInstallations: buildCleanedSolarInstallations(),
    };
  };

  const persistEditCustomer = async () => {
    const normPhone = normalizeIndianPhoneDigits(phone);
    const normAlt = altPhone.trim() ? normalizeIndianPhoneDigits(altPhone) : null;
    const res = await getV1(`/api/v1/crm/customers/${encodeURIComponent(initialCustomer.id)}`, {
      method: 'PATCH',
      body: {
        customerData: {
          id: initialCustomer.id,
          profileOnly: true,
          customerName: name.trim(),
          customerNumber: normPhone,
          altPhone: normAlt || null,
          email: email.trim() || null,
          notes: notes.trim() || null,
          businessUnitId: businessUnitId || null,
          cityId: cityId || null,
          zoneId: zoneId || null,
          isActive,
        },
      },
    });
    if (!res || res.success === false) {
      throw new Error(res?.error || 'Failed to update customer profile.');
    }

    const defaultLocId = existingLocations.find((l) => l.is_primary)?.id || existingLocations[0]?.id || '';
    for (const v of vehicles) {
      const targetLoc = v.locationId || defaultLocId;
      if (!targetLoc) continue;
      const cleanReg = v.platePending ? '' : String(v.registrationNo || '').trim().toUpperCase();
      if (!cleanReg && !v.platePending) continue;
      const combinedModel = [String(v.carMake || '').trim(), String(v.carModel || '').trim()]
        .filter((part, idx, arr) => part && arr.indexOf(part) === idx)
        .join(' ');
      const vRes = await getV1('/api/v1/crm/vehicles', {
        method: 'POST',
        body: {
          vehicle: {
            id: v.id || undefined,
            customerId: initialCustomer.id,
            locationId: targetLoc,
            registrationNo: cleanReg || null,
            platePending: Boolean(v.platePending),
            carModel: combinedModel || null,
            seaterType: v.seaterType || '5_seater',
            carColor: String(v.carColor || '').trim() || null,
          },
        },
      });
      if (!vRes || vRes.success === false) {
        throw new Error(vRes?.error || `Failed to save vehicle ${cleanReg || 'entry'}.`);
      }
    }
    return { customerId: initialCustomer.id, primaryLocId: defaultLocId };
  };

  const handleSubmit = async (e, { createBookings = false } = {}) => {
    e?.preventDefault?.();
    if (submitting || onboardingResult?.summary?.allSucceeded) return;
    setError('');

    const step0Err = validateStep0();
    if (step0Err) {
      setError(step0Err);
      if (!isEdit) setStep(0);
      else setEditTab('info');
      return;
    }
    const vehErr = validateVehicles();
    if (vehErr) {
      setError(vehErr);
      if (!isEdit) setStep(1);
      else setEditTab('vehicles');
      return;
    }

    setSubmitting(true);
    try {
      if (isEdit) {
        const saved = await persistEditCustomer();
        setIsDirty(false);
        onSaved?.(saved.customerId, { mode: 'edit', customerName: name.trim() });
        return;
      }

      const { customerData, solarInstallations } = buildCreateCustomerPayload();
      const rawItems = createBookings ? buildOnboardingPayloadItems() : [];
      let items = rawItems;
      let consolidatedCheckout = undefined;
      if (createBookings && rawItems.length === 1) {
        const single = rawItems[0];
        let singleBase = 0;
        if (single.kind === 'package') {
          const pkg = selectedPackages.find((p) => String(p.id) === String(single.packageId));
          const info = pkg ? classifyPackage(pkg) : null;
          const veh = info?.requiresVehicle ? getAssociatedVehicle(`package:${single.packageId}`) : null;
          const sol = info?.requiresSolar ? getAssociatedSolar(`package:${single.packageId}`) : null;
          const priceMeta = pkg ? resolveItemPricing(pkg, { kind: 'package', vehicle: veh, solar: sol, solarTiers }) : null;
          singleBase = priceMeta?.status === 'resolved' ? Number(priceMeta.amount || 0) : 0;
        } else {
          const svc = selectedServices.find((s) => String(s.id) === String(single.serviceId));
          const info = svc ? classifyService(svc) : null;
          const veh = info?.assetType === 'vehicle' ? getAssociatedVehicle(`service:${single.serviceId}`) : null;
          const sol = info?.assetType === 'solar' ? getAssociatedSolar(`service:${single.serviceId}`) : null;
          const priceMeta = svc ? resolveItemPricing(svc, { kind: 'service', vehicle: veh, solar: sol, solarTiers }) : null;
          singleBase = priceMeta?.status === 'resolved' ? Number(priceMeta.amount || 0) : 0;
        }
        if (singleBase > 0) {
          const ckErr = validateCheckoutState(checkoutState, singleBase, 0, checkoutContext);
          if (ckErr) {
            setError(ckErr);
            setStep(4);
            setSubmitting(false);
            return;
          }
          items = [{
            ...single,
            checkout: buildCheckoutPayload(checkoutState, { skipAutoStatutory: true, docType: 'standard_service_bill' }),
          }];
        }
      } else if (createBookings && rawItems.length > 1) {
        let totalEst = 0;
        for (const it of rawItems) {
          if (it.kind === 'package') {
            const pkg = selectedPackages.find((p) => String(p.id) === String(it.packageId));
            const info = pkg ? classifyPackage(pkg) : null;
            const veh = info?.requiresVehicle ? getAssociatedVehicle(`package:${it.packageId}`) : null;
            const sol = info?.requiresSolar ? getAssociatedSolar(`package:${it.packageId}`) : null;
            const pm = pkg ? resolveItemPricing(pkg, { kind: 'package', vehicle: veh, solar: sol, solarTiers }) : null;
            totalEst += pm?.status === 'resolved' ? Number(pm.amount || 0) : 0;
          } else {
            const svc = selectedServices.find((s) => String(s.id) === String(it.serviceId));
            const info = svc ? classifyService(svc) : null;
            const veh = info?.assetType === 'vehicle' ? getAssociatedVehicle(`service:${it.serviceId}`) : null;
            const sol = info?.assetType === 'solar' ? getAssociatedSolar(`service:${it.serviceId}`) : null;
            const pm = svc ? resolveItemPricing(svc, { kind: 'service', vehicle: veh, solar: sol, solarTiers }) : null;
            totalEst += pm?.status === 'resolved' ? Number(pm.amount || 0) : 0;
          }
        }
        if (totalEst > 0) {
          const ckErr = validateCheckoutState(checkoutState, totalEst, 0, checkoutContext);
          if (ckErr) {
            setError(ckErr);
            setStep(4);
            setSubmitting(false);
            return;
          }
        }
        items = rawItems.map((it) => ({
          ...it,
          checkout: {
            discount: { type: 'none', value: 0 },
            settlement: { mode: 'pay_later' },
            billing: { docType: 'standard_service_bill', issueNow: true, skipAutoStatutory: true },
          },
        }));
        if (checkoutState.settlementMode !== 'pay_later') {
          consolidatedCheckout = buildCheckoutPayload(
            { ...checkoutState, discountType: 'none', discountValue: '', discountReason: '' },
            { skipAutoStatutory: true, docType: 'standard_service_bill' }
          );
        }
      }
      const payload = {
        onboardingKey,
        existingCustomerId: createdCustomerId || undefined,
        profileOnly: !createBookings || items.length === 0,
        consolidatedCheckout,
        customerData: {
          ...customerData,
          ...(createBookings ? {} : {
            notes: [
              customerData.notes,
              selectedServices.length > 0 ? `Interest Service(s) (not booked): ${selectedServices.map((s) => s.name).join(', ')}` : '',
              selectedPackages.length > 0 ? `Interest Package(s) (not booked): ${selectedPackages.map((p) => p.name).join(', ')}` : '',
            ].filter(Boolean).join('\n') || null,
          }),
        },
        solarInstallations,
        items,
      };

      const res = await getV1('/api/v1/crm/customers/onboard', {
        method: 'POST',
        body: payload,
      });
      if (!res || res.success === false) {
        throw new Error(res?.error || 'Failed to complete onboarding.');
      }

      setCreatedCustomerId(res.customerId);
      setCreatedPrimaryLocationId(res.locations?.[0]?.id || null);
      setIsDirty(false);

      // Profile-only registration with zero selected items closes straight into Customer 360
      if (!createBookings || items.length === 0) {
        onSaved?.(res.customerId, {
          mode: 'create',
          customerName: name.trim(),
          onboarded: true,
          openCustomer360: true,
        });
        return;
      }

      // Show verified confirmation screen with real persisted booking/contract references
      setOnboardingResult(res);
    } catch (err) {
      setError(err?.message || 'Failed to save customer.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRetryFailedItems = async () => {
    if (!onboardingResult?.customerId || retryingFailed) return;
    const failedKeys = new Set(
      (onboardingResult.results || [])
        .filter((r) => r.status === 'failed' && r.retryable !== false)
        .map((r) => r.itemKey)
    );
    const itemsToRetry = buildOnboardingPayloadItems().filter((it) => failedKeys.has(it.itemKey));
    if (itemsToRetry.length === 0) return;

    setRetryingFailed(true);
    setError('');
    try {
      const res = await getV1(
        `/api/v1/crm/customers/${encodeURIComponent(onboardingResult.customerId)}/onboard-items`,
        {
          method: 'POST',
          body: {
            onboardingKey: onboardingResult.onboardingKey || onboardingKey,
            items: itemsToRetry,
          },
        }
      );
      if (!res || res.success === false) {
        throw new Error(res?.error || 'Retry failed.');
      }
      const updatedByKey = new Map((res.results || []).map((r) => [r.itemKey, r]));
      const mergedResults = (onboardingResult.results || []).map((oldRow) =>
        updatedByKey.has(oldRow.itemKey) ? updatedByKey.get(oldRow.itemKey) : oldRow
      );
      const createdCount = mergedResults.filter((x) => x.status === 'created').length;
      const failedCount = mergedResults.filter((x) => x.status === 'failed').length;
      setOnboardingResult({
        ...onboardingResult,
        results: mergedResults,
        summary: {
          totalItems: mergedResults.length,
          createdCount,
          failedCount,
          allSucceeded: failedCount === 0,
          partialSuccess: failedCount > 0,
        },
      });
    } catch (err) {
      setError(err?.message || 'Failed to retry incomplete service bookings.');
    } finally {
      setRetryingFailed(false);
    }
  };

  const displayCode = isEdit
    ? formatDisplayCustomerCode(initialCustomer?.customerCode, initialCustomer?.customerNumber)
    : '';

  const showInfo = (!isEdit && step === 0) || (isEdit && editTab === 'info');
  const showVehicles = (!isEdit && step === 1) || (isEdit && editTab === 'vehicles');
  const showPlan = (!isEdit && step === 2) || (isEdit && editTab === 'plan');
  const showOps = (!isEdit && step === 3) || (isEdit && editTab === 'operations');
  const showReview = !isEdit && step === 4;

  const renderStaffSelector = ({ label, value, onChange, eligibleList, domainLabel }) => {
    if (staffLoading) {
      return (
        <div className="space-y-1">
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">{label}</label>
          <p className="text-xs text-slate-500 py-1.5">Loading eligible {domainLabel} staff...</p>
        </div>
      );
    }
    if (staffError) {
      return (
        <div className="space-y-1">
          <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">{label}</label>
          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 flex items-center justify-between gap-2 text-xs text-rose-800">
            <span>{staffError}</span>
            <Button type="button" size="sm" variant="secondary" onClick={loadStaff}>Retry</Button>
          </div>
        </div>
      );
    }
    return (
      <div className="space-y-1">
        <Select label={label} value={value} onChange={onChange}>
          <option value="">Assign later</option>
          {eligibleList.map((s) => (
            <option key={s.id} value={s.id}>{formatStaffLabel(s)}</option>
          ))}
        </Select>
        {eligibleList.length === 0 && (
          <p className="text-[11px] text-amber-700">
            No active {domainLabel} staff eligible for the selected business unit / city. You can proceed with "Assign later".
          </p>
        )}
      </div>
    );
  };

  return (
    <Dialog
      open={open}
      onClose={handleRequestClose}
      title={isEdit ? 'Edit Customer' : 'Add New Customer'}
      subtitle={
        isEdit
          ? `${initialCustomer?.customerName || initialCustomer?.name || ''}${displayCode ? ` · ${displayCode}` : ''}`
          : 'Complete the guided steps to register a customer profile.'
      }
      size="lg"
      footer={
        isEdit ? (
          <>
            <Button type="button" variant="secondary" onClick={handleRequestClose} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" form="customer-form" loading={submitting} icon="save">
              Save Changes
            </Button>
          </>
        ) : onboardingResult ? (
          <div className="flex flex-wrap items-center justify-between w-full gap-2">
            <div className="flex items-center gap-2">
              {onboardingResult.summary?.failedCount > 0 &&
                onboardingResult.results?.some((r) => r.status === 'failed' && r.retryable !== false) && (
                  <Button
                    type="button"
                    variant="secondary"
                    icon="refresh"
                    loading={retryingFailed}
                    onClick={handleRetryFailedItems}
                  >
                    Retry Failed ({onboardingResult.summary.failedCount})
                  </Button>
                )}
            </div>
            <Button
              type="button"
              variant="primary"
              icon="person"
              disabled={retryingFailed}
              onClick={() => {
                onSaved?.(onboardingResult.customerId, {
                  mode: 'create',
                  customerName: onboardingResult.customer?.name || name.trim(),
                  onboarded: true,
                  openCustomer360: true,
                });
              }}
            >
              Open Customer 360
            </Button>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between w-full gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={step === 0 ? handleRequestClose : () => { setError(''); setStep((s) => s - 1); }}
              disabled={submitting}
            >
              {step === 0 ? 'Cancel' : 'Back'}
            </Button>
            <div className="flex flex-wrap items-center gap-2">
              {step < CREATE_STEPS.length - 1 ? (
                <Button key="wizard-next-btn" type="button" variant="primary" onClick={goNext} icon="arrow_forward">
                  Next
                </Button>
              ) : (
                <>
                  {domainSummary.hasAny ? (
                    <>
                      <Button
                        key="wizard-profile-only-btn"
                        type="button"
                        variant="ghost"
                        loading={submitting}
                        onClick={(e) => handleSubmit(e, { createBookings: false })}
                      >
                        Save Profile Only
                      </Button>
                      <Button
                        key="wizard-save-confirm-btn"
                        type="button"
                        variant="primary"
                        loading={submitting}
                        icon="check_circle"
                        onClick={(e) => handleSubmit(e, { createBookings: true })}
                      >
                        {`Save & Confirm Bookings (${selectedServices.length + selectedPackages.length})`}
                      </Button>
                    </>
                  ) : (
                    <Button
                      key="wizard-save-btn"
                      type="button"
                      variant="primary"
                      loading={submitting}
                      icon="person_add"
                      onClick={(e) => handleSubmit(e, { createBookings: false })}
                    >
                      Save Customer
                    </Button>
                  )}
                </>
              )}
            </div>
          </div>
        )
      }
    >
      <form
        id="customer-form"
        onSubmit={(e) => {
          if (!isEdit && (step < CREATE_STEPS.length - 1 || onboardingResult)) {
            e.preventDefault();
            return;
          }
          handleSubmit(e, { createBookings: domainSummary.hasAny });
        }}
        className="space-y-4"
        noValidate
      >
        {/* 5-step stepper for Create OR 4 direct tabs for Edit */}
        {isEdit ? (
          <div className="border-b border-slate-200 -mx-1 px-1">
            <Tabs tabs={EDIT_TABS} activeId={editTab} onChange={(id) => { setError(''); setEditTab(id); }} ariaLabel="Edit customer sections" />
          </div>
        ) : (
          <ol className="grid grid-cols-5 gap-1.5 border-b border-slate-200 pb-3" aria-label="Add customer steps">
            {CREATE_STEPS.map((s) => {
              const active = step === s.id;
              const done = step > s.id;
              return (
                <li key={s.id}>
                  <button
                    type="button"
                    disabled={s.id > step}
                    onClick={() => {
                      if (s.id <= step) {
                        setError('');
                        setStep(s.id);
                      }
                    }}
                    className={`w-full flex flex-col sm:flex-row items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors ${
                      active
                        ? 'bg-blue-600 text-white cursor-pointer'
                        : done
                          ? 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100 cursor-pointer'
                          : 'bg-slate-50 text-slate-400 cursor-default'
                    }`}
                  >
                    <span className="font-bold">{s.id + 1}.</span>
                    <span className="truncate hidden sm:inline">{s.label}</span>
                  </button>
                </li>
              );
            })}
          </ol>
        )}

        {confirmDiscard && (
          <div className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
            <span className="font-medium">You have unsaved changes. Discard them?</span>
            <div className="flex items-center gap-2">
              <Button type="button" size="sm" variant="secondary" onClick={() => setConfirmDiscard(false)}>Keep Editing</Button>
              <Button type="button" size="sm" variant="danger" onClick={onClose}>Discard</Button>
            </div>
          </div>
        )}

        {error && (
          <div role="alert" className="rounded-lg bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-800 flex items-center gap-2">
            <AppIcon name="error" size={16} />
            <span>{error}</span>
          </div>
        )}

        {/* STEP 1: INFO */}
        {showInfo && (
          <div className="space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <Input
                label="Full Name / Organization"
                required
                placeholder="e.g. Rajesh Verma"
                value={name}
                onChange={(e) => { markDirty(); setName(e.target.value); }}
              />
              <div>
                <Input
                  label="Primary Mobile (10-digit)"
                  type="tel"
                  required
                  placeholder="9876543210"
                  value={phone}
                  onChange={(e) => { markDirty(); setPhone(e.target.value); }}
                />
                {checkingPhone && <p className="text-[11px] text-slate-500 mt-1">Checking duplicates...</p>}
                {phoneMatch?.customer && (
                  <p className="text-[11px] text-rose-700 font-medium mt-1">
                    Existing customer match: {phoneMatch.customer.name}
                  </p>
                )}
                {!phoneMatch?.customer && phoneMatch?.lead && (
                  <p className="text-[11px] text-amber-700 font-medium mt-1">
                    Existing lead match: {phoneMatch.lead.name}
                  </p>
                )}
              </div>
              <Input
                label="Alternate Phone (optional)"
                type="tel"
                placeholder="10-digit alternate number"
                value={altPhone}
                onChange={(e) => { markDirty(); setAltPhone(e.target.value); }}
              />
              <Input
                label="Email Address (optional)"
                type="email"
                placeholder="customer@example.com"
                value={email}
                onChange={(e) => { markDirty(); setEmail(e.target.value); }}
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <Select
                label="Business Unit"
                value={businessUnitId}
                disabled={!isSuperadmin && user?.scope?.businessUnitIds?.length === 1}
                onChange={(e) => {
                  markDirty();
                  setBusinessUnitId(e.target.value);
                  setCityId('');
                  setZoneId('');
                }}
              >
                <option value="">Select Business Unit</option>
                {businessUnits.map((bu) => (
                  <option key={bu.id} value={bu.id}>{bu.name}</option>
                ))}
              </Select>
              <Select
                label="City"
                value={cityId}
                disabled={!isSuperadmin && user?.scope?.cityIds?.length === 1}
                onChange={(e) => {
                  markDirty();
                  setCityId(e.target.value);
                  setZoneId('');
                }}
              >
                <option value="">Select City</option>
                {cities.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </Select>
              <Select
                label="Zone (optional)"
                value={zoneId}
                disabled={!cityId}
                onChange={(e) => { markDirty(); setZoneId(e.target.value); }}
              >
                <option value="">{cityId ? 'Optional Zone' : 'Select City First'}</option>
                {zones.map((z) => (
                  <option key={z.id} value={z.id}>{z.name}</option>
                ))}
              </Select>
            </div>

            {!isEdit && (
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3 space-y-2.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-800">Primary Service Address</span>
                  <StatusBadge label="Primary" tone="success" dot />
                </div>
                <CustomerAddressForm
                  value={primaryLocationDraft}
                  onChange={(nextDraft) => { markDirty(); setPrimaryLocationDraft(nextDraft); }}
                  errors={validateAddressDraft(primaryLocationDraft)}
                  showErrors={showAddressErrors}
                  disabled={submitting}
                />
              </div>
            )}

            {isEdit && (
              <Select
                label="Account Status"
                value={isActive ? 'active' : 'inactive'}
                onChange={(e) => { markDirty(); setIsActive(e.target.value === 'active'); }}
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </Select>
            )}
          </div>
        )}

        {/* STEP 2: VEHICLES & ASSETS */}
        {showVehicles && (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h4 className="text-xs font-semibold text-slate-800">Vehicles ({vehicles.length})</h4>
                <p className="text-[11px] text-slate-500">
                  {isEdit
                    ? 'Existing vehicle IDs are preserved when editing.'
                    : 'Register one or more vehicles now, or add them later.'}
                </p>
              </div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                icon="directions_car"
                onClick={() => {
                  markDirty();
                  setVehicles((prev) => [...prev, emptyVehicle(prev.length === 0)]);
                }}
              >
                Add Vehicle
              </Button>
            </div>

            {loadingEditDetails && isEdit ? (
              <p className="text-xs text-slate-500">Loading existing vehicles...</p>
            ) : vehicles.length === 0 ? (
              <p className="text-xs text-slate-500 rounded-lg border border-dashed border-slate-200 p-3">
                No vehicles added yet.
              </p>
            ) : (
              <div className="space-y-2.5">
                {vehicles.map((v, idx) => (
                  <div key={v.id || `new-${idx}`} className="rounded-lg border border-slate-200 bg-slate-50/50 p-3 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-xs font-semibold text-slate-800">Vehicle #{idx + 1}</span>
                        {v.isPrimary && <StatusBadge label="Primary" tone="success" />}
                      </div>
                      <div className="flex items-center gap-3 text-xs">
                        {!v.isPrimary && (
                          <button
                            type="button"
                            onClick={() => updateVehicle(idx, 'isPrimary', true)}
                            className="text-blue-700 hover:underline cursor-pointer"
                          >
                            Set Primary
                          </button>
                        )}
                        <label className="inline-flex items-center gap-1.5 cursor-pointer text-amber-900 font-medium">
                          <input
                            type="checkbox"
                            checked={Boolean(v.platePending)}
                            onChange={(e) => updateVehicle(idx, 'platePending', e.target.checked)}
                          />
                          Registration number not available yet
                        </label>
                        {!v.id && (
                          <button
                            type="button"
                            onClick={() => {
                              markDirty();
                              setVehicles((prev) => prev.filter((_, i) => i !== idx));
                            }}
                            className="text-rose-700 hover:underline cursor-pointer"
                          >
                            Remove
                          </button>
                        )}
                      </div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
                      <Input
                        label="Registration No."
                        disabled={Boolean(v.platePending)}
                        placeholder={v.platePending ? 'Pending' : 'UP 32 AB 1234'}
                        value={v.platePending ? '' : v.registrationNo}
                        onChange={(e) => updateVehicle(idx, 'registrationNo', e.target.value)}
                      />
                      <Input
                        label="Make"
                        placeholder="Hyundai"
                        value={v.carMake}
                        onChange={(e) => updateVehicle(idx, 'carMake', e.target.value)}
                      />
                      <Input
                        label="Model"
                        placeholder="Creta"
                        value={v.carModel}
                        onChange={(e) => updateVehicle(idx, 'carModel', e.target.value)}
                      />
                      <Select
                        label="Seater Type"
                        value={v.seaterType}
                        onChange={(e) => updateVehicle(idx, 'seaterType', e.target.value)}
                        options={SEATER_OPTIONS}
                      />
                    </div>
                    <Input
                      label="Colour (optional)"
                      placeholder="Pearl White"
                      value={v.carColor}
                      onChange={(e) => updateVehicle(idx, 'carColor', e.target.value)}
                    />
                  </div>
                ))}
              </div>
            )}

            {!isEdit && (
              <div className="pt-3 border-t border-slate-100 space-y-2.5">
                <div className="flex items-center justify-between">
                  <div>
                    <h4 className="text-xs font-semibold text-slate-800">Solar Installations ({solars.length})</h4>
                    <p className="text-[11px] text-slate-500">Optional. Add solar sites if booking Solar Cleaning or Solar AMC.</p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    icon="solar_power"
                    onClick={() => {
                      markDirty();
                      setSolars((prev) => [...prev, emptySolar()]);
                    }}
                  >
                    Add Solar Asset
                  </Button>
                </div>
                {solars.map((s, idx) => {
                  const pInfo = resolveSolarPanelInfo(s);
                  return (
                    <div key={idx} className="rounded-lg border border-amber-200 bg-amber-50/30 p-3 space-y-2">
                      <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5 items-end">
                        <Input
                          label="Site Label (optional)"
                          placeholder="e.g. Rooftop Main"
                          value={s.siteLabel}
                          onChange={(e) => {
                            markDirty();
                            setSolars((prev) => prev.map((it, i) => (i === idx ? { ...it, siteLabel: e.target.value } : it)));
                          }}
                        />
                        <Input
                          label="Panel Count"
                          type="number"
                          min="1"
                          placeholder={pInfo.isEstimated ? `~${pInfo.panelCount} (est.)` : 'e.g. 12'}
                          value={s.panelCount}
                          onChange={(e) => {
                            markDirty();
                            setSolars((prev) => prev.map((it, i) => (i === idx ? { ...it, panelCount: e.target.value } : it)));
                          }}
                        />
                        <Input
                          label="Capacity (kW)"
                          type="number"
                          step="0.1"
                          min="0.1"
                          placeholder="e.g. 5.5"
                          value={s.kwLoad}
                          onChange={(e) => {
                            markDirty();
                            setSolars((prev) => prev.map((it, i) => (i === idx ? { ...it, kwLoad: e.target.value } : it)));
                          }}
                        />
                        <div className="flex items-end gap-2">
                          <Input
                            label="Notes"
                            value={s.notes}
                            onChange={(e) => {
                              markDirty();
                              setSolars((prev) => prev.map((it, i) => (i === idx ? { ...it, notes: e.target.value } : it)));
                            }}
                          />
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            icon="delete"
                            aria-label={`Remove solar site ${idx + 1}`}
                            onClick={() => {
                              markDirty();
                              setSolars((prev) => prev.filter((_, i) => i !== idx));
                            }}
                          />
                        </div>
                      </div>
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-medium text-amber-900 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={Boolean(s.isEstimated || pInfo.isEstimated)}
                          onChange={(e) => {
                            markDirty();
                            setSolars((prev) => prev.map((it, i) => (i === idx ? { ...it, isEstimated: e.target.checked } : it)));
                          }}
                        />
                        Estimated panel count – verify on site
                      </label>
                      {pInfo.isEstimated && pInfo.panelCount && (
                        <p className="text-[11px] text-amber-800">
                          Auto-estimated: <strong>~{pInfo.panelCount} panels</strong> from {pInfo.kwLoad} kW (@ {DEFAULT_SOLAR_PANEL_WATTS}W avg). Will be saved as an estimate pending on-site verification — enter exact count if known.
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* STEP 3: SERVICES & PACKAGES */}
        {showPlan && (
          <div className="space-y-4 text-xs">
            {isEdit ? (
              <div className="space-y-3">
                <div className="rounded-lg bg-slate-50 border border-slate-200 px-3 py-2 text-[11px] text-slate-700">
                  Existing active plans and contracts are shown below. To purchase a new package or book a new service for this customer, use the Bookings workflow from the customer directory.
                </div>
                {existingBookings.filter((b) => b.status === 'active').length === 0 &&
                 existingContracts.filter((c) => c.status === 'active').length === 0 ? (
                  <p className="text-slate-500">No active bookings or contracts on file.</p>
                ) : (
                  <div className="space-y-2">
                    {existingBookings.filter((b) => b.status === 'active').map((b) => (
                      <div key={b.id} className="rounded-lg border border-slate-200 p-2.5 flex items-center justify-between">
                        <span className="font-medium text-slate-900">{b.package_name || b.service_type || 'Active Booking'}</span>
                        <StatusBadge label="Active" tone="success" />
                      </div>
                    ))}
                    {existingContracts.filter((c) => c.status === 'active').map((c) => (
                      <div key={c.id} className="rounded-lg border border-slate-200 p-2.5 flex items-center justify-between">
                        <span className="font-medium text-slate-900">
                          {c.contract_number || 'Contract'} ({formatIstDateDisplay(c.start_date, { compact: true })} → {formatIstDateDisplay(c.end_date, { compact: true })})
                        </span>
                        <StatusBadge label="Contract" tone="info" />
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ) : (
              <>
                <div className="rounded-lg bg-blue-50/70 border border-blue-200 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-[11px] text-blue-950">
                  <span>
                    Select individual services and/or packages below, or skip to register a customer profile only. Final commercial pricing and entitlements are created only upon booking confirmation.
                  </span>
                  {(selectedServiceIds.length > 0 || selectedPackageIds.length > 0) && (
                    <button
                      type="button"
                      onClick={clearAllSelections}
                      className="font-semibold text-blue-700 hover:underline cursor-pointer shrink-0"
                    >
                      Clear selections ({selectedServiceIds.length + selectedPackageIds.length})
                    </button>
                  )}
                </div>

                {catalogueError && (
                  <div role="alert" className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 flex items-center justify-between gap-2 text-rose-800">
                    <span>{catalogueError}</span>
                    <Button type="button" size="sm" variant="secondary" onClick={loadCatalogue}>Retry</Button>
                  </div>
                )}

                {catalogueLoading ? (
                  <p className="text-slate-500 py-4 text-center">Loading active services &amp; packages...</p>
                ) : (
                  <div className="space-y-4">
                    {/* Individual Services */}
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <h4 className="font-semibold text-slate-800">Individual Services ({eligibleServices.length})</h4>
                        <span className="text-[11px] text-slate-500">One-time &amp; standalone services</span>
                      </div>
                      {eligibleServices.length === 0 ? (
                        <p className="text-slate-500 rounded-lg border border-dashed border-slate-200 p-3">
                          No active standalone services available for the selected city.
                        </p>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {eligibleServices.map((svc) => {
                            const selected = selectedServiceIds.includes(svc.id);
                            const key = `service:${svc.id}`;
                            const info = classifyService(svc);
                            const assocVehicle = info.assetType === 'vehicle' ? getAssociatedVehicle(key) : null;
                            const assocSolar = info.assetType === 'solar' ? getAssociatedSolar(key) : null;
                            const priceInfo = resolveItemPricing(svc, {
                              kind: 'service',
                              vehicle: assocVehicle,
                              solar: assocSolar,
                              solarTiers,
                            });
                            return (
                              <div
                                key={key}
                                className={`rounded-lg border p-2.5 transition-colors ${
                                  selected ? 'border-blue-600 bg-blue-50/50 ring-1 ring-blue-600/20' : 'border-slate-200 hover:bg-slate-50'
                                }`}
                              >
                                <button
                                  type="button"
                                  aria-pressed={selected}
                                  onClick={() => toggleService(svc.id)}
                                  className="w-full text-left cursor-pointer space-y-1"
                                >
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <AppIcon
                                        name={selected ? 'check_circle' : 'radio_button_unchecked'}
                                        size={16}
                                        className={selected ? 'text-blue-600 shrink-0' : 'text-slate-400 shrink-0'}
                                      />
                                      <span className="font-semibold text-slate-900 truncate">{svc.name}</span>
                                    </div>
                                    <span className={`font-semibold tabular-nums shrink-0 ${priceInfo.status === 'resolved' ? 'text-slate-900' : 'text-amber-700 text-[11px]'}`}>
                                      {priceInfo.label}
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1.5 pl-5 text-[11px] text-slate-500">
                                    <span>{DOMAIN_LABELS[info.domain] || svc.category || 'Service'}</span>
                                    <span>·</span>
                                    <span>{info.isRecurring ? 'Recurring' : 'One-Time'}</span>
                                    {svc.duration_minutes ? (
                                      <>
                                        <span>·</span>
                                        <span>{svc.duration_minutes} min</span>
                                      </>
                                    ) : null}
                                  </div>
                                </button>
                                {selected && info.assetType === 'vehicle' && vehicles.length > 1 && (
                                  <div className="mt-2 pt-2 border-t border-blue-200/70 pl-5">
                                    <Select
                                      label="Target Vehicle"
                                      value={itemAssetMap[key]?.vehicleIdx ?? getPrimaryVehicleIdx() ?? ''}
                                      onChange={(e) => setItemAsset(key, 'vehicleIdx', e.target.value)}
                                    >
                                      {vehicles.map((v, idx) => (
                                        <option key={idx} value={idx}>
                                          {v.registrationNo || `Vehicle #${idx + 1} (Plate Pending)`} ({v.seaterType === '5_plus_seater' ? '5+ Seater' : '5 Seater'})
                                        </option>
                                      ))}
                                    </Select>
                                  </div>
                                )}
                                {selected && info.assetType === 'solar' && solars.length > 1 && (
                                  <div className="mt-2 pt-2 border-t border-blue-200/70 pl-5">
                                    <Select
                                      label="Target Solar Site"
                                      value={itemAssetMap[key]?.solarIdx ?? 0}
                                      onChange={(e) => setItemAsset(key, 'solarIdx', e.target.value)}
                                    >
                                      {solars.map((s, idx) => (
                                        <option key={idx} value={idx}>
                                          {s.siteLabel || `Solar Site #${idx + 1}`} ({formatSolarPanelsLabel(s)})
                                        </option>
                                      ))}
                                    </Select>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Packages & Subscriptions */}
                    <div className="space-y-2 pt-2 border-t border-slate-100">
                      <div className="flex items-center justify-between">
                        <h4 className="font-semibold text-slate-800">Packages &amp; Subscriptions ({eligiblePackages.length})</h4>
                        <span className="text-[11px] text-slate-500">Plans, visit packs &amp; Solar AMC</span>
                      </div>
                      {eligiblePackages.length === 0 ? (
                        <p className="text-slate-500 rounded-lg border border-dashed border-slate-200 p-3">
                          No published packages available for the selected city.
                        </p>
                      ) : (
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          {eligiblePackages.map((pkg) => {
                            const selected = selectedPackageIds.includes(pkg.id);
                            const key = `package:${pkg.id}`;
                            const info = classifyPackage(pkg);
                            const assocVehicle = info.requiresVehicle ? getAssociatedVehicle(key) : null;
                            const assocSolar = info.requiresSolar ? getAssociatedSolar(key) : null;
                            const priceInfo = resolveItemPricing(pkg, {
                              kind: 'package',
                              vehicle: assocVehicle,
                              solar: assocSolar,
                              solarTiers,
                            });
                            const itemsSummary = Array.isArray(pkg.items) && pkg.items.length > 0
                              ? pkg.items.map((it) => `${it.service_name}${Number(it.quantity) > 1 ? ` ×${it.quantity}` : ''}`).join(' + ')
                              : '';

                            return (
                              <div
                                key={key}
                                className={`rounded-lg border p-2.5 transition-colors ${
                                  selected ? 'border-blue-600 bg-blue-50/50 ring-1 ring-blue-600/20' : 'border-slate-200 hover:bg-slate-50'
                                }`}
                              >
                                <button
                                  type="button"
                                  aria-pressed={selected}
                                  onClick={() => togglePackage(pkg.id)}
                                  className="w-full text-left cursor-pointer space-y-1"
                                >
                                  <div className="flex items-start justify-between gap-2">
                                    <div className="flex items-center gap-1.5 min-w-0">
                                      <AppIcon
                                        name={selected ? 'check_circle' : 'radio_button_unchecked'}
                                        size={16}
                                        className={selected ? 'text-blue-600 shrink-0' : 'text-slate-400 shrink-0'}
                                      />
                                      <span className="font-semibold text-slate-900 truncate">{pkg.name}</span>
                                    </div>
                                    <span className={`font-semibold tabular-nums shrink-0 ${priceInfo.status === 'resolved' ? 'text-slate-900' : 'text-amber-700 text-[11px]'}`}>
                                      {priceInfo.label}
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-1.5 pl-5 text-[11px] text-slate-500">
                                    <span>{pkg.validity_days || 30} days</span>
                                    {info.domains.length > 0 ? (
                                      <>
                                        <span>·</span>
                                        <span>{info.domains.map((d) => DOMAIN_LABELS[d] || d).join(' + ')}</span>
                                      </>
                                    ) : (
                                      <>
                                        <span>·</span>
                                        <span className="text-amber-700">Unresolved items</span>
                                      </>
                                    )}
                                  </div>
                                  {itemsSummary && (
                                    <p className="pl-5 text-[11px] text-slate-500 truncate">{itemsSummary}</p>
                                  )}
                                </button>
                                {selected && info.requiresVehicle && vehicles.length > 1 && (
                                  <div className="mt-2 pt-2 border-t border-blue-200/70 pl-5">
                                    <Select
                                      label="Target Vehicle"
                                      value={itemAssetMap[key]?.vehicleIdx ?? getPrimaryVehicleIdx() ?? ''}
                                      onChange={(e) => setItemAsset(key, 'vehicleIdx', e.target.value)}
                                    >
                                      {vehicles.map((v, idx) => (
                                        <option key={idx} value={idx}>
                                          {v.registrationNo || `Vehicle #${idx + 1} (Plate Pending)`} ({v.seaterType === '5_plus_seater' ? '5+ Seater' : '5 Seater'})
                                        </option>
                                      ))}
                                    </Select>
                                  </div>
                                )}
                                {selected && info.requiresSolar && solars.length > 1 && (
                                  <div className="mt-2 pt-2 border-t border-blue-200/70 pl-5">
                                    <Select
                                      label="Target Solar Site"
                                      value={itemAssetMap[key]?.solarIdx ?? 0}
                                      onChange={(e) => setItemAsset(key, 'solarIdx', e.target.value)}
                                    >
                                      {solars.map((s, idx) => (
                                        <option key={idx} value={idx}>
                                          {s.siteLabel || `Solar Site #${idx + 1}`} ({formatSolarPanelsLabel(s)})
                                        </option>
                                      ))}
                                    </Select>
                                  </div>
                                )}
                              </div>
                            );
                          })}
                        </div>
                      )}
                    </div>

                    {/* Missing required asset prompt */}
                    {((domainSummary.requiresVehicle && vehicles.length === 0) ||
                      (domainSummary.requiresSolar && solars.length === 0)) && (
                      <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 flex flex-wrap items-center justify-between gap-2 text-amber-900">
                        <span>
                          {domainSummary.requiresVehicle && vehicles.length === 0 && domainSummary.requiresSolar && solars.length === 0
                            ? 'Selected services require a vehicle and a solar installation before booking.'
                            : domainSummary.requiresVehicle && vehicles.length === 0
                              ? 'Selected vehicle service/package requires a vehicle before booking.'
                              : 'Selected solar service/package requires a solar installation before booking.'}
                        </span>
                        <Button type="button" size="sm" variant="secondary" onClick={() => setStep(1)}>
                          Go to Vehicles &amp; Assets
                        </Button>
                      </div>
                    )}
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {/* STEP 4: SERVICE OPERATIONS (Domain-Conditional) */}
        {showOps && (
          <div className="space-y-4 text-xs">
            {isEdit ? (
              <div className="space-y-3">
                <Select
                  label="Operational Route (DCC)"
                  value={selectedRouteId}
                  onChange={(e) => { markDirty(); setSelectedRouteId(e.target.value); }}
                >
                  <option value="">Assign later</option>
                  {routes.map((r) => (
                    <option key={r.id} value={r.id}>{r.name}</option>
                  ))}
                </Select>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input
                    label="Parking Instructions (optional)"
                    placeholder="e.g. Covered bay B-12"
                    value={parkingNote}
                    onChange={(e) => { markDirty(); setParkingNote(e.target.value); }}
                  />
                  <Input
                    label="Key / Gate Access Instructions (optional)"
                    placeholder="e.g. Watchman at Gate 2"
                    value={keyNote}
                    onChange={(e) => { markDirty(); setKeyNote(e.target.value); }}
                  />
                </div>
                <Textarea
                  label="Operational Notes (optional)"
                  rows={3}
                  placeholder="Preferred call window or service instructions..."
                  value={notes}
                  onChange={(e) => { markDirty(); setNotes(e.target.value); }}
                />
              </div>
            ) : !domainSummary.hasAny ? (
              <div className="space-y-3">
                <div className="rounded-lg border border-slate-200 bg-slate-50 px-3.5 py-3 text-slate-700">
                  <p className="font-semibold text-slate-900">No services or packages selected</p>
                  <p className="text-[11px] text-slate-600 mt-0.5">
                    Service-specific operational controls are hidden. You can register the customer profile now and book services later.
                  </p>
                </div>
                <Textarea
                  label="General Customer / Location Notes (optional)"
                  rows={3}
                  placeholder="Preferred call window or general instructions..."
                  value={notes}
                  onChange={(e) => { markDirty(); setNotes(e.target.value); }}
                />
              </div>
            ) : (
              <div className="space-y-4">
                {domainSummary.unresolvedPackages.length > 0 && (
                  <div role="alert" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
                    Package composition is unresolved for: {domainSummary.unresolvedPackages.map((p) => p.name).join(', ')}. Please verify package items in Services &amp; Add-ons.
                  </div>
                )}

                {/* D1. Daily Car Cleaning Operations */}
                {domainSummary.hasDcc && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 space-y-3">
                    <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                      <div className="flex items-center gap-2">
                        <AppIcon name="route" size={16} className="text-blue-600" />
                        <h4 className="font-semibold text-slate-900">Daily Car Cleaning (DCC) Operations</h4>
                      </div>
                      <StatusBadge label="Recurring Daily" tone="info" />
                    </div>

                    {vehicles.length === 0 && (
                      <div className="rounded-md bg-amber-50 border border-amber-200 px-2.5 py-1.5 flex items-center justify-between gap-2 text-amber-900">
                        <span>No vehicle registered yet. Add a vehicle before creating a confirmed DCC booking.</span>
                        <Button type="button" size="sm" variant="secondary" onClick={() => setStep(1)}>Add Vehicle</Button>
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1">
                        {routesLoading ? (
                          <p className="text-slate-500 py-1.5">Loading DCC routes...</p>
                        ) : routesError ? (
                          <div className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 flex items-center justify-between gap-2 text-rose-800">
                            <span>{routesError}</span>
                            <Button type="button" size="sm" variant="secondary" onClick={loadRoutes}>Retry</Button>
                          </div>
                        ) : (
                          <Select
                            label="DCC Operational Route (optional)"
                            value={selectedRouteId}
                            onChange={(e) => { markDirty(); setSelectedRouteId(e.target.value); }}
                          >
                            <option value="">Assign later</option>
                            {routes.map((r) => (
                              <option key={r.id} value={r.id}>{r.name}</option>
                            ))}
                          </Select>
                        )}
                      </div>

                      {renderStaffSelector({
                        label: 'Preferred DCC Staff (optional)',
                        value: dccStaffId,
                        onChange: (e) => { markDirty(); setDccStaffId(e.target.value); },
                        eligibleList: eligibleDccStaff,
                        domainLabel: 'DCC',
                      })}

                      <Input
                        label="Preferred Start Date"
                        type="date"
                        value={dccStartDate}
                        onChange={(e) => { markDirty(); setDccStartDate(e.target.value); }}
                      />

                      <Select
                        label="DCC Cleaning Schedule"
                        value={dccSchedule}
                        onChange={(e) => { markDirty(); setDccSchedule(e.target.value); }}
                      >
                        <option value="daily">Daily</option>
                        <option value="alternate">Alternate Days</option>
                      </Select>
                    </div>

                    <Textarea
                      label="DCC Operational Notes (optional)"
                      rows={2}
                      placeholder="Morning slot preference, building gate rules..."
                      value={dccNotes}
                      onChange={(e) => { markDirty(); setDccNotes(e.target.value); }}
                    />
                  </div>
                )}

                {/* D2 / D3. Car Wash & Detailing Operations */}
                {domainSummary.hasVehicleWashOrDetailing && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50/50 p-3.5 space-y-3">
                    <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                      <div className="flex items-center gap-2">
                        <AppIcon name="local_car_wash" size={16} className="text-emerald-700" />
                        <h4 className="font-semibold text-slate-900">Car Wash &amp; Detailing Operations</h4>
                      </div>
                      <StatusBadge
                        label={domainSummary.hasRecurringCarWash && !domainSummary.hasOneTimeCarWash ? 'Visit Credits' : 'Appointment'}
                        tone="success"
                      />
                    </div>

                    {vehicles.length === 0 && (
                      <div className="rounded-md bg-amber-50 border border-amber-200 px-2.5 py-1.5 flex items-center justify-between gap-2 text-amber-900">
                        <span>No vehicle registered yet. Add a vehicle before booking a car wash.</span>
                        <Button type="button" size="sm" variant="secondary" onClick={() => setStep(1)}>Add Vehicle</Button>
                      </div>
                    )}

                    {domainSummary.hasRecurringCarWash && (
                      <p className="text-[11px] text-slate-600 bg-white border border-slate-200 rounded-md px-2.5 py-1.5">
                        Visit entitlements are tracked independently from daily cleaning. A preferred staff selection here does not lock future visits.
                      </p>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {renderStaffSelector({
                        label: 'Preferred Car Wash Staff (optional)',
                        value: washStaffId,
                        onChange: (e) => { markDirty(); setWashStaffId(e.target.value); },
                        eligibleList: eligibleCarWashStaff,
                        domainLabel: 'car wash',
                      })}

                      <Input
                        label={domainSummary.hasOneTimeCarWash ? 'Preferred Booking Date' : 'Preferred Start Date'}
                        type="date"
                        value={washStartDate}
                        onChange={(e) => { markDirty(); setWashStartDate(e.target.value); }}
                      />

                      {domainSummary.hasOneTimeCarWash && (
                        <Select
                          label="Preferred Time Window (optional)"
                          value={washPreferredTime}
                          onChange={(e) => { markDirty(); setWashPreferredTime(e.target.value); }}
                        >
                          <option value="">Any available slot</option>
                          <option value="Morning (08:00 - 12:00)">Morning (08:00 - 12:00)</option>
                          <option value="Afternoon (12:00 - 16:00)">Afternoon (12:00 - 16:00)</option>
                          <option value="Evening (16:00 - 19:00)">Evening (16:00 - 19:00)</option>
                        </Select>
                      )}
                    </div>

                    <Textarea
                      label="Car Wash Operational Notes (optional)"
                      rows={2}
                      placeholder="Water/power point access, special wash instructions..."
                      value={washNotes}
                      onChange={(e) => { markDirty(); setWashNotes(e.target.value); }}
                    />
                  </div>
                )}

                {/* Shared Vehicle Parking & Key Access (shown once when any vehicle domain is active) */}
                {domainSummary.requiresVehicle && (
                  <div className="rounded-lg border border-slate-200 p-3 grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <Input
                      label="Vehicle Parking Instructions (optional)"
                      placeholder="e.g. Covered bay B-12"
                      value={parkingNote}
                      onChange={(e) => { markDirty(); setParkingNote(e.target.value); }}
                    />
                    <Input
                      label="Key / Gate Access Instructions (optional)"
                      placeholder="e.g. Watchman at Gate 2"
                      value={keyNote}
                      onChange={(e) => { markDirty(); setKeyNote(e.target.value); }}
                    />
                  </div>
                )}

                {/* D4 / D5. Solar Cleaning Operations */}
                {domainSummary.hasSolar && (
                  <div className="rounded-lg border border-amber-200 bg-amber-50/30 p-3.5 space-y-3">
                    <div className="flex items-center justify-between border-b border-amber-200 pb-2">
                      <div className="flex items-center gap-2">
                        <AppIcon name="solar_power" size={16} className="text-amber-700" />
                        <h4 className="font-semibold text-slate-900">Solar Cleaning Operations</h4>
                      </div>
                      <StatusBadge label={domainSummary.hasSolarAmc ? 'Solar AMC' : 'Solar Service'} tone="warning" />
                    </div>

                    {solars.length === 0 ? (
                      <div className="rounded-md bg-amber-50 border border-amber-200 px-2.5 py-1.5 flex items-center justify-between gap-2 text-amber-900">
                        <span>No solar installation registered yet. Add panel count &amp; capacity in Step 2 for accurate quoting.</span>
                        <Button type="button" size="sm" variant="secondary" onClick={() => setStep(1)}>Add Solar Site</Button>
                      </div>
                    ) : (
                      <div className="rounded-md bg-white border border-amber-200/80 px-2.5 py-2 text-[11px] text-slate-700">
                        Registered Solar Site(s): {solars.map((s, idx) => `${s.siteLabel || `Site #${idx + 1}`}: ${formatSolarPanelsLabel(s)}${s.kwLoad ? ` (${s.kwLoad} kW)` : ''}`).join(' · ')}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      {renderStaffSelector({
                        label: 'Preferred Solar Staff (optional)',
                        value: solarStaffId,
                        onChange: (e) => { markDirty(); setSolarStaffId(e.target.value); },
                        eligibleList: eligibleSolarStaff,
                        domainLabel: 'solar',
                      })}

                      <Input
                        label={domainSummary.hasSolarAmc ? 'Preferred AMC Commencement Date' : 'Preferred Solar Booking Date'}
                        type="date"
                        value={solarStartDate}
                        onChange={(e) => { markDirty(); setSolarStartDate(e.target.value); }}
                      />

                      <Input
                        label="Rooftop / Site Access Instructions (optional)"
                        placeholder="e.g. Terrace key with security"
                        value={rooftopAccess}
                        onChange={(e) => { markDirty(); setRooftopAccess(e.target.value); }}
                      />

                      <Select
                        label="Water Availability (optional)"
                        value={waterAvailability}
                        onChange={(e) => { markDirty(); setWaterAvailability(e.target.value); }}
                      >
                        <option value="">Not specified</option>
                        <option value="Available on rooftop">Available on rooftop</option>
                        <option value="Customer to arrange">Customer to arrange</option>
                        <option value="Pipe / tap on ground floor">Pipe / tap on ground floor</option>
                      </Select>
                    </div>

                    <Textarea
                      label="Solar Safety &amp; Operational Notes (optional)"
                      rows={2}
                      placeholder="Inverter location, ladder requirement, safety notes..."
                      value={solarNotes}
                      onChange={(e) => { markDirty(); setSolarNotes(e.target.value); }}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {/* STEP 5: REVIEW & SAVE / POST-SUBMISSION VERIFIED CONFIRMATION */}
        {showReview && onboardingResult && (
          <div className="space-y-3 text-xs">
            {onboardingResult.summary?.allSucceeded ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 flex items-start gap-2.5 text-emerald-950">
                <AppIcon name="check_circle" size={18} className="text-emerald-600 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="font-semibold">
                    Customer &amp; {onboardingResult.summary.createdCount} service record{onboardingResult.summary.createdCount === 1 ? '' : 's'} created successfully
                  </p>
                  <p className="text-[11px] text-emerald-800">
                    {onboardingResult.customer?.name || name} · <span className="font-mono font-semibold">{onboardingResult.customerCode}</span> · {onboardingResult.vehicles?.length || 0} vehicle(s) · {onboardingResult.solarInstallations?.length || 0} solar site(s)
                  </p>
                </div>
              </div>
            ) : (
              <div role="alert" className="rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 flex items-start gap-2.5 text-amber-950">
                <AppIcon name="warning" size={18} className="text-amber-600 shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="font-semibold">
                    Customer created successfully. {onboardingResult.summary?.failedCount || 0} service booking{(onboardingResult.summary?.failedCount || 0) === 1 ? '' : 's'} could not be created.
                  </p>
                  <p className="text-[11px] text-amber-900">
                    Customer <span className="font-mono font-semibold">{onboardingResult.customerCode}</span> and all successful records are safely saved. Click <strong>Retry Failed</strong> to retry only the incomplete operation(s).
                  </p>
                </div>
              </div>
            )}

            <div className="space-y-2">
              <h4 className="font-semibold text-slate-900">Persisted Service Outcomes</h4>
              {(onboardingResult.results || []).map((row) => (
                <div
                  key={row.itemKey}
                  className={`rounded-lg border p-3 space-y-1.5 ${
                    row.status === 'created'
                      ? 'border-emerald-200 bg-white'
                      : 'border-rose-200 bg-rose-50/40'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-semibold text-slate-900">{row.label}</span>
                      {row.reference && (
                        <span className="text-[10px] font-mono bg-slate-100 border border-slate-200 text-slate-700 rounded px-1.5 py-0.5">
                          {row.reference}
                        </span>
                      )}
                      {row.entityType && (
                        <StatusBadge
                          label={row.entityType === 'contract' ? 'AMC Contract' : 'Booking'}
                          tone={row.entityType === 'contract' ? 'info' : 'success'}
                        />
                      )}
                    </div>
                    <StatusBadge
                      label={row.status === 'created' ? 'Created' : 'Failed'}
                      tone={row.status === 'created' ? 'success' : 'danger'}
                    />
                  </div>
                  {row.status === 'created' ? (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-600">
                      {row.assetLabel && <span>Asset: <strong>{row.assetLabel}</strong></span>}
                      <span>Schedule: <strong>{row.schedulingStatus === 'pending_scheduling' ? 'Pending scheduling' : row.schedulingStatus === 'recurring_daily' ? 'Recurring daily' : row.schedulingStatus === 'visits_scheduled' ? `${row.workOccurrenceIds?.length || 0} visit(s) scheduled` : (row.scheduledDate || 'Scheduled')}</strong></span>
                      <span>Staff: <strong>{row.assignmentStatus === 'assigned' ? 'Assigned' : 'Pending assignment'}</strong></span>
                      {row.totalAmount != null && row.totalAmount > 0 && (
                        <span>Amount: <strong>₹{Number(row.totalAmount).toLocaleString('en-IN')}</strong> ({row.financialStatus})</span>
                      )}
                      {row.idempotentReplay && <StatusBadge label="Existing record reused" tone="neutral" />}
                    </div>
                  ) : (
                    <p className="text-[11px] text-rose-800">{row.error || 'Could not persist this service record.'}</p>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {showReview && !onboardingResult && (
          <div className="space-y-3 text-xs">
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2">
              <h4 className="font-semibold text-slate-900">1. Customer Information</h4>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div><dt className="text-slate-500">Name</dt><dd className="font-semibold text-slate-900">{name}</dd></div>
                <div><dt className="text-slate-500">Primary Mobile</dt><dd className="font-semibold text-slate-900">{phone}</dd></div>
                <div><dt className="text-slate-500">Business Unit / City</dt><dd className="text-slate-800">{selectedBuName} · {selectedCityName}</dd></div>
                <div>
                  <dt className="text-slate-500">Primary Service Location</dt>
                  <dd className="text-slate-800">
                    {[primaryLocationDraft.houseUnitDetails, primaryLocationDraft.buildingSociety, primaryLocationDraft.locality].filter(Boolean).join(', ') || 'Configured'}
                  </dd>
                </div>
              </dl>
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2">
              <h4 className="font-semibold text-slate-900">2. Registered Assets</h4>
              {vehicles.length === 0 && solars.length === 0 ? (
                <p className="text-slate-500">No vehicles or solar installations added yet.</p>
              ) : (
                <div className="space-y-1.5">
                  {vehicles.map((v, idx) => (
                    <div key={idx} className="flex items-center justify-between text-slate-800">
                      <span>
                        Vehicle #{idx + 1}: {v.platePending ? 'Plate Pending' : v.registrationNo}
                        {v.carMake || v.carModel ? ` · ${[v.carMake, v.carModel].filter(Boolean).join(' ')}` : ''}
                      </span>
                      <StatusBadge label={v.seaterType === '5_plus_seater' ? '5+ Seater' : '5 Seater'} tone="neutral" />
                    </div>
                  ))}
                  {solars.map((s, idx) => (
                    <div key={idx} className="flex items-center justify-between text-slate-800">
                      <span>Solar #{idx + 1}{s.siteLabel ? ` (${s.siteLabel})` : ''}: {formatSolarPanelsLabel(s)}</span>
                      {s.kwLoad ? <StatusBadge label={`${s.kwLoad} kW`} tone="warning" /> : null}
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2">
              <h4 className="font-semibold text-slate-900">3. Services &amp; Packages to Create</h4>
              {!domainSummary.hasAny ? (
                <p className="text-slate-500">Customer-only registration (no services or packages selected).</p>
              ) : (
                <div className="space-y-2">
                  {selectedServices.map((svc) => {
                    const key = `service:${svc.id}`;
                    const info = classifyService(svc);
                    const assocVeh = info.assetType === 'vehicle' ? getAssociatedVehicle(key) : null;
                    const assocSol = info.assetType === 'solar' ? getAssociatedSolar(key) : null;
                    const priceInfo = resolveItemPricing(svc, {
                      kind: 'service',
                      vehicle: assocVeh,
                      solar: assocSol,
                      solarTiers,
                    });
                    const assetText = info.assetType === 'solar'
                      ? (assocSol ? `${assocSol.siteLabel || 'Solar Site'} (${formatSolarPanelsLabel(assocSol)})` : 'Missing solar site')
                      : (assocVeh ? (assocVeh.platePending ? 'Plate Pending' : assocVeh.registrationNo) : 'Missing vehicle');
                    return (
                      <div key={key} className="rounded-md bg-white border border-slate-200 px-2.5 py-2 space-y-0.5">
                        <div className="flex items-center justify-between gap-2 text-slate-800">
                          <span><strong className="text-slate-900">Booking:</strong> {svc.name}</span>
                          <span className="font-semibold tabular-nums">{priceInfo.label}</span>
                        </div>
                        <p className="text-[11px] text-slate-500">Asset: {assetText} · Date: {info.domain === 'solar' ? solarStartDate : (info.domain === 'dcc' ? dccStartDate : washStartDate)}</p>
                      </div>
                    );
                  })}
                  {selectedPackages.map((pkg) => {
                    const key = `package:${pkg.id}`;
                    const info = classifyPackage(pkg);
                    const isSolarAmc = info.hasSolar && !info.requiresVehicle && Number(pkg.validity_days || 0) >= 90;
                    const assocVeh = info.requiresVehicle ? getAssociatedVehicle(key) : null;
                    const assocSol = info.requiresSolar ? getAssociatedSolar(key) : null;
                    const priceInfo = resolveItemPricing(pkg, {
                      kind: 'package',
                      vehicle: assocVeh,
                      solar: assocSol,
                      solarTiers,
                    });
                    const assetText = info.requiresSolar && !info.requiresVehicle
                      ? (assocSol ? `${assocSol.siteLabel || 'Solar Site'} (${formatSolarPanelsLabel(assocSol)})` : 'Missing solar site')
                      : (assocVeh ? (assocVeh.platePending ? 'Plate Pending' : assocVeh.registrationNo) : 'Missing vehicle');
                    return (
                      <div key={key} className="rounded-md bg-white border border-slate-200 px-2.5 py-2 space-y-0.5">
                        <div className="flex items-center justify-between gap-2 text-slate-800">
                          <span><strong className="text-slate-900">{isSolarAmc ? 'AMC Contract:' : 'Package Booking:'}</strong> {pkg.name}</span>
                          <span className="font-semibold tabular-nums">{priceInfo.label}</span>
                        </div>
                        <p className="text-[11px] text-slate-500">Asset: {assetText} · Start: {info.hasSolar && !info.requiresVehicle ? solarStartDate : (info.hasDcc ? dccStartDate : washStartDate)}</p>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {domainSummary.hasAny && (
              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2">
                <h4 className="font-semibold text-slate-900">4. Operational Preferences</h4>
                <div className="space-y-1.5 text-slate-800">
                  {domainSummary.hasDcc && (
                    <div>
                      <span className="font-semibold text-slate-900">Daily Car Cleaning: </span>
                      Route: {selectedRouteName || 'Pending (Assign later)'} · Staff: {dccStaffObj ? `Preferred (${formatStaffLabel(dccStaffObj)})` : 'Pending (Assign later)'} · Schedule: {dccSchedule}
                    </div>
                  )}
                  {domainSummary.hasVehicleWashOrDetailing && (
                    <div>
                      <span className="font-semibold text-slate-900">Car Wash / Detailing: </span>
                      Staff: {washStaffObj ? `Preferred (${formatStaffLabel(washStaffObj)})` : 'Pending (Assign later)'}
                      {washPreferredTime ? ` · Window: ${washPreferredTime}` : ''}
                    </div>
                  )}
                  {domainSummary.hasSolar && (
                    <div>
                      <span className="font-semibold text-slate-900">Solar Cleaning: </span>
                      Staff: {solarStaffObj ? `Preferred (${formatStaffLabel(solarStaffObj)})` : 'Pending (Assign later)'}
                      {rooftopAccess ? ` · Access: ${rooftopAccess}` : ''}
                      {waterAvailability ? ` · Water: ${waterAvailability}` : ''}
                    </div>
                  )}
                </div>
              </div>
            )}

            {domainSummary.hasAny && (selectedServices.length + selectedPackages.length) === 1 && (() => {
              const isPkg = selectedPackages.length === 1;
              const obj = isPkg ? selectedPackages[0] : selectedServices[0];
              const key = isPkg ? `package:${obj.id}` : `service:${obj.id}`;
              const info = isPkg ? classifyPackage(obj) : classifyService(obj);
              const veh = (isPkg ? info.requiresVehicle : info.assetType === 'vehicle') ? getAssociatedVehicle(key) : null;
              const sol = (isPkg ? info.requiresSolar : info.assetType === 'solar') ? getAssociatedSolar(key) : null;
              const priceMeta = resolveItemPricing(obj, {
                kind: isPkg ? 'package' : 'service',
                vehicle: veh,
                solar: sol,
                solarTiers,
              });
              const baseAmt = priceMeta?.status === 'resolved' ? Number(priceMeta.amount || 0) : 0;
              if (baseAmt <= 0) return null;
              return (
                <BookingCheckoutSection
                  value={checkoutState}
                  onChange={setCheckoutState}
                  customerId={createdCustomerId || ''}
                  businessUnitId={businessUnitId || ''}
                  serviceLabel={obj.name}
                  assetLabel={
                    (isPkg ? info.requiresSolar && !info.requiresVehicle : info.assetType === 'solar')
                      ? (sol ? `${sol.siteLabel || 'Solar Site'} (${formatSolarPanelsLabel(sol)})` : '')
                      : (veh ? (veh.platePending ? 'Plate Pending' : veh.registrationNo) : '')
                  }
                  baseAmount={baseAmt}
                  addonsTotal={0}
                  docType="standard_service_bill"
                  onContextLoaded={setCheckoutContext}
                />
              );
            })()}

            {domainSummary.hasAny && (selectedServices.length + selectedPackages.length) > 1 && (() => {
              let totalEstimated = 0;
              const rows = [];
              for (const svc of selectedServices) {
                const key = `service:${svc.id}`;
                const info = classifyService(svc);
                const veh = info.assetType === 'vehicle' ? getAssociatedVehicle(key) : null;
                const sol = info.assetType === 'solar' ? getAssociatedSolar(key) : null;
                const priceMeta = resolveItemPricing(svc, { kind: 'service', vehicle: veh, solar: sol, solarTiers });
                const amt = priceMeta?.status === 'resolved' ? Number(priceMeta.amount || 0) : 0;
                totalEstimated += amt;
                rows.push({ key, name: svc.name, kind: 'Service', label: priceMeta.label, resolved: priceMeta.status === 'resolved' });
              }
              for (const pkg of selectedPackages) {
                const key = `package:${pkg.id}`;
                const info = classifyPackage(pkg);
                const veh = info.requiresVehicle ? getAssociatedVehicle(key) : null;
                const sol = info.requiresSolar ? getAssociatedSolar(key) : null;
                const priceMeta = resolveItemPricing(pkg, { kind: 'package', vehicle: veh, solar: sol, solarTiers });
                const amt = priceMeta?.status === 'resolved' ? Number(priceMeta.amount || 0) : 0;
                totalEstimated += amt;
                rows.push({ key, name: pkg.name, kind: 'Package', label: priceMeta.label, resolved: priceMeta.status === 'resolved' });
              }
              return (
                <div className="rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 overflow-hidden text-xs">
                  <div className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-50 dark:bg-slate-800/80 border-b border-slate-200 dark:border-slate-700">
                    <div className="flex items-center gap-1.5">
                      <AppIcon name="receipt_long" size={15} className="text-blue-600 dark:text-blue-400" />
                      <span className="font-semibold text-slate-900 dark:text-slate-100">Consolidated Multi-Item Financial Review ({rows.length} items)</span>
                    </div>
                    <StatusBadge label="Pay Later (Unpaid)" tone="neutral" />
                  </div>
                  <div className="p-3 space-y-2">
                    <div className="divide-y divide-slate-100 dark:divide-slate-800">
                      {rows.map((r) => (
                        <div key={r.key} className="flex items-center justify-between py-1.5 gap-2">
                          <span className="text-slate-800 dark:text-slate-200 truncate">
                            <span className="text-slate-400 mr-1">[{r.kind}]</span>{r.name}
                          </span>
                          <span className={`tabular-nums shrink-0 ${r.resolved ? 'font-semibold text-slate-900 dark:text-slate-100' : 'text-amber-700 dark:text-amber-400'}`}>
                            {r.label}
                          </span>
                        </div>
                      ))}
                    </div>
                    <div className="rounded-lg bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-700 px-2.5 py-2 flex items-center justify-between font-semibold tabular-nums">
                      <span className="text-slate-700 dark:text-slate-300">Estimated Total Payable</span>
                      <span className="text-slate-950 dark:text-white">₹{totalEstimated.toLocaleString('en-IN', { maximumFractionDigits: 2 })}</span>
                    </div>
                    <p className="text-[11px] text-slate-500 dark:text-slate-400">
                      Each booking/contract creates its own canonical bill (no statutory GST auto-issued before finance review). Complete payment below to record <strong>one single receipt</strong> allocated across all bills automatically.
                    </p>
                  </div>
                  {totalEstimated > 0 && (
                    <div className="px-3 pb-3">
                      <BookingCheckoutSection
                        value={checkoutState}
                        onChange={setCheckoutState}
                        customerId={createdCustomerId || ''}
                        businessUnitId={businessUnitId || ''}
                        serviceLabel={`Combined (${rows.length} selected items)`}
                        assetLabel="Multi-item consolidated settlement"
                        baseAmount={totalEstimated}
                        addonsTotal={0}
                        docType="standard_service_bill"
                        onContextLoaded={setCheckoutContext}
                      />
                    </div>
                  )}
                </div>
              );
            })()}

            <p className="text-[11px] text-slate-500">
              {domainSummary.hasAny ? (
                <>
                  <strong>Save &amp; Confirm Bookings</strong> registers the customer, saves all assets, and creates the confirmed canonical booking / AMC contract records immediately with server-verified references. Use <strong>Save Profile Only</strong> only if you do not want to create bookings yet.
                </>
              ) : (
                <>
                  <strong>Save Customer</strong> records the customer profile and assets only (no bookings, invoices, or entitlements).
                </>
              )}
            </p>
          </div>
        )}
      </form>
    </Dialog>
  );
}

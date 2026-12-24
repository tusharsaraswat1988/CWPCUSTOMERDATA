import React, { useEffect, useMemo, useState } from 'react';
import { AppIcon, Button, Dialog, Input, Select, StatusBadge, Tabs, Textarea } from '../components/ui';
import {
  CustomerAddressForm,
  createEmptyAddressDraft,
  draftToLocationPayload,
  validateAddressDraft,
} from '../components/CustomerAddressForm';
import { restRequest as getV1 } from '../lib/apiClient';
import { useAuth } from '../lib/authContext';
import {
  formatDisplayCustomerCode,
  isValidIndianPhone,
  normalizeIndianPhoneDigits,
} from '../lib/customerDisplay';
import { formatIstDateDisplay } from '../lib/dateTime';

const SEATER_OPTIONS = [
  { value: '5_seater', label: 'Hatchback / Sedan (Up to 5 Seater)' },
  { value: '5_plus_seater', label: 'SUV / MUV (5+ Seater)' },
];

const CREATE_STEPS = [
  { id: 0, label: 'Customer Info', icon: 'person' },
  { id: 1, label: 'Vehicles & Assets', icon: 'directions_car' },
  { id: 2, label: 'Plan & Billing', icon: 'loyalty' },
  { id: 3, label: 'Operations', icon: 'route' },
  { id: 4, label: 'Review & Save', icon: 'fact_check' },
];

const EDIT_TABS = [
  { id: 'info', label: 'Info', icon: 'person' },
  { id: 'vehicles', label: 'Vehicles', icon: 'directions_car' },
  { id: 'plan', label: 'Plan', icon: 'loyalty' },
  { id: 'operations', label: 'Operations', icon: 'route' },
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
    panelCount: '',
    kwLoad: '',
    notes: '',
  };
}

function fmtMoney(val) {
  const num = Number(val);
  if (!Number.isFinite(num)) return '₹0';
  return `₹${num.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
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

  // Step 3: Plan & Billing (read-only catalogue preview + interest selection — never fabricates payment/entitlement)
  const [packages, setPackages] = useState([]);
  const [selectedPlanIds, setSelectedPlanIds] = useState([]);
  const [existingBookings, setExistingBookings] = useState([]);
  const [existingContracts, setExistingContracts] = useState([]);

  // Step 4: Operations
  const [routes, setRoutes] = useState([]);
  const [selectedRouteId, setSelectedRouteId] = useState('');
  const [parkingNote, setParkingNote] = useState('');
  const [keyNote, setKeyNote] = useState('');

  // Reference data
  const [businessUnits, setBusinessUnits] = useState([]);
  const [cities, setCities] = useState([]);
  const [zones, setZones] = useState([]);

  // Form status
  const [phoneMatch, setPhoneMatch] = useState(null);
  const [checkingPhone, setCheckingPhone] = useState(false);
  const [loadingEditDetails, setLoadingEditDetails] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [isDirty, setIsDirty] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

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
    setSelectedPlanIds([]);
    setSelectedRouteId('');
    setParkingNote('');
    setKeyNote('');
    setSolars([]);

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

      // Load full existing profile so Edit tabs have real pre-populated IDs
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

  // Load reference data (BUs, packages, routes)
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
    getV1('/api/v1/catalogue/packages')
      .then((res) => {
        if (!cancelled) {
          const list = Array.isArray(res?.packages) ? res.packages : [];
          setPackages(list.filter((p) => p.is_active !== false && String(p.status || 'published').toLowerCase() !== 'archived'));
        }
      })
      .catch(() => {});
    getV1('/api/v1/ops/routes')
      .then((res) => {
        if (!cancelled) {
          const list = Array.isArray(res?.routes) ? res.routes : [];
          setRoutes(list.filter((r) => r.is_active !== false));
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [open, isEdit]);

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
    if (submitting) return;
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
        return `Vehicle #${i + 1}: enter a registration number or mark "Plate Pending".`;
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

  const togglePlan = (pkgId) => {
    markDirty();
    setSelectedPlanIds((prev) =>
      prev.includes(pkgId) ? prev.filter((id) => id !== pkgId) : [...prev, pkgId]
    );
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
  const selectedPlans = useMemo(
    () => packages.filter((p) => selectedPlanIds.includes(p.id)),
    [packages, selectedPlanIds]
  );

  const handleSubmit = async (e) => {
    e?.preventDefault?.();
    if (submitting) return;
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

    const normPhone = normalizeIndianPhoneDigits(phone);
    const normAlt = altPhone.trim() ? normalizeIndianPhoneDigits(altPhone) : null;

    setSubmitting(true);
    try {
      if (isEdit) {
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

        // Preserve existing vehicle IDs: update existing vehicles and create only new ones
        const defaultLocId = existingLocations.find((l) => l.is_primary)?.id || existingLocations[0]?.id || '';
        for (const v of vehicles) {
          const targetLoc = v.locationId || defaultLocId;
          if (!targetLoc) continue;
          const cleanReg = v.platePending ? '' : String(v.registrationNo || '').trim().toUpperCase();
          if (!cleanReg && !v.platePending) continue;
          const combinedModel = [String(v.carMake || '').trim(), String(v.carModel || '').trim()]
            .filter((part, idx, arr) => part && arr.indexOf(part) === idx)
            .join(' ');
          await getV1('/api/v1/crm/vehicles', {
            method: 'POST',
            body: {
              vehicle: {
                id: v.id || undefined,
                customerId: initialCustomer.id,
                locationId: targetLoc,
                registrationNo: cleanReg || 'PLATE-PENDING',
                carModel: combinedModel || null,
                seaterType: v.seaterType || '5_seater',
                carColor: String(v.carColor || '').trim() || null,
              },
            },
          }).catch(() => {});
        }

        setIsDirty(false);
        onSaved?.(initialCustomer.id, { mode: 'edit', customerName: name.trim() });
      } else {
        // Combine operational preference notes honestly (never fabricate entitlements or payments)
        const noteLines = [];
        if (notes.trim()) noteLines.push(notes.trim());
        if (selectedPlans.length > 0) {
          noteLines.push(`Preferred Plan(s): ${selectedPlans.map((p) => p.name).join(', ')}`);
        }
        if (selectedRouteName) {
          noteLines.push(`Preferred Route: ${selectedRouteName}`);
        }
        if (keyNote.trim()) {
          noteLines.push(`Key / Access: ${keyNote.trim()}`);
        }

        const primaryLocPayload = draftToLocationPayload(
          {
            ...primaryLocationDraft,
            parkingDetails: parkingNote.trim() || primaryLocationDraft.parkingDetails,
            gateEntryInstructions: keyNote.trim() || primaryLocationDraft.gateEntryInstructions,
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

        const res = await getV1('/api/v1/crm/customers', {
          method: 'POST',
          body: {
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
          },
        });
        if (!res || res.success === false) {
          throw new Error(res?.error || 'Failed to create customer.');
        }

        const newCustomerId = res.customerId || res.customer?.id || null;
        // Persist optional solar installations if added
        if (newCustomerId && solars.length > 0) {
          try {
            const profRes = await getV1(`/api/v1/crm/customers/${encodeURIComponent(newCustomerId)}/profile`);
            const primaryLocId = profRes?.profile?.addresses?.[0]?.id;
            if (primaryLocId) {
              for (const s of solars) {
                const panels = parseInt(s.panelCount, 10);
                if (!Number.isInteger(panels) || panels <= 0) continue;
                await getV1('/api/v1/crm/solar-installations', {
                  method: 'POST',
                  body: {
                    solarInstallation: {
                      customerId: newCustomerId,
                      locationId: primaryLocId,
                      panelCount: panels,
                      kwLoad: s.kwLoad ? Number(s.kwLoad) : null,
                      notes: s.notes.trim() || null,
                    },
                  },
                }).catch(() => {});
              }
            }
          } catch {
            // Do not fail customer creation if optional solar attachment fails
          }
        }

        setIsDirty(false);
        onSaved?.(newCustomerId, { mode: 'create', customerName: name.trim() });
      }
    } catch (err) {
      setError(err.message || 'Failed to save customer.');
    } finally {
      setSubmitting(false);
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
        ) : (
          <div className="flex items-center justify-between w-full gap-2">
            <Button
              type="button"
              variant="secondary"
              onClick={step === 0 ? handleRequestClose : () => { setError(''); setStep((s) => s - 1); }}
              disabled={submitting}
            >
              {step === 0 ? 'Cancel' : 'Back'}
            </Button>
            <div className="flex items-center gap-2">
              {step < CREATE_STEPS.length - 1 ? (
                <Button type="button" variant="primary" onClick={goNext} icon="arrow_forward">
                  Next
                </Button>
              ) : (
                <Button type="submit" form="customer-form" loading={submitting} icon="person_add">
                  Create Customer
                </Button>
              )}
            </div>
          </div>
        )
      }
    >
      <form id="customer-form" onSubmit={handleSubmit} className="space-y-4" noValidate>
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
                    onClick={() => {
                      if (s.id <= step) {
                        setError('');
                        setStep(s.id);
                      }
                    }}
                    className={`w-full flex flex-col sm:flex-row items-center justify-center gap-1 rounded-lg px-2 py-1.5 text-[11px] font-medium transition-colors cursor-pointer ${
                      active
                        ? 'bg-blue-600 text-white'
                        : done
                          ? 'bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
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

        {/* INFO */}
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

        {/* VEHICLES & ASSETS */}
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
                        <label className="inline-flex items-center gap-1 cursor-pointer text-slate-600">
                          <input
                            type="checkbox"
                            checked={Boolean(v.platePending)}
                            onChange={(e) => updateVehicle(idx, 'platePending', e.target.checked)}
                          />
                          Plate Pending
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
                  <h4 className="text-xs font-semibold text-slate-800">Solar Installations (optional)</h4>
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
                {solars.map((s, idx) => (
                  <div key={idx} className="rounded-lg border border-amber-200 bg-amber-50/30 p-3 grid grid-cols-1 sm:grid-cols-3 gap-2.5 items-end">
                    <Input
                      label="Panel Count"
                      type="number"
                      min="1"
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
                      value={s.kwLoad}
                      onChange={(e) => {
                        markDirty();
                        setSolars((prev) => prev.map((it, i) => (i === idx ? { ...it, kwLoad: e.target.value } : it)));
                      }}
                    />
                    <div className="flex items-center gap-2">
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
                        onClick={() => setSolars((prev) => prev.filter((_, i) => i !== idx))}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* PLAN & BILLING */}
        {showPlan && (
          <div className="space-y-3 text-xs">
            {isEdit && (existingBookings.length > 0 || existingContracts.length > 0) && (
              <div className="space-y-2 pb-2 border-b border-slate-100">
                <h4 className="font-semibold text-slate-800">Active / Existing Plans</h4>
                {existingBookings.filter((b) => b.status === 'active').map((b) => (
                  <div key={b.id} className="rounded-lg border border-slate-200 p-2.5 flex items-center justify-between">
                    <span>{b.package_name || b.service_type || 'Active Booking'}</span>
                    <StatusBadge label="Active" tone="success" />
                  </div>
                ))}
                {existingContracts.filter((c) => c.status === 'active').map((c) => (
                  <div key={c.id} className="rounded-lg border border-slate-200 p-2.5 flex items-center justify-between">
                    <span>{c.contract_number || 'Contract'} ({formatIstDateDisplay(c.start_date, { compact: true })} → {formatIstDateDisplay(c.end_date, { compact: true })})</span>
                    <StatusBadge label="Contract" tone="info" />
                  </div>
                ))}
              </div>
            )}

            <div className="rounded-lg bg-blue-50/70 border border-blue-200 px-3 py-2 text-[11px] text-blue-950">
              Canonical catalogue prices are shown below. Selecting a plan records customer preference only — active entitlements and payments are created via the Bookings &amp; Billing workflow after customer confirmation.
            </div>

            {packages.length === 0 ? (
              <p className="text-slate-500">No published catalogue packages available right now.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-60 overflow-y-auto pr-1">
                {packages.map((pkg) => {
                  const selected = selectedPlanIds.includes(pkg.id);
                  const price = pkg.base_price ?? pkg.price ?? pkg.amount;
                  return (
                    <button
                      key={pkg.id}
                      type="button"
                      onClick={() => !isEdit && togglePlan(pkg.id)}
                      className={`text-left rounded-lg border p-2.5 transition-colors cursor-pointer ${
                        selected ? 'border-blue-600 bg-blue-50/50' : 'border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-semibold text-slate-900">{pkg.name}</span>
                        {price !== undefined && price !== null && Number(price) > 0 ? (
                          <span className="font-semibold text-slate-900 tabular-nums shrink-0">{fmtMoney(price)}</span>
                        ) : (
                          <span className="text-[11px] text-slate-400 shrink-0">Quote</span>
                        )}
                      </div>
                      <p className="text-[11px] text-slate-500 mt-0.5">{pkg.category || pkg.package_type || 'Package'}</p>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        )}

        {/* OPERATIONS */}
        {showOps && (
          <div className="space-y-3">
            <Select
              label="Operational Route (optional)"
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
        )}

        {/* REVIEW & SAVE */}
        {showReview && (
          <div className="space-y-3 text-xs">
            <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-3.5 space-y-2">
              <h4 className="font-semibold text-slate-900">Review Customer Profile</h4>
              <dl className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <div><dt className="text-slate-500">Name</dt><dd className="font-semibold text-slate-900">{name}</dd></div>
                <div><dt className="text-slate-500">Primary Mobile</dt><dd className="font-semibold text-slate-900">{phone}</dd></div>
                <div><dt className="text-slate-500">Business Unit / City</dt><dd className="text-slate-800">{selectedBuName} · {selectedCityName}</dd></div>
                <div><dt className="text-slate-500">Vehicles / Solar</dt><dd className="text-slate-800">{vehicles.length} vehicle(s) · {solars.length} solar site(s)</dd></div>
                {selectedPlans.length > 0 && (
                  <div className="sm:col-span-2"><dt className="text-slate-500">Preferred Plan(s)</dt><dd className="text-slate-800">{selectedPlans.map((p) => p.name).join(', ')}</dd></div>
                )}
                {selectedRouteName && (
                  <div className="sm:col-span-2"><dt className="text-slate-500">Preferred Route</dt><dd className="text-slate-800">{selectedRouteName}</dd></div>
                )}
              </dl>
            </div>
            <p className="text-[11px] text-slate-500">
              Saving creates the customer identity, primary location, and optional vehicles/solar assets without fabricating payments or unverified entitlements.
            </p>
          </div>
        )}
      </form>
    </Dialog>
  );
}

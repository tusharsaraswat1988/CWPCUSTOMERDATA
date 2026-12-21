import React, { useEffect, useMemo, useState } from 'react';
import { Button, Dialog, Input, Select, StatusBadge, Textarea } from '../components/ui';
import { restRequest as getV1 } from '../lib/apiClient';
import { useAuth } from '../lib/authContext';

const SEATER_OPTIONS = [
  { value: '5_seater', label: 'Hatchback / Sedan (Up to 5 Seater)' },
  { value: '5_plus_seater', label: 'SUV / MUV (5+ Seater)' },
];

const LOCATION_LABELS = [
  { value: 'Home', label: 'Home' },
  { value: 'Office', label: 'Office' },
  { value: 'Apartment', label: 'Apartment' },
  { value: 'Other', label: 'Other' },
];

function normalizeIndianPhoneInput(raw) {
  const digits = String(raw || '').replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) return digits.slice(2);
  if (digits.length === 11 && digits.startsWith('0')) return digits.slice(1);
  return digits;
}

function isValidIndianPhone(raw) {
  return /^[6-9]\d{9}$/.test(normalizeIndianPhoneInput(raw));
}

function emptyVehicle() {
  return {
    registrationNo: '',
    platePending: false,
    carMake: '',
    carModel: '',
    seaterType: '5_seater',
    carColor: '',
  };
}

function emptyExtraLocation() {
  return {
    label: 'Office',
    addressText: '',
    parkingDetails: '',
    googleMapsUrl: '',
  };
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

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [notes, setNotes] = useState('');
  const [isActive, setIsActive] = useState(true);

  const [businessUnitId, setBusinessUnitId] = useState('');
  const [cityId, setCityId] = useState('');
  const [zoneId, setZoneId] = useState('');

  const [primaryLabel, setPrimaryLabel] = useState('Home');
  const [primaryAddress, setPrimaryAddress] = useState('');
  const [primaryParking, setPrimaryParking] = useState('');
  const [primaryMapsUrl, setPrimaryMapsUrl] = useState('');
  const [extraLocations, setExtraLocations] = useState([]);

  const [showVehicles, setShowVehicles] = useState(false);
  const [initialVehicles, setInitialVehicles] = useState([]);

  const [businessUnits, setBusinessUnits] = useState([]);
  const [cities, setCities] = useState([]);
  const [zones, setZones] = useState([]);

  const [phoneMatch, setPhoneMatch] = useState(null);
  const [checkingPhone, setCheckingPhone] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [isDirty, setIsDirty] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  // Initialize state whenever dialog opens
  useEffect(() => {
    if (!open) return;
    setError('');
    setPhoneMatch(null);
    setConfirmDiscard(false);
    setIsDirty(false);
    if (isEdit && initialCustomer) {
      setName(initialCustomer.customerName || initialCustomer.name || '');
      setPhone(initialCustomer.customerNumber || initialCustomer.phone || '');
      setEmail(initialCustomer.email || '');
      setNotes(initialCustomer.notes || '');
      setIsActive(initialCustomer.isActive !== false && String(initialCustomer.status || '').toLowerCase() !== 'inactive');
      setBusinessUnitId(initialCustomer.businessUnitId || initialCustomer.business_unit_id || '');
      setCityId(initialCustomer.cityId || initialCustomer.city_id || '');
      setZoneId(initialCustomer.zoneId || initialCustomer.zone_id || '');
      setPrimaryLabel('Home');
      setPrimaryAddress('');
      setPrimaryParking('');
      setPrimaryMapsUrl('');
      setExtraLocations([]);
      setShowVehicles(false);
      setInitialVehicles([]);
    } else {
      const defaultBu = !isSuperadmin && user?.scope?.businessUnitIds?.length === 1 ? user.scope.businessUnitIds[0] : '';
      const defaultCity = !isSuperadmin && user?.scope?.cityIds?.length === 1 ? user.scope.cityIds[0] : '';
      setName('');
      setPhone('');
      setEmail('');
      setNotes('');
      setIsActive(true);
      setBusinessUnitId(defaultBu);
      setCityId(defaultCity);
      setZoneId('');
      setPrimaryLabel('Home');
      setPrimaryAddress('');
      setPrimaryParking('');
      setPrimaryMapsUrl('');
      setExtraLocations([]);
      setShowVehicles(false);
      setInitialVehicles([]);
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
          if (!isEdit && !businessUnitId && list.length === 1) {
            setBusinessUnitId(list[0].id);
          }
        }
      })
      .catch(() => {
        if (!cancelled) setBusinessUnits([]);
      });
    return () => { cancelled = true; };
  }, [open, isEdit]);

  // Load Cities for selected BU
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
      .catch(() => {
        if (!cancelled) setCities([]);
      });
    return () => { cancelled = true; };
  }, [open, businessUnitId]);

  // Load Zones for selected City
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
      .catch(() => {
        if (!cancelled) setZones([]);
      });
    return () => { cancelled = true; };
  }, [open, cityId]);

  // Debounced duplicate mobile lookup
  useEffect(() => {
    if (!open) return;
    const norm = normalizeIndianPhoneInput(phone);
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
    }, 280);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, phone, isEdit, initialCustomer?.id]);

  const markDirty = () => {
    if (!isDirty) setIsDirty(true);
    if (confirmDiscard) setConfirmDiscard(false);
  };

  const selectedBuName = useMemo(
    () => businessUnits.find((b) => String(b.id) === String(businessUnitId))?.name || 'Default / Auto-assigned',
    [businessUnits, businessUnitId]
  );
  const selectedCityName = useMemo(
    () => cities.find((c) => String(c.id) === String(cityId))?.name || 'Not specified',
    [cities, cityId]
  );

  const handleRequestClose = () => {
    if (submitting) return;
    if (isDirty && !confirmDiscard) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  };

  const handleAddLocation = () => {
    markDirty();
    setExtraLocations((prev) => [...prev, emptyExtraLocation()]);
  };

  const handleUpdateExtraLocation = (idx, key, val) => {
    markDirty();
    setExtraLocations((prev) => prev.map((loc, i) => (i === idx ? { ...loc, [key]: val } : loc)));
  };

  const handleRemoveExtraLocation = (idx) => {
    markDirty();
    setExtraLocations((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleAddVehicle = () => {
    markDirty();
    setShowVehicles(true);
    setInitialVehicles((prev) => [...prev, emptyVehicle()]);
  };

  const handleUpdateVehicle = (idx, key, val) => {
    markDirty();
    setInitialVehicles((prev) => prev.map((v, i) => (i === idx ? { ...v, [key]: val } : v)));
  };

  const handleRemoveVehicle = (idx) => {
    markDirty();
    setInitialVehicles((prev) => prev.filter((_, i) => i !== idx));
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    setError('');

    const trimmedName = name.trim();
    if (!trimmedName) {
      setError('Customer name is required.');
      return;
    }
    const normPhone = normalizeIndianPhoneInput(phone);
    if (!isValidIndianPhone(normPhone)) {
      setError('Please enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9).');
      return;
    }
    if (!isEdit && !primaryAddress.trim()) {
      setError('Primary service address is required.');
      return;
    }
    if (email.trim() && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError('Please enter a valid email address.');
      return;
    }

    if (!isEdit) {
      for (let i = 0; i < initialVehicles.length; i++) {
        const v = initialVehicles[i];
        if (!v.platePending && !String(v.registrationNo || '').trim()) {
          setError(`Vehicle #${i + 1}: enter a registration number or mark "Plate Pending".`);
          return;
        }
      }
    }

    setSubmitting(true);
    try {
      if (isEdit) {
        const payload = {
          id: initialCustomer.id,
          profileOnly: true,
          customerName: trimmedName,
          customerNumber: normPhone,
          email: email.trim() || null,
          notes: notes.trim() || null,
          businessUnitId: businessUnitId || null,
          cityId: cityId || null,
          zoneId: zoneId || null,
          isActive,
        };
        const res = await getV1(`/api/v1/crm/customers/${encodeURIComponent(initialCustomer.id)}`, {
          method: 'PATCH',
          body: { customerData: payload },
        });
        if (!res || res.success === false) {
          throw new Error(res?.error || 'Failed to update customer profile.');
        }
        setIsDirty(false);
        onSaved?.(initialCustomer.id, { mode: 'edit', customerName: trimmedName });
      } else {
        const locations = [
          {
            label: primaryLabel || 'Home',
            addressText: primaryAddress.trim(),
            parkingDetails: primaryParking.trim() || null,
            googleMapsUrl: primaryMapsUrl.trim() || null,
            cityId: cityId || null,
            zoneId: zoneId || null,
            isPrimary: true,
          },
          ...extraLocations
            .filter((l) => String(l.addressText || '').trim())
            .map((l) => ({
              label: l.label || 'Other',
              addressText: String(l.addressText).trim(),
              parkingDetails: String(l.parkingDetails || '').trim() || null,
              googleMapsUrl: String(l.googleMapsUrl || '').trim() || null,
              cityId: cityId || null,
              zoneId: zoneId || null,
              isPrimary: false,
            })),
        ];

        const cleanedVehicles = initialVehicles
          .filter((v) => v.platePending || String(v.registrationNo || '').trim() || String(v.carModel || '').trim())
          .map((v) => {
            const combinedModel = [String(v.carMake || '').trim(), String(v.carModel || '').trim()].filter(Boolean).join(' ');
            return {
              registrationNo: v.platePending ? '' : String(v.registrationNo || '').trim().toUpperCase(),
              platePending: Boolean(v.platePending),
              carMake: String(v.carMake || '').trim() || null,
              carModel: combinedModel || null,
              seaterType: v.seaterType || '5_seater',
              carColor: String(v.carColor || '').trim() || null,
            };
          });

        const payload = {
          profileOnly: true,
          customerName: trimmedName,
          customerNumber: normPhone,
          email: email.trim() || null,
          notes: notes.trim() || null,
          businessUnitId: businessUnitId || null,
          cityId: cityId || null,
          zoneId: zoneId || null,
          locations,
          vehicles: cleanedVehicles,
        };

        const res = await getV1('/api/v1/crm/customers', {
          method: 'POST',
          body: { customerData: payload },
        });
        if (!res || res.success === false) {
          throw new Error(res?.error || 'Failed to create customer.');
        }
        setIsDirty(false);
        onSaved?.(res.customerId || res.customer?.id || null, {
          mode: 'create',
          customerName: trimmedName,
        });
      }
    } catch (err) {
      setError(err.message || 'Failed to save customer.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={handleRequestClose}
      title={isEdit ? `Edit Customer Profile` : 'Add New Customer'}
      subtitle={
        isEdit
          ? `Partial update for ${initialCustomer?.customerName || initialCustomer?.name || 'customer'} — preserves vehicles, locations, bookings, contracts, and ledger.`
          : 'Create customer identity, service location(s), and optional vehicles without auto-creating bookings or charges.'
      }
      size="lg"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={handleRequestClose} disabled={submitting}>
            Cancel
          </Button>
          <Button type="submit" form="customer-form" loading={submitting} icon={isEdit ? 'save' : 'person_add'}>
            {isEdit ? 'Save Changes' : 'Create Customer'}
          </Button>
        </>
      }
    >
      <form id="customer-form" onSubmit={handleSubmit} className="space-y-5" noValidate>
        {confirmDiscard && (
          <div className="rounded-xl bg-amber-50 border border-amber-200 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-amber-900">
            <span className="font-medium">You have unsaved changes in this customer form. Discard them?</span>
            <div className="flex items-center gap-2">
              <Button type="button" size="sm" variant="secondary" onClick={() => setConfirmDiscard(false)}>
                Keep Editing
              </Button>
              <Button type="button" size="sm" variant="danger" onClick={onClose}>
                Discard Changes
              </Button>
            </div>
          </div>
        )}

        {error && (
          <div role="alert" className="rounded-xl bg-rose-50 border border-rose-200 px-3.5 py-2.5 text-sm text-rose-800 flex items-center gap-2">
            <span className="material-symbols-outlined text-[18px] shrink-0">error</span>
            <span>{error}</span>
          </div>
        )}

        {/* Section A: Customer Identity */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              A. Customer Identity &amp; Org Scope
            </h3>
            {isEdit && initialCustomer?.customerCode && (
              <StatusBadge label={initialCustomer.customerCode} tone="neutral" />
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <Input
              label="Full Name / Organization"
              required
              placeholder="e.g. Rajesh Verma"
              value={name}
              onChange={(e) => {
                markDirty();
                setName(e.target.value);
              }}
            />
            <div>
              <Input
                label="Primary Mobile (10-digit)"
                type="tel"
                required
                placeholder="9876543210"
                value={phone}
                onChange={(e) => {
                  markDirty();
                  setPhone(e.target.value);
                }}
              />
              {checkingPhone && <p className="text-[11px] text-slate-500 mt-1">Checking existing directory...</p>}
              {phoneMatch?.customer && (
                <p className="text-[11px] text-rose-700 font-medium mt-1">
                  Active customer match: {phoneMatch.customer.name} ({phoneMatch.customer.customerCode || 'existing'})
                </p>
              )}
              {!phoneMatch?.customer && phoneMatch?.lead && (
                <p className="text-[11px] text-amber-700 font-medium mt-1">
                  Existing lead match: {phoneMatch.lead.name} (status: {phoneMatch.lead.leadStatus || 'open'})
                </p>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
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
              <option value="">Default / Unassigned</option>
              {businessUnits.map((bu) => (
                <option key={bu.id} value={bu.id}>
                  {bu.name} {bu.code ? `(${bu.code})` : ''}
                </option>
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
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>

            <Select
              label="Zone"
              value={zoneId}
              disabled={!cityId}
              onChange={(e) => {
                markDirty();
                setZoneId(e.target.value);
              }}
            >
              <option value="">{cityId ? 'Optional Zone' : 'Select City First'}</option>
              {zones.map((z) => (
                <option key={z.id} value={z.id}>
                  {z.name}
                </option>
              ))}
            </Select>
          </div>
        </section>

        {/* Section B: Customer Locations (Create Mode) */}
        {!isEdit ? (
          <section className="space-y-3 pt-2 border-t border-slate-100">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  B. Service Locations
                </h3>
                <p className="text-[11px] text-slate-500">
                  Register one primary service address and optionally add extra addresses.
                </p>
              </div>
              <Button type="button" size="sm" variant="tonal" icon="add_location_alt" onClick={handleAddLocation}>
                Add Another Location
              </Button>
            </div>

            <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-700">Primary Location</span>
                <Select
                  aria-label="Primary Location Label"
                  value={primaryLabel}
                  onChange={(e) => {
                    markDirty();
                    setPrimaryLabel(e.target.value);
                  }}
                  options={LOCATION_LABELS}
                  className="w-36"
                />
              </div>

              <Input
                label="Primary Service Address"
                required
                placeholder="House / Flat No., Society, Sector, Landmark"
                value={primaryAddress}
                onChange={(e) => {
                  markDirty();
                  setPrimaryAddress(e.target.value);
                }}
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Input
                  label="Google Maps Link (optional)"
                  type="url"
                  placeholder="https://maps.google.com/..."
                  value={primaryMapsUrl}
                  onChange={(e) => {
                    markDirty();
                    setPrimaryMapsUrl(e.target.value);
                  }}
                />
                <Input
                  label="Parking / Access Instructions (optional)"
                  placeholder="e.g. Gate 2 basement pillar B14"
                  value={primaryParking}
                  onChange={(e) => {
                    markDirty();
                    setPrimaryParking(e.target.value);
                  }}
                />
              </div>
            </div>

            {extraLocations.map((loc, idx) => (
              <div key={idx} className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-700">Additional Location #{idx + 2}</span>
                  <div className="flex items-center gap-2">
                    <Select
                      aria-label={`Location ${idx + 2} Label`}
                      value={loc.label}
                      onChange={(e) => handleUpdateExtraLocation(idx, 'label', e.target.value)}
                      options={LOCATION_LABELS}
                      className="w-32"
                    />
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      icon="delete"
                      onClick={() => handleRemoveExtraLocation(idx)}
                      aria-label={`Remove location ${idx + 2}`}
                    >
                      Remove
                    </Button>
                  </div>
                </div>
                <Input
                  label="Address"
                  placeholder="Secondary residence, workplace, or site address"
                  value={loc.addressText}
                  onChange={(e) => handleUpdateExtraLocation(idx, 'addressText', e.target.value)}
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Input
                    label="Google Maps Link (optional)"
                    value={loc.googleMapsUrl}
                    onChange={(e) => handleUpdateExtraLocation(idx, 'googleMapsUrl', e.target.value)}
                  />
                  <Input
                    label="Parking / Access Instructions (optional)"
                    value={loc.parkingDetails}
                    onChange={(e) => handleUpdateExtraLocation(idx, 'parkingDetails', e.target.value)}
                  />
                </div>
              </div>
            ))}
          </section>
        ) : (
          <div className="rounded-xl bg-slate-50 border border-slate-200 px-3.5 py-2.5 text-xs text-slate-600 flex items-center gap-2">
            <span className="material-symbols-outlined text-[16px] text-slate-500">info</span>
            <span>
              Service locations, vehicles, and solar assets are managed individually from the Customer Profile drawer to keep multi-asset history intact.
            </span>
          </div>
        )}

        {/* Section C: Email, Status & Customer Notes */}
        <section className="space-y-3 pt-2 border-t border-slate-100">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
            {isEdit ? 'B. Contact & Account Status' : 'C. Contact Details & Profile Notes'}
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <Input
              label="Email Address (optional)"
              type="email"
              placeholder="customer@example.com"
              value={email}
              onChange={(e) => {
                markDirty();
                setEmail(e.target.value);
              }}
            />
            {isEdit && (
              <Select
                label="Customer Account Status"
                value={isActive ? 'active' : 'inactive'}
                onChange={(e) => {
                  markDirty();
                  setIsActive(e.target.value === 'active');
                }}
              >
                <option value="active">Active</option>
                <option value="inactive">Inactive / Deactivated</option>
              </Select>
            )}
          </div>
          <Textarea
            label="Profile & Operational Notes (optional)"
            placeholder="Access preferences, call window, or internal customer notes..."
            rows={2}
            value={notes}
            onChange={(e) => {
              markDirty();
              setNotes(e.target.value);
            }}
          />
        </section>

        {/* Section D: Optional Initial Vehicle Registration (Create Mode only) */}
        {!isEdit && (
          <section className="space-y-3 pt-2 border-t border-slate-100">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">
                  D. Optional Initial Vehicles
                </h3>
                <p className="text-[11px] text-slate-500">
                  Vehicles are optional during onboarding. Registering a vehicle does not create a booking or assign staff.
                </p>
              </div>
              <Button type="button" size="sm" variant="secondary" icon="directions_car" onClick={handleAddVehicle}>
                Add Vehicle
              </Button>
            </div>

            {(showVehicles || initialVehicles.length > 0) && initialVehicles.map((v, idx) => (
              <div key={idx} className="rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-semibold text-slate-700">Vehicle #{idx + 1}</span>
                  <div className="flex items-center gap-3">
                    <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(v.platePending)}
                        onChange={(e) => handleUpdateVehicle(idx, 'platePending', e.target.checked)}
                      />
                      <span>Plate Pending</span>
                    </label>
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      icon="delete"
                      onClick={() => handleRemoveVehicle(idx)}
                      aria-label={`Remove vehicle ${idx + 1}`}
                    >
                      Remove
                    </Button>
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <Input
                    label="Registration No."
                    disabled={Boolean(v.platePending)}
                    placeholder={v.platePending ? 'Pending allocation' : 'e.g. UP 32 AB 1234'}
                    value={v.platePending ? '' : v.registrationNo}
                    onChange={(e) => handleUpdateVehicle(idx, 'registrationNo', e.target.value)}
                  />
                  <Input
                    label="Make / Brand"
                    placeholder="e.g. Hyundai"
                    value={v.carMake}
                    onChange={(e) => handleUpdateVehicle(idx, 'carMake', e.target.value)}
                  />
                  <Input
                    label="Model"
                    placeholder="e.g. Creta"
                    value={v.carModel}
                    onChange={(e) => handleUpdateVehicle(idx, 'carModel', e.target.value)}
                  />
                  <Select
                    label="Vehicle Segment"
                    value={v.seaterType}
                    onChange={(e) => handleUpdateVehicle(idx, 'seaterType', e.target.value)}
                    options={SEATER_OPTIONS}
                  />
                </div>
                <Input
                  label="Colour (optional)"
                  placeholder="e.g. Pearl White"
                  value={v.carColor}
                  onChange={(e) => handleUpdateVehicle(idx, 'carColor', e.target.value)}
                />
              </div>
            ))}
          </section>
        )}

        {/* Section E: Review & Architecture Boundary Summary */}
        <section className="rounded-xl bg-blue-50/70 border border-blue-200/80 p-3.5 text-xs text-slate-700 space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2 font-semibold text-blue-950">
            <span>{isEdit ? 'Review Profile Update' : 'Review & Save Summary'}</span>
            <span>BU: {selectedBuName} · City: {selectedCityName}</span>
          </div>
          {!isEdit && (
            <p className="text-slate-600">
              Saving will persist {name.trim() || 'this customer'} with {1 + extraLocations.filter((l) => l.addressText.trim()).length} location(s) and {initialVehicles.length} vehicle(s). No booking, package purchase, entitlement, staff, or route assignment is created here.
            </p>
          )}
        </section>
      </form>
    </Dialog>
  );
}

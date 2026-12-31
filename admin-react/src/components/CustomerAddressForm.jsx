import React, { useEffect, useId, useRef, useState } from 'react';
import { AppIcon, Button, Input } from './ui';
import { restRequest } from '../lib/apiClient';
import {
  AddressMapPickerDialog,
  AddressMapPreview,
  isValidCoordinatePair,
  parseGoogleMapsUrlClient,
} from './AddressMapPicker';

export const PRESET_IDENTITIES = ['Home', 'Office', 'Shop', 'Factory', 'Other'];

export const ADDRESS_TYPE_CONFIG = [
  {
    value: 'house',
    label: 'House',
    unitLabel: 'House / Plot Number',
    unitPlaceholder: 'e.g. House No. 24, Plot 18',
    helperText: 'Enter house number, plot number, or independent bungalow details.',
  },
  {
    value: 'flat_apartment',
    label: 'Flat / Apartment',
    unitLabel: 'Flat / Unit Number & Tower / Block',
    unitPlaceholder: 'e.g. Flat 302, Tower B',
    helperText: 'Include flat/unit number and tower or block if applicable.',
  },
  {
    value: 'commercial',
    label: 'Commercial',
    unitLabel: 'Shop / Unit / Office Number',
    unitPlaceholder: 'e.g. Shop No. 8, Ground Floor',
    helperText: 'Include shop, office, bay, or floor number inside the building or complex.',
  },
  {
    value: 'other',
    label: 'Other',
    unitLabel: 'Address / Unit Details',
    unitPlaceholder: 'e.g. Gate 2, Farmhouse No. 4, Shed B',
    helperText: 'Enter the specific unit, plot, or site identifier.',
  },
];

export function getAddressTypeMeta(typeValue) {
  return ADDRESS_TYPE_CONFIG.find((t) => t.value === typeValue) || ADDRESS_TYPE_CONFIG[0];
}

export function createEmptyAddressDraft(overrides = {}) {
  return {
    id: null,
    identityPreset: 'Home',
    customLabel: '',
    addressType: 'house',
    houseUnitDetails: '',
    locality: '',
    buildingSociety: '',
    streetRoad: '',
    landmark: '',
    gateEntryInstructions: '',
    parkingDetails: '',
    addressNotes: '',
    onsiteContactName: '',
    onsiteContactMobile: '',
    googleMapsUrl: '',
    latitude: null,
    longitude: null,
    locationSource: null,
    locationVerifiedAt: null,
    needsPinReview: false,
    isPrimary: true,
    legacyAddressText: '',
    needsAddressReview: false,
    ...overrides,
  };
}

export function locationRecordToDraft(loc) {
  if (!loc) return createEmptyAddressDraft();
  const rawLabel = String(loc.label || loc.location_name || 'Home').trim();
  const isPreset = PRESET_IDENTITIES.slice(0, 4).includes(rawLabel);
  const rawType = String(loc.address_type || loc.addressType || '').trim().toLowerCase();
  const validType = ADDRESS_TYPE_CONFIG.some((t) => t.value === rawType) ? rawType : '';

  return {
    id: loc.id || null,
    identityPreset: isPreset ? rawLabel : 'Other',
    customLabel: isPreset ? '' : (rawLabel === 'Other' ? '' : rawLabel),
    addressType: validType,
    houseUnitDetails: loc.house_unit_details || loc.houseUnitDetails || '',
    locality: loc.locality || '',
    buildingSociety: loc.building_society || loc.buildingSociety || '',
    streetRoad: loc.street_road || loc.streetRoad || '',
    landmark: loc.landmark || '',
    gateEntryInstructions: loc.gate_entry_instructions || loc.gateEntryInstructions || '',
    parkingDetails: loc.parking_details || loc.parkingDetails || '',
    addressNotes: loc.address_notes || loc.addressNotes || '',
    onsiteContactName: loc.onsite_contact_name || loc.onsiteContactName || '',
    onsiteContactMobile: loc.onsite_contact_mobile || loc.onsiteContactMobile || '',
    googleMapsUrl: loc.google_maps_url || loc.googleMapsUrl || '',
    latitude: loc.latitude != null && loc.latitude !== '' ? Number(loc.latitude) : null,
    longitude: loc.longitude != null && loc.longitude !== '' ? Number(loc.longitude) : null,
    locationSource: loc.location_source || loc.locationSource || null,
    locationVerifiedAt: loc.location_verified_at || loc.locationVerifiedAt || null,
    needsPinReview: false,
    isPrimary: Boolean(loc.is_primary ?? loc.isPrimary),
    legacyAddressText: loc.legacy_address_text || loc.legacyAddressText || loc.address_text || loc.addressText || '',
    needsAddressReview: Boolean(loc.needs_address_review || loc.needsAddressReview || (!loc.house_unit_details && !loc.locality && loc.address_text)),
  };
}

export function resolveIdentityLabel(draft) {
  if (!draft) return 'Home';
  if (draft.identityPreset === 'Other') {
    return String(draft.customLabel || '').trim() || 'Other';
  }
  return draft.identityPreset || 'Home';
}

export function validateAddressDraft(draft) {
  const errors = {};
  const label = draft.identityPreset === 'Other'
    ? String(draft.customLabel || '').trim()
    : String(draft.identityPreset || '').trim();
  if (!label) {
    errors.label = draft.identityPreset === 'Other'
      ? 'Please enter a custom address identity label.'
      : 'Address identity is required.';
  }
  if (!draft.addressType || !ADDRESS_TYPE_CONFIG.some((t) => t.value === draft.addressType)) {
    errors.addressType = 'Please select an address type.';
  }
  if (!String(draft.houseUnitDetails || '').trim()) {
    errors.houseUnitDetails = `${getAddressTypeMeta(draft.addressType).unitLabel} is required.`;
  }
  if (!String(draft.locality || '').trim()) {
    errors.locality = 'Locality / Area is required.';
  }
  const mobile = String(draft.onsiteContactMobile || '').trim();
  if (mobile) {
    const digits = mobile.replace(/\D/g, '');
    if (digits.length < 10 || digits.length > 13) {
      errors.onsiteContactMobile = 'Enter a valid 10-digit mobile number.';
    }
  }
  const urlCheck = parseGoogleMapsUrlClient(draft.googleMapsUrl);
  if (!urlCheck.validUrl) {
    errors.googleMapsUrl = urlCheck.error || 'Enter a valid http:// or https:// Google Maps URL.';
  }
  return errors;
}

export function draftToLocationPayload(draft, extra = {}) {
  const label = resolveIdentityLabel(draft);
  const houseUnitDetails = String(draft.houseUnitDetails || '').trim();
  const buildingSociety = String(draft.buildingSociety || '').trim() || null;
  const streetRoad = String(draft.streetRoad || '').trim() || null;
  const locality = String(draft.locality || '').trim();
  const landmark = String(draft.landmark || '').trim() || null;

  const composedParts = [
    houseUnitDetails,
    buildingSociety,
    streetRoad,
    locality,
    landmark ? `Near ${landmark.replace(/^near\s+/i, '')}` : null,
  ].filter(Boolean);

  return {
    ...(draft.id ? { id: draft.id } : {}),
    addressVersion: 'v1',
    label,
    locationName: label,
    addressType: draft.addressType,
    houseUnitDetails,
    locality,
    buildingSociety,
    streetRoad,
    landmark,
    gateEntryInstructions: String(draft.gateEntryInstructions || '').trim() || null,
    parkingDetails: String(draft.parkingDetails || '').trim() || null,
    addressNotes: String(draft.addressNotes || '').trim() || null,
    onsiteContactName: String(draft.onsiteContactName || '').trim() || null,
    onsiteContactMobile: String(draft.onsiteContactMobile || '').trim() || null,
    googleMapsUrl: String(draft.googleMapsUrl || '').trim() || null,
    latitude: draft.latitude != null && draft.latitude !== '' && Number.isFinite(Number(draft.latitude)) ? Number(draft.latitude) : null,
    longitude: draft.longitude != null && draft.longitude !== '' && Number.isFinite(Number(draft.longitude)) ? Number(draft.longitude) : null,
    locationSource: draft.locationSource || null,
    locationVerifiedAt: draft.locationVerifiedAt || null,
    addressText: composedParts.join(', '),
    isPrimary: Boolean(draft.isPrimary),
    ...extra,
  };
}

export function formatStructuredAddressLines(loc) {
  if (!loc) return { header: '', primaryLine: '', areaLine: '', landmarkLine: '', isLegacy: false };
  const label = loc.label || loc.location_name || 'Home';
  const rawType = String(loc.address_type || loc.addressType || '').toLowerCase();
  const typeObj = ADDRESS_TYPE_CONFIG.find((t) => t.value === rawType);
  const typeLabel = typeObj ? typeObj.label : (rawType === 'primary' || rawType === 'secondary' ? 'Legacy Address' : (loc.addressTypeLabel || ''));
  const header = typeLabel ? `${label} · ${typeLabel}` : label;

  const houseUnit = loc.house_unit_details || loc.houseUnitDetails || '';
  const building = loc.building_society || loc.buildingSociety || '';
  const street = loc.street_road || loc.streetRoad || '';
  const locality = loc.locality || '';
  const landmark = loc.landmark || '';
  const isLegacy = Boolean(loc.needs_address_review || loc.needsAddressReview || (!houseUnit && !locality));

  if (isLegacy) {
    return {
      header,
      primaryLine: loc.address_text || loc.addressText || loc.legacy_address_text || '',
      areaLine: '',
      landmarkLine: '',
      isLegacy: true,
    };
  }

  return {
    header,
    primaryLine: houseUnit,
    areaLine: [building, street, locality].filter(Boolean).join(', '),
    landmarkLine: landmark ? `Landmark: ${landmark}` : '',
    isLegacy: false,
  };
}

export function CustomerAddressForm({
  value,
  onChange,
  errors = {},
  showErrors = false,
  disabled = false,
}) {
  const uid = useId();
  const [localityOptions, setLocalityOptions] = useState([]);
  const [touched, setTouched] = useState({});
  const [mapConfig, setMapConfig] = useState({ googleMapsEnabled: false, googleMapsApiKey: null });
  const [pickerOpen, setPickerOpen] = useState(false);
  const [urlNotice, setUrlNotice] = useState('');
  const [resolvingUrl, setResolvingUrl] = useState(false);
  const [mismatchCoords, setMismatchCoords] = useState(null);
  const fetchTimerRef = useRef(null);
  const resolveTimerRef = useRef(null);
  const resolveSeqRef = useRef(0);
  const latestValueRef = useRef(value);
  latestValueRef.current = value;

  const typeMeta = getAddressTypeMeta(value.addressType || 'house');

  useEffect(() => {
    let cancelled = false;
    restRequest('/api/v1/crm/locations/map-config')
      .then((res) => {
        if (!cancelled && res) {
          setMapConfig({
            googleMapsEnabled: Boolean(res.googleMapsEnabled),
            googleMapsApiKey: res.googleMapsApiKey || null,
          });
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  const updateField = (key, val) => {
    const hasCoords = isValidCoordinatePair(Number(value.latitude), Number(value.longitude))
      && value.latitude !== null && value.longitude !== null && value.latitude !== '' && value.longitude !== '';
    const affectsPhysicalLoc = (key === 'houseUnitDetails' || key === 'locality') && hasCoords && String(val) !== String(value[key] || '');
    onChange({
      ...value,
      [key]: val,
      ...(affectsPhysicalLoc ? { needsPinReview: true } : {}),
    });
  };

  useEffect(() => {
    return () => {
      if (resolveTimerRef.current) clearTimeout(resolveTimerRef.current);
      resolveSeqRef.current += 1;
    };
  }, []);

  const applyParsedCoords = (rawUrl, lat, lng) => {
    const current = latestValueRef.current;
    const hasExisting = isValidCoordinatePair(Number(current.latitude), Number(current.longitude))
      && current.latitude !== null && current.longitude !== null && current.latitude !== '' && current.longitude !== '';
    if (
      hasExisting &&
      current.locationSource !== 'maps_url' &&
      (Math.abs(Number(current.latitude) - lat) > 0.002 ||
        Math.abs(Number(current.longitude) - lng) > 0.002)
    ) {
      setMismatchCoords({ latitude: lat, longitude: lng });
      onChange({ ...current, googleMapsUrl: rawUrl });
      return;
    }

    onChange({
      ...current,
      googleMapsUrl: rawUrl,
      latitude: lat,
      longitude: lng,
      locationSource: 'maps_url',
      locationVerifiedAt: new Date().toISOString(),
      needsPinReview: false,
    });
  };

  const resolveShortenedMapsUrl = (rawUrl) => {
    if (resolveTimerRef.current) clearTimeout(resolveTimerRef.current);
    const seq = ++resolveSeqRef.current;
    setResolvingUrl(true);
    setUrlNotice('');
    setMismatchCoords(null);

    resolveTimerRef.current = setTimeout(async () => {
      try {
        const res = await restRequest(`/api/v1/crm/locations/resolve-maps-url?url=${encodeURIComponent(rawUrl.trim())}`);
        if (seq !== resolveSeqRef.current) return;
        if (res?.resolved && isValidCoordinatePair(Number(res.latitude), Number(res.longitude))) {
          applyParsedCoords(rawUrl, Number(res.latitude), Number(res.longitude));
          setUrlNotice('');
        } else {
          setUrlNotice(
            res?.error
              ? `${res.error} Please click "Select Exact Location" to confirm the pin manually.`
              : 'Shortened Google Maps URLs could not be parsed automatically. Please click "Select Exact Location" to confirm the pin manually.'
          );
        }
      } catch {
        if (seq !== resolveSeqRef.current) return;
        setUrlNotice('Could not resolve this shortened Google Maps link automatically. Please click "Select Exact Location" to confirm the pin manually.');
      } finally {
        if (seq === resolveSeqRef.current) setResolvingUrl(false);
      }
    }, 250);
  };

  const handleMapsUrlChange = (rawUrl) => {
    if (resolveTimerRef.current) clearTimeout(resolveTimerRef.current);
    resolveSeqRef.current += 1;
    setResolvingUrl(false);

    const parsed = parseGoogleMapsUrlClient(rawUrl);
    setUrlNotice('');
    setMismatchCoords(null);

    if (parsed.isShortened) {
      onChange({ ...value, googleMapsUrl: rawUrl });
      resolveShortenedMapsUrl(rawUrl);
      return;
    }

    if (parsed.validUrl && parsed.latitude !== null && parsed.longitude !== null) {
      applyParsedCoords(rawUrl, parsed.latitude, parsed.longitude);
      return;
    }

    onChange({ ...value, googleMapsUrl: rawUrl });
  };

  const markTouched = (key) => {
    setTouched((prev) => (prev[key] ? prev : { ...prev, [key]: true }));
  };

  // Load locality suggestions based on user input (non-authoritative autocomplete)
  useEffect(() => {
    if (fetchTimerRef.current) clearTimeout(fetchTimerRef.current);
    const q = String(value.locality || '').trim();
    fetchTimerRef.current = setTimeout(() => {
      restRequest(`/api/v1/crm/locations/localities?q=${encodeURIComponent(q)}&limit=15`)
        .then((res) => {
          if (res && Array.isArray(res.localities)) {
            setLocalityOptions(res.localities.map((item) => item.locality).filter(Boolean));
          }
        })
        .catch(() => {});
    }, 180);
    return () => {
      if (fetchTimerRef.current) clearTimeout(fetchTimerRef.current);
    };
  }, [value.locality]);

  const hasOptionalContent = Boolean(
    value.buildingSociety ||
    value.streetRoad ||
    value.landmark ||
    value.gateEntryInstructions ||
    value.parkingDetails ||
    value.addressNotes ||
    value.onsiteContactName ||
    value.onsiteContactMobile
  );

  const shouldShowError = (key) => Boolean((showErrors || touched[key]) && errors[key]);

  return (
    <div className="space-y-3.5">
      {value.needsAddressReview && value.legacyAddressText && (
        <div className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">
          <div className="font-semibold flex items-center gap-1.5">
            <AppIcon name="info" size={15} />
            <span>Legacy Address Preserved for Review</span>
          </div>
          <p className="mt-1 text-amber-800 break-words">
            Original text: &ldquo;{value.legacyAddressText}&rdquo;
          </p>
          <p className="mt-0.5 text-[11px] text-amber-700">
            Enter the structured details below to upgrade this address to V1 format.
          </p>
        </div>
      )}

      {/* 1. Address Identity / Label */}
      <fieldset className="space-y-1.5" disabled={disabled}>
        <legend className="block text-xs font-medium text-slate-700">
          Address Identity <span className="text-rose-600" aria-hidden="true">*</span>
        </legend>
        <div className="flex flex-wrap gap-1.5" role="radiogroup" aria-label="Address Identity">
          {PRESET_IDENTITIES.map((preset) => {
            const active = value.identityPreset === preset;
            return (
              <label
                key={preset}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium border cursor-pointer transition select-none focus-within:ring-2 focus-within:ring-indigo-500 ${
                  active
                    ? 'bg-indigo-600 text-white border-indigo-600 shadow-xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <input
                  type="radio"
                  name={`identity-${uid}`}
                  value={preset}
                  checked={active}
                  onChange={() => {
                    markTouched('label');
                    onChange({
                      ...value,
                      identityPreset: preset,
                      customLabel: preset === 'Other' ? value.customLabel : '',
                    });
                  }}
                  className="sr-only"
                />
                <span>{preset}</span>
              </label>
            );
          })}
        </div>

        {value.identityPreset === 'Other' && (
          <div className="pt-1">
            <Input
              label="Custom Identity Label"
              required
              placeholder="e.g. Warehouse, Villa, Hostel"
              value={value.customLabel}
              error={shouldShowError('label') ? errors.label : ''}
              onBlur={() => markTouched('label')}
              onChange={(e) => updateField('customLabel', e.target.value)}
            />
          </div>
        )}
        {value.identityPreset !== 'Other' && shouldShowError('label') && (
          <p className="text-xs text-rose-600" role="alert">{errors.label}</p>
        )}
      </fieldset>

      {/* 2. Address Type */}
      <fieldset className="space-y-1.5" disabled={disabled}>
        <legend className="block text-xs font-medium text-slate-700">
          Address Type <span className="text-rose-600" aria-hidden="true">*</span>
        </legend>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5" role="radiogroup" aria-label="Address Type">
          {ADDRESS_TYPE_CONFIG.map((t) => {
            const active = value.addressType === t.value;
            return (
              <label
                key={t.value}
                className={`flex items-center justify-center text-center px-2.5 py-2 rounded-lg text-xs font-medium border cursor-pointer transition select-none focus-within:ring-2 focus-within:ring-indigo-500 ${
                  active
                    ? 'bg-slate-900 text-white border-slate-900 shadow-xs'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                <input
                  type="radio"
                  name={`addr-type-${uid}`}
                  value={t.value}
                  checked={active}
                  onChange={() => {
                    markTouched('addressType');
                    updateField('addressType', t.value);
                  }}
                  className="sr-only"
                />
                <span>{t.label}</span>
              </label>
            );
          })}
        </div>
        {shouldShowError('addressType') && (
          <p className="text-xs text-rose-600" role="alert">{errors.addressType}</p>
        )}
      </fieldset>

      {/* 3. House / Flat / Unit Details & 4. Locality / Area */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <div>
          <Input
            id={`unit-${uid}`}
            label={typeMeta.unitLabel}
            required
            placeholder={typeMeta.unitPlaceholder}
            hint={typeMeta.helperText}
            value={value.houseUnitDetails}
            error={shouldShowError('houseUnitDetails') ? errors.houseUnitDetails : ''}
            onBlur={() => markTouched('houseUnitDetails')}
            onChange={(e) => updateField('houseUnitDetails', e.target.value)}
            autoComplete="address-line1"
            disabled={disabled}
          />
        </div>

        <div>
          <label htmlFor={`locality-${uid}`} className="block text-xs font-medium text-slate-700 mb-1">
            Locality / Area <span className="text-rose-600" aria-hidden="true">*</span>
          </label>
          <input
            id={`locality-${uid}`}
            type="text"
            list={`locality-list-${uid}`}
            required
            placeholder="e.g. Lanka, Sigra, Bhelupur"
            value={value.locality}
            onBlur={() => markTouched('locality')}
            onChange={(e) => updateField('locality', e.target.value)}
            aria-invalid={shouldShowError('locality') ? 'true' : 'false'}
            aria-describedby={shouldShowError('locality') ? `locality-err-${uid}` : `locality-help-${uid}`}
            disabled={disabled}
            autoComplete="address-level3"
            className={`w-full rounded-xl border bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500 ${
              shouldShowError('locality') ? 'border-rose-400 bg-rose-50/40' : 'border-slate-200'
            }`}
          />
          <datalist id={`locality-list-${uid}`}>
            {localityOptions.map((loc) => (
              <option key={loc} value={loc} />
            ))}
          </datalist>
          {shouldShowError('locality') ? (
            <p id={`locality-err-${uid}`} className="text-xs text-rose-600 mt-1" role="alert">
              {errors.locality}
            </p>
          ) : (
            <p id={`locality-help-${uid}`} className="text-[11px] text-slate-500 mt-1">
              Type an existing area or enter a new locality name.
            </p>
          )}
        </div>
      </div>

      {/* 5. Map Pin & Google Maps URL (Optional, Bidirectional Sync) */}
      <div className="rounded-xl border border-slate-200 bg-white/90 p-3 space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-slate-700 flex items-center gap-1.5">
            <AppIcon name="pin_drop" size={16} className="text-indigo-600" />
            <span>Map Pin &amp; Google Maps Link (Optional)</span>
          </span>
        </div>

        <Input
          label="Google Maps Link"
          type="url"
          placeholder="Paste https://maps.google.com/... or pick exact location below"
          value={value.googleMapsUrl}
          error={shouldShowError('googleMapsUrl') ? errors.googleMapsUrl : ''}
          onBlur={() => markTouched('googleMapsUrl')}
          onChange={(e) => handleMapsUrlChange(e.target.value)}
          disabled={disabled}
        />

        {resolvingUrl && (
          <div role="status" className="rounded-lg bg-indigo-50 border border-indigo-200 px-3 py-2 text-xs text-indigo-800 flex items-center gap-2">
            <AppIcon name="progress_activity" size={15} className="animate-spin shrink-0" />
            <span>Resolving shortened Google Maps link&hellip;</span>
          </div>
        )}

        {urlNotice && !resolvingUrl && (
          <div role="status" className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">
            {urlNotice}
          </div>
        )}

        {mismatchCoords && (
          <div role="alert" className="rounded-lg bg-amber-50 border border-amber-300 px-3 py-2 text-xs text-amber-950 space-y-2">
            <p className="font-semibold">
              URL coordinates ({mismatchCoords.latitude.toFixed(5)}, {mismatchCoords.longitude.toFixed(5)}) differ from your pinned location ({Number(value.latitude).toFixed(5)}, {Number(value.longitude).toFixed(5)}).
            </p>
            <div className="flex flex-wrap gap-2">
              <Button
                type="button"
                size="sm"
                variant="primary"
                onClick={() => {
                  onChange({
                    ...value,
                    latitude: mismatchCoords.latitude,
                    longitude: mismatchCoords.longitude,
                    locationSource: 'maps_url',
                    locationVerifiedAt: new Date().toISOString(),
                    needsPinReview: false,
                  });
                  setMismatchCoords(null);
                }}
              >
                Use URL Coordinates
              </Button>
              <Button type="button" size="sm" variant="secondary" onClick={() => setMismatchCoords(null)}>
                Keep Selected Pin
              </Button>
            </div>
          </div>
        )}

        {value.needsPinReview && (
          <div role="status" className="rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900 flex flex-wrap items-center justify-between gap-2">
            <span>Address text changed after map pin was set. Verify if the physical pin needs updating.</span>
            <div className="flex items-center gap-1.5">
              <Button type="button" size="sm" variant="tonal" onClick={() => setPickerOpen(true)}>
                Update Pin
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => onChange({ ...value, needsPinReview: false })}>
                Keep Existing Pin
              </Button>
            </div>
          </div>
        )}

        <AddressMapPreview
          latitude={value.latitude}
          longitude={value.longitude}
          googleMapsUrl={value.googleMapsUrl}
          locationSource={value.locationSource}
          mapConfig={mapConfig}
          onOpenPicker={() => setPickerOpen(true)}
          disabled={disabled}
        />
      </div>

      <AddressMapPickerDialog
        open={pickerOpen}
        initialLatitude={value.latitude}
        initialLongitude={value.longitude}
        initialSearchQuery={[value.houseUnitDetails, value.buildingSociety, value.locality].filter(Boolean).join(', ')}
        mapConfig={mapConfig}
        onCancel={() => setPickerOpen(false)}
        onConfirm={({ latitude, longitude, googleMapsUrl, locationSource }) => {
          if (resolveTimerRef.current) clearTimeout(resolveTimerRef.current);
          resolveSeqRef.current += 1;
          setResolvingUrl(false);
          setPickerOpen(false);
          setUrlNotice('');
          setMismatchCoords(null);
          onChange({
            ...value,
            latitude,
            longitude,
            googleMapsUrl,
            locationSource,
            locationVerifiedAt: new Date().toISOString(),
            needsPinReview: false,
          });
        }}
      />

      {/* 6. Expandable Additional Address Details (Optional) */}
      <details
        className="rounded-xl border border-slate-200 bg-white/80 group"
        open={hasOptionalContent || Boolean(errors.onsiteContactMobile)}
      >
        <summary className="flex items-center justify-between px-3.5 py-2.5 text-xs font-semibold text-slate-700 cursor-pointer select-none list-none hover:bg-slate-50 rounded-xl">
          <span className="flex items-center gap-1.5">
            <AppIcon name="tune" size={16} className="text-slate-500" />
            <span>Additional Address Details (Optional)</span>
          </span>
          <AppIcon name="expand_more" size={18} className="text-slate-400 transition-transform group-open:rotate-180" />
        </summary>

        <div className="px-3.5 pb-3.5 pt-1 space-y-3 border-t border-slate-100">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Building / Society / Complex"
              placeholder="e.g. Emerald Residency, Cyber Tower"
              value={value.buildingSociety}
              onChange={(e) => updateField('buildingSociety', e.target.value)}
              disabled={disabled}
            />
            <Input
              label="Street / Road"
              placeholder="e.g. Ravindrapuri Main Road"
              value={value.streetRoad}
              onChange={(e) => updateField('streetRoad', e.target.value)}
              disabled={disabled}
            />
          </div>

          <Input
            label="Landmark"
            placeholder="e.g. Near BHU Main Gate"
            value={value.landmark}
            onChange={(e) => updateField('landmark', e.target.value)}
            disabled={disabled}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="Gate / Entry Instructions"
              placeholder="e.g. Enter via Gate 2, call guard"
              value={value.gateEntryInstructions}
              onChange={(e) => updateField('gateEntryInstructions', e.target.value)}
              disabled={disabled}
            />
            <Input
              label="Parking Instructions"
              placeholder="e.g. Basement B1, Pillar 14"
              value={value.parkingDetails}
              onChange={(e) => updateField('parkingDetails', e.target.value)}
              disabled={disabled}
            />
          </div>

          <Input
            label="Address Notes"
            placeholder="Any helpful access or service location notes"
            value={value.addressNotes}
            onChange={(e) => updateField('addressNotes', e.target.value)}
            disabled={disabled}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Input
              label="On-site Contact Name"
              placeholder="e.g. Caretaker / Security / Family member"
              value={value.onsiteContactName}
              onChange={(e) => updateField('onsiteContactName', e.target.value)}
              disabled={disabled}
            />
            <Input
              label="On-site Contact Mobile"
              type="tel"
              inputMode="tel"
              placeholder="10-digit mobile number"
              value={value.onsiteContactMobile}
              error={shouldShowError('onsiteContactMobile') ? errors.onsiteContactMobile : ''}
              onBlur={() => markTouched('onsiteContactMobile')}
              onChange={(e) => updateField('onsiteContactMobile', e.target.value)}
              disabled={disabled}
            />
          </div>
        </div>
      </details>
    </div>
  );
}

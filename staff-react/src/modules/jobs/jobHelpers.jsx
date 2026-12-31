import React from 'react';
import { cleanStaffLocationText, localizeLocationType } from '../../lib/staffPresentation';

export const NON_DCC_CAPABILITIES = new Set([
  'car_washing',
  'car_wash',
  'solar_cleaning',
  'solar',
  'detailing',
  'car_detailing',
  'interior_detailing',
  'exterior_detailing',
]);

export const HISTORY_FILTERS = [
  { id: 'all', labelKey: 'prof.filterAll' },
  { id: 'dcc', labelKey: 'prof.filterDcc' },
  { id: 'car_wash', labelKey: 'prof.filterCarWash' },
  { id: 'solar', labelKey: 'prof.filterSolar' },
  { id: 'detailing', labelKey: 'prof.filterDetailing' },
];

export function isCarWashJob(job) {
  const cat = String(job?.serviceCategoryId || job?.serviceCategory || job?.service_category || job?.category || '').trim().toLowerCase();
  return cat === 'car_wash' || cat === 'car_washing';
}

export function normalizeServiceJobBucket(job) {
  const cat = String(job?.serviceCategoryId || job?.serviceCategory || job?.service_category || job?.category || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (cat === 'car_wash' || cat === 'car_washing') return 'car_wash';
  if (cat === 'detailing' || cat === 'car_detailing' || cat === 'interior_detailing' || cat === 'exterior_detailing') return 'detailing';
  if (cat === 'solar' || cat === 'solar_cleaning' || cat === 'solar_panel_cleaning') return 'solar';
  return 'other';
}

export function getServiceBucketMeta(bucket, t) {
  if (bucket === 'car_wash') return { label: t('jobs.catCarWash'), tone: 'info' };
  if (bucket === 'detailing') return { label: t('jobs.catDetailing'), tone: 'cyan' };
  if (bucket === 'solar') return { label: t('jobs.catSolar'), tone: 'warning' };
  return { label: t('jobs.catOther'), tone: 'neutral' };
}

export function resolveStaffNavUrl(job) {
  if (!job) return null;
  const lat = job.latitude != null && job.latitude !== '' ? Number(job.latitude) : null;
  const lng = job.longitude != null && job.longitude !== '' ? Number(job.longitude) : null;
  if (
    lat !== null &&
    lng !== null &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  ) {
    return `https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(7)},${lng.toFixed(7)}`;
  }
  if (job.googleMapsUrl && /^https?:\/\//i.test(String(job.googleMapsUrl).trim())) {
    return String(job.googleMapsUrl).trim();
  }
  return null;
}

/** @param {string | undefined} rawPhone */
export function safeTelHref(rawPhone) {
  const clean = String(rawPhone || '').replace(/[^\d+]/g, '');
  return clean.length >= 7 ? `tel:${clean}` : '';
}

/**
 * @param {any} job
 * @param {any} t
 * @param {'en' | 'hi' | 'hinglish'} [lang]
 */
export function renderStaffAddressBlock(job, t, lang = 'hinglish') {
  const hasStructured = Boolean(job.houseUnitDetails || job.locality);
  const typeLabel = localizeLocationType(job.locationLabel || '', lang);
  const subTypeLabel = localizeLocationType(job.addressTypeLabel || '', lang);
  const cleanHeaderParts = [typeLabel, subTypeLabel && subTypeLabel !== typeLabel ? subTypeLabel : ''].filter(Boolean);
  const header = cleanHeaderParts.join(' · ');
  const cleanHouse = cleanStaffLocationText(job.houseUnitDetails, lang);
  const cleanAddress = cleanStaffLocationText(job.address, lang);
  const areaLine = [job.buildingSociety, job.streetRoad, job.locality].map((p) => cleanStaffLocationText(p, lang)).filter(Boolean).join(', ');
  if (!hasStructured && !cleanAddress && !job.parkingDetails && !job.gateEntryInstructions) {
    return null;
  }
  const locPrefix = header || (lang === 'hi' ? 'पता' : lang === 'en' ? 'Location' : 'Location');
  return (
    <div className="mt-1.5 space-y-1 text-xs">
      {hasStructured ? (
        <div className="text-slate-700 leading-snug break-words">
          <span className="material-symbols-outlined text-[14px] text-slate-500 align-middle mr-1" aria-hidden="true">location_on</span>
          {header && <span className="font-semibold text-slate-800">{header}: </span>}
          <span className="font-medium text-slate-900">{cleanHouse}</span>
          {areaLine && <span className="text-slate-600">{cleanHouse ? `, ${areaLine}` : areaLine}</span>}
          {job.landmark && (
            <span className="text-slate-500"> · {t('today.landmark')}: {cleanStaffLocationText(job.landmark, lang)}</span>
          )}
        </div>
      ) : (
        cleanAddress && (
          <div className="text-xs text-slate-700 leading-snug break-words">
            <span className="material-symbols-outlined text-[14px] text-slate-500 align-middle mr-1" aria-hidden="true">location_on</span>
            <span className="font-semibold text-slate-800">{locPrefix}: </span>
            {cleanAddress}
          </div>
        )
      )}
      {job.gateEntryInstructions && (
        <p className="text-xs text-amber-900 bg-amber-50/80 px-2.5 py-1 rounded-lg border border-amber-200/70 break-words">
          <strong>{t('today.entry')}:</strong> {job.gateEntryInstructions}
        </p>
      )}
      {job.parkingDetails && (
        <p className="text-xs text-slate-700 bg-sky-50/70 px-2.5 py-1 rounded-lg border border-sky-100 break-words">
          <strong>{t('today.parking')}:</strong> {job.parkingDetails}
        </p>
      )}
      {(job.onsiteContactName || job.onsiteContactMobile) && (
        <p className="text-[11px] text-slate-600 break-words">
          <strong>{t('today.onsite')}:</strong> {[job.onsiteContactName, job.onsiteContactMobile].filter(Boolean).join(' · ')}
        </p>
      )}
    </div>
  );
}

/** @param {any} job */
export function renderJobChecklist(job, t) {
  const raw = job?.checklistItems || job?.checklist;
  /** @type {any[]} */
  let items = [];
  if (Array.isArray(raw)) {
    items = raw;
  } else if (typeof raw === 'string' && raw.trim()) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) items = parsed;
    } catch {
      items = raw.split(/\r?\n|,/).map((s) => s.trim()).filter(Boolean);
    }
  }
  if (!items.length) return null;
  return (
    <div className="mt-2.5 p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-1">
      <div className="text-sm font-bold text-slate-800">
        {t('jobs.checklistTitle', { count: items.length })}
      </div>
      <ul className="space-y-2 text-sm text-slate-700">
        {items.map((item, idx) => {
          const label = typeof item === 'string' ? item : item?.label || item?.title || item?.name || `Step ${idx + 1}`;
          const done = typeof item === 'object' && item !== null ? Boolean(item.done || item.completed) : false;
          const required = typeof item === 'object' && item !== null ? Boolean(item.required) : false;
          return (
            <li key={idx} className="flex items-center gap-1.5">
              <span className={`material-symbols-outlined text-[15px] ${done ? 'text-emerald-600' : 'text-slate-400'}`} aria-hidden="true">
                {done ? 'check_circle' : 'radio_button_unchecked'}
              </span>
              <span className={done ? 'line-through text-slate-400' : 'break-words'}>{label}</span>
              {required && !done && <span className="text-[10px] font-semibold text-rose-600">*</span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

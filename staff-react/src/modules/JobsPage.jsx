import React, { useEffect, useMemo, useState } from 'react';
import { useSearch } from 'wouter';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { getTodayIst, restStaffRequest } from '../lib/apiClient';
import { formatStaffDateDisplay, formatStaffTimeDisplay, getCurrentIstMonthKey } from '../lib/dateTime';
import { DatePicker } from '../components/DateTimeControls';
import { vibrateSuccess } from '../lib/haptics';
import { getFastSoftGps, prewarmSoftGps } from '../lib/geolocation';
import { useStaffAuth } from '../lib/staffAuthContext';
import { useI18n } from '../lib/i18n';
import { useSync } from '../lib/syncEngine';
import { useStaffRoster } from '../hooks/useStaffRoster';
import { Button, Card, Dialog, Input, PhotoCaptureField, Select, StatusBadge, useToast } from '../components/ui';
import { WhatsAppShareDialog } from '../components/WhatsAppShareDialog';
import StaffSolarVisitsPanel from './StaffSolarVisitsPanel';
import {
  buildDccShareCaption,
  buildPhotoFileFromBase64,
  fetchPhotoFile,
  tryNativeFileShare,
} from '../lib/whatsappShare';

/** @typedef {import('../components/ui').PreparedPhoto} PreparedPhoto */

const NON_DCC_CAPABILITIES = new Set([
  'car_washing',
  'car_wash',
  'solar_cleaning',
  'solar',
  'detailing',
  'car_detailing',
  'interior_detailing',
  'exterior_detailing',
]);

function isCarWashJob(job) {
  const cat = String(job?.serviceCategoryId || job?.serviceCategory || job?.service_category || job?.category || '').trim().toLowerCase();
  return cat === 'car_wash' || cat === 'car_washing';
}

function normalizeServiceJobBucket(job) {
  const cat = String(job?.serviceCategoryId || job?.serviceCategory || job?.service_category || job?.category || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (cat === 'car_wash' || cat === 'car_washing') return 'car_wash';
  if (cat === 'detailing' || cat === 'car_detailing' || cat === 'interior_detailing' || cat === 'exterior_detailing') return 'detailing';
  if (cat === 'solar' || cat === 'solar_cleaning' || cat === 'solar_panel_cleaning') return 'solar';
  return 'other';
}

function getServiceBucketMeta(bucket, t) {
  if (bucket === 'car_wash') return { label: t('jobs.catCarWash'), tone: 'info' };
  if (bucket === 'detailing') return { label: t('jobs.catDetailing'), tone: 'cyan' };
  if (bucket === 'solar') return { label: t('jobs.catSolar'), tone: 'warning' };
  return { label: t('jobs.catOther'), tone: 'neutral' };
}

function resolveStaffNavUrl(job) {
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

function renderStaffAddressBlock(job, t) {
  const hasStructured = Boolean(job.houseUnitDetails || job.locality);
  const header = [job.locationLabel || 'Home', job.addressTypeLabel].filter(Boolean).join(' · ');
  const areaLine = [job.buildingSociety, job.streetRoad, job.locality].filter(Boolean).join(', ');
  if (!hasStructured && !job.address && !job.parkingDetails && !job.gateEntryInstructions) {
    return null;
  }
  return (
    <div className="mt-2 space-y-1 text-xs">
      {hasStructured ? (
        <div className="rounded-xl bg-slate-50 border border-slate-200/80 px-2.5 py-2 space-y-0.5">
          {header && (
            <div className="text-[11px] font-semibold text-slate-700">{header}</div>
          )}
          {job.houseUnitDetails && (
            <div className="font-medium text-slate-900">{job.houseUnitDetails}</div>
          )}
          {areaLine && (
            <div className="text-slate-600">{areaLine}</div>
          )}
          {job.landmark && (
            <div className="text-[11px] text-slate-500">{t('today.landmark')}: {job.landmark}</div>
          )}
        </div>
      ) : (
        job.address && (
          <div className="text-xs text-slate-600">
            {header && <span className="font-semibold text-slate-700">{header}: </span>}
            {job.address}
          </div>
        )
      )}
      {job.gateEntryInstructions && (
        <p className="text-xs text-amber-900 bg-amber-50/80 px-2.5 py-1.5 rounded-xl border border-amber-200/70">
          <strong>{t('today.entry')}:</strong> {job.gateEntryInstructions}
        </p>
      )}
      {job.parkingDetails && (
        <p className="text-xs text-slate-700 bg-sky-50/70 px-2.5 py-1.5 rounded-xl border border-sky-100">
          <strong>{t('today.parking')}:</strong> {job.parkingDetails}
        </p>
      )}
      {(job.onsiteContactName || job.onsiteContactMobile) && (
        <p className="text-[11px] text-slate-600">
          <strong>{t('today.onsite')}:</strong> {[job.onsiteContactName, job.onsiteContactMobile].filter(Boolean).join(' · ')}
        </p>
      )}
    </div>
  );
}

const HISTORY_FILTERS = [
  { id: 'all', labelKey: 'prof.filterAll' },
  { id: 'dcc', labelKey: 'prof.filterDcc' },
  { id: 'car_wash', labelKey: 'prof.filterCarWash' },
  { id: 'solar', labelKey: 'prof.filterSolar' },
  { id: 'detailing', labelKey: 'prof.filterDetailing' },
];

export default function JobsPage() {
  const { staff, isAuthenticated } = useStaffAuth();
  const { lang, t } = useI18n();
  const { roster, isLoading, error, refetch, dataUpdatedAt } = useStaffRoster();
  const { executeOrQueue, queue, retryItem, dismissFailedItem, syncing, isOnline } = useSync();
  const queryClient = useQueryClient();
  const toast = useToast();
  const searchString = useSearch();

  const urlParams = useMemo(() => {
    try {
      return new URLSearchParams(searchString || '');
    } catch {
      return new URLSearchParams();
    }
  }, [searchString]);
  const highlightJobId = urlParams.get('jobId') || '';

  const dccJobsRaw = roster?.dailyCarCleaning || [];
  const otherJobs = roster?.otherJobs || [];
  const effectiveCaps = Array.isArray(roster?.serviceCapabilities) && roster.serviceCapabilities.length > 0
    ? roster.serviceCapabilities
    : (staff?.serviceCapabilities || []);
  const canDcc = Boolean(roster?.isDccEligible ?? staff?.isDccEligible) || dccJobsRaw.length > 0;
  const canSolar = effectiveCaps.some((c) =>
    ['solar', 'solar_cleaning', 'solar_panel_cleaning'].includes(String(c).toLowerCase())
  );
  const hasOtherRoles =
    effectiveCaps.some((c) => NON_DCC_CAPABILITIES.has(String(c).toLowerCase())) ||
    otherJobs.length > 0;

  const eligibleTabs = useMemo(() => {
    const tabs = [];
    if (canDcc) tabs.push('dcc');
    if (hasOtherRoles) tabs.push('special');
    if (canSolar) tabs.push('solar');
    tabs.push('history');
    return tabs;
  }, [canDcc, hasOtherRoles, canSolar]);

  const [segment, setSegment] = useState(() => {
    const tab = urlParams.get('tab');
    if (tab && ['dcc', 'special', 'solar', 'history'].includes(tab)) return tab;
    return canDcc ? 'dcc' : hasOtherRoles ? 'special' : canSolar ? 'solar' : 'history';
  });

  useEffect(() => {
    const tab = urlParams.get('tab');
    if (tab && ['dcc', 'special', 'solar', 'history'].includes(tab)) setSegment(tab);
  }, [urlParams]);

  useEffect(() => {
    if (!isLoading && roster && !eligibleTabs.includes(segment)) {
      setSegment(eligibleTabs[0] || 'history');
    }
  }, [eligibleTabs, segment, isLoading, roster]);

  useEffect(() => {
    if (!highlightJobId) return;
    const el = document.getElementById(`job-card-${highlightJobId}`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [highlightJobId, segment, roster]);

  // Completed Work History state (moved from ProfilePage per Section 5)
  const [historyCategory, setHistoryCategory] = useState('all');
  const [historyFrom, setHistoryFrom] = useState(() => `${getCurrentIstMonthKey()}-01`);
  const [historyTo, setHistoryTo] = useState(() => getTodayIst());
  const [historyOffset, setHistoryOffset] = useState(0);
  const [historyItems, setHistoryItems] = useState([]);
  const HISTORY_PAGE_SIZE = 20;

  useEffect(() => {
    setHistoryOffset(0);
    setHistoryItems([]);
  }, [historyCategory, historyFrom, historyTo]);

  const historyQuery = useQuery({
    queryKey: ['staff-history', staff?.staffId, historyCategory, historyFrom, historyTo, historyOffset],
    queryFn: () => {
      const qs = new URLSearchParams({
        limit: String(HISTORY_PAGE_SIZE),
        offset: String(historyOffset),
      });
      if (historyFrom) qs.set('dateFrom', historyFrom);
      if (historyTo) qs.set('dateTo', historyTo);
      if (historyCategory !== 'all') qs.set('serviceCategory', historyCategory);
      return restStaffRequest(`/api/v1/workforce/me/history?${qs.toString()}`);
    },
    enabled: Boolean(isAuthenticated && staff?.staffId && segment === 'history'),
    staleTime: 60_000,
    retry: false,
  });

  useEffect(() => {
    const pageRows = historyQuery.data?.history;
    if (!Array.isArray(pageRows)) return;
    if (historyOffset === 0) {
      setHistoryItems(pageRows);
    } else {
      setHistoryItems((prev) => {
        const seen = new Set(prev.map((x) => `${x.source}:${x.id}`));
        const next = [...prev];
        for (const r of pageRows) {
          const k = `${r.source}:${r.id}`;
          if (!seen.has(k)) next.push(r);
        }
        return next;
      });
    }
  }, [historyQuery.data, historyOffset]);

  const hasMoreHistory = Boolean(historyQuery.data?.hasMore);

  const solarVisitsForGuardQuery = useQuery({
    queryKey: ['staffSolarVisits', staff?.staffId],
    enabled: Boolean(isAuthenticated && staff?.staffId && canSolar),
    queryFn: async () => {
      const res = await restStaffRequest('/api/v1/workforce/me/solar-visits');
      return { visits: Array.isArray(res?.visits) ? res.visits : [], source: 'server' };
    },
    staleTime: 30_000,
    retry: false,
  });

  const activeOpenJob = useMemo(() => {
    const queuedClosingJobs = new Set();
    const queuedClosingSolar = new Set();
    for (const q of queue) {
      if (q.syncStatus === 'sync_failed') continue;
      if ((q.kind === 'special_complete' || q.kind === 'special_fail') && q.payload?.jobId) {
        queuedClosingJobs.add(String(q.payload.jobId));
      }
      if ((q.kind === 'solar_visit_complete' || q.kind === 'solar_visit_outcome') && q.payload?.visitId) {
        queuedClosingSolar.add(String(q.payload.visitId));
      }
    }

    const openSpecial = otherJobs.find((j) => {
      const id = String(j.jobId || j.id || '');
      return String(j.status || '').toLowerCase() === 'in_progress' && !queuedClosingJobs.has(id);
    });
    if (openSpecial) {
      return {
        id: String(openSpecial.jobId || openSpecial.id || ''),
        customerName: openSpecial.customerName || 'Customer',
        source: 'special_job',
      };
    }

    const solarList = solarVisitsForGuardQuery.data?.visits || [];
    const openSolar = solarList.find((v) => {
      const id = String(v.id || '');
      return String(v.work_status || '').toLowerCase() === 'in_progress' && !queuedClosingSolar.has(id);
    });
    if (openSolar) {
      return {
        id: String(openSolar.id || ''),
        customerName: openSolar.customer_name || 'Customer',
        source: 'solar_visit',
      };
    }

    return null;
  }, [otherJobs, solarVisitsForGuardQuery.data, queue]);

  const [search, setSearch] = useState('');
  const [serviceCatFilter, setServiceCatFilter] = useState('all');
  /** @type {[string | null, Function]} */
  const [busyJobId, setBusyJobId] = useState(null);

  // Reference / Proof Photo Preview Dialog
  /** @type {[{ title: string, url: string } | null, Function]} */
  const [previewPhoto, setPreviewPhoto] = useState(null);

  // WhatsApp Proof Share Modal & Local Optimistic Proof Map
  /** @type {[import('../components/WhatsAppShareDialog').WhatsAppSharePayload | null, Function]} */
  const [waShareData, setWaShareData] = useState(null);
  /** @type {[Map<string, { photoUrl: string, completedAt: string, isNotPresent: boolean, createdAt: number }>, Function]} */
  const [localProofByVehicle, setLocalProofByVehicle] = useState(() => new Map());

  // DCC proof modal state
  /** @type {[any, Function]} */
  const [dccTarget, setDccTarget] = useState(null);
  /** @type {[PreparedPhoto | null, Function]} */
  const [dccPhoto, setDccPhoto] = useState(null);
  const [dccPhotoProcessing, setDccPhotoProcessing] = useState(false);
  const [carNotPresent, setCarNotPresent] = useState(false);
  const [dccReason, setDccReason] = useState('car_not_present');
  const [dccNotes, setDccNotes] = useState('');
  const [dccFormError, setDccFormError] = useState('');

  // Special job start modal state (car wash: 1 required + optional 2nd before photo)
  /** @type {[any, Function]} */
  const [specialStartTarget, setSpecialStartTarget] = useState(null);
  /** @type {[PreparedPhoto | null, Function]} */
  const [specialBeforePhoto, setSpecialBeforePhoto] = useState(null);
  /** @type {[PreparedPhoto | null, Function]} */
  const [specialBeforePhoto2, setSpecialBeforePhoto2] = useState(null);
  const [showSecondBeforePhoto, setShowSecondBeforePhoto] = useState(false);
  const [specialBeforeProcessing, setSpecialBeforeProcessing] = useState(false);
  const [specialBefore2Processing, setSpecialBefore2Processing] = useState(false);
  const [specialStartError, setSpecialStartError] = useState('');

  // Special job complete modal state (1 required + optional 2nd after-service photo)
  /** @type {[any, Function]} */
  const [specialCompleteTarget, setSpecialCompleteTarget] = useState(null);
  /** @type {[PreparedPhoto | null, Function]} */
  const [specialPhoto, setSpecialPhoto] = useState(null);
  /** @type {[PreparedPhoto | null, Function]} */
  const [specialPhoto2, setSpecialPhoto2] = useState(null);
  const [showSecondSpecialPhoto, setShowSecondSpecialPhoto] = useState(false);
  const [specialPhotoProcessing, setSpecialPhotoProcessing] = useState(false);
  const [specialPhoto2Processing, setSpecialPhoto2Processing] = useState(false);
  const [specialNotes, setSpecialNotes] = useState('');
  /** @type {[string[], Function]} */
  const [selectedAddonIds, setSelectedAddonIds] = useState([]);
  const [specialFormError, setSpecialFormError] = useState('');

  // Exception / Customer Unavailable / Reschedule request modal state
  /** @type {[any, Function]} */
  const [exceptionTarget, setExceptionTarget] = useState(null);
  const [excReason, setExcReason] = useState('customer_unavailable');
  const [excRemarks, setExcRemarks] = useState('');
  const [exceptionError, setExceptionError] = useState('');

  const dccJobs = (roster?.dailyCarCleaning || []).filter(
    (j) => String(j.status || '').toLowerCase() !== 'cancelled'
  );

  // Reconcile optimistic local proof state whenever a fresh server roster arrives
  // (e.g. supervisor re-opens a stop or day rolls over to pending)
  useEffect(() => {
    if (!dataUpdatedAt || roster?.source !== 'server' || localProofByVehicle.size === 0) return;
    setLocalProofByVehicle((prev) => {
      let changed = false;
      const next = new Map(prev);
      for (let i = 0; i < dccJobs.length; i += 1) {
        const job = dccJobs[i];
        const vehKey = String(job.vehicleId || job.id || i);
        const lp = next.get(vehKey);
        if (!lp || dataUpdatedAt < lp.createdAt) continue;
        const st = String(job.status || '').toLowerCase();
        const serverDone =
          st === 'completed' ||
          st === 'verified' ||
          st === 'car_not_available' ||
          Boolean(job.completedToday) ||
          Boolean(job.carNotAvailable);
        if (!serverDone) {
          next.delete(vehKey);
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [dataUpdatedAt, roster?.source, dccJobs, localProofByVehicle.size]);
  // Eligible role check handled above via eligibleTabs

  const queueByVehicle = useMemo(() => {
    const m = new Map();
    for (const q of queue) {
      if (q.payload?.vehicleId) m.set(String(q.payload.vehicleId), q);
    }
    return m;
  }, [queue]);

  const queueByJob = useMemo(() => {
    const m = new Map();
    for (const q of queue) {
      if (q.payload?.jobId) m.set(String(q.payload.jobId), q);
    }
    return m;
  }, [queue]);

  const filteredDcc = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return dccJobs;
    return dccJobs.filter((j) =>
      `${j.customerName || ''} ${j.vehicle || ''} ${j.address || ''} ${j.parkingDetails || ''}`.toLowerCase().includes(q)
    );
  }, [dccJobs, search]);

  const serviceCategoryCounts = useMemo(() => {
    const counts = { all: otherJobs.length, car_wash: 0, detailing: 0, solar: 0, other: 0 };
    for (const j of otherJobs) {
      counts[normalizeServiceJobBucket(j)] += 1;
    }
    return counts;
  }, [otherJobs]);

  const activeServiceCategories = useMemo(
    () => ['car_wash', 'detailing', 'solar', 'other'].filter((k) => serviceCategoryCounts[k] > 0),
    [serviceCategoryCounts]
  );

  const filteredOther = useMemo(() => {
    const q = search.trim().toLowerCase();
    return otherJobs.filter((j) => {
      if (serviceCatFilter !== 'all' && normalizeServiceJobBucket(j) !== serviceCatFilter) return false;
      if (!q) return true;
      return `${j.customerName || ''} ${j.serviceType || ''} ${j.categoryName || ''} ${j.vehicle || ''} ${j.address || ''}`.toLowerCase().includes(q);
    });
  }, [otherJobs, search, serviceCatFilter]);

  /** @param {any} job */
  function openDccModal(job) {
    prewarmSoftGps();
    setDccTarget(job);
    setDccPhoto(null);
    setDccPhotoProcessing(false);
    setCarNotPresent(false);
    setDccReason('car_not_present');
    setDccNotes('');
    setDccFormError('');
  }

  function closeDccModal() {
    if (busyJobId) return;
    setDccTarget(null);
    setDccFormError('');
  }

  /** @param {any} job */
  function openSpecialStartModal(job) {
    const jId = String(job?.jobId || job?.id || '');
    if (activeOpenJob && activeOpenJob.id !== jId) {
      toast.warning(t('jobs.closePreviousFirst', { customer: activeOpenJob.customerName }));
      return;
    }
    prewarmSoftGps();
    setSpecialStartTarget(job);
    setSpecialBeforePhoto(null);
    setSpecialBeforePhoto2(null);
    setShowSecondBeforePhoto(false);
    setSpecialBeforeProcessing(false);
    setSpecialBefore2Processing(false);
    setSpecialStartError('');
  }

  function closeSpecialStartModal() {
    if (busyJobId) return;
    setSpecialStartTarget(null);
    setSpecialStartError('');
  }

  /** @param {any} job */
  function openSpecialCompleteModal(job) {
    prewarmSoftGps();
    setSpecialCompleteTarget(job);
    setSpecialPhoto(null);
    setSpecialPhoto2(null);
    setShowSecondSpecialPhoto(false);
    setSpecialPhotoProcessing(false);
    setSpecialPhoto2Processing(false);
    setSpecialNotes('');
    const jobAddons = Array.isArray(job?.addons) ? job.addons : [];
    setSelectedAddonIds(
      jobAddons
        .filter((a) => a.status === 'completed' || a.isRequired)
        .map((a) => String(a.addonId || a.addon_id))
        .filter(Boolean)
    );
    setSpecialFormError('');
  }

  function closeSpecialCompleteModal() {
    if (busyJobId) return;
    setSpecialCompleteTarget(null);
    setSpecialFormError('');
  }

  /**
   * Auto-triggers or manually launches WhatsApp image proof sharing with status caption.
   * @param {{
   *   job: any,
   *   photoUrl: string,
   *   preloaded?: { blob: Blob, file: File } | null,
   *   isNotPresent: boolean,
   *   completedAt?: string | null
   * }} opts
   */
  async function launchDccWhatsAppShare({ job, photoUrl, preloaded = null, isNotPresent, completedAt = null }) {
    if (!job || !photoUrl) {
      toast.warning('Cleaning proof photo is not available to share.');
      return;
    }
    const caption = buildDccShareCaption({
      isNotPresent,
      completedAt,
      vehicle: job.vehicle,
      customerName: job.customerName,
    });

    let activeBlob = preloaded?.blob || null;
    let activeFile = preloaded?.file || null;

    if (!activeFile) {
      try {
        const fetched = await fetchPhotoFile(photoUrl, job.vehicle);
        activeBlob = fetched.blob;
        activeFile = fetched.file;
      } catch {
        // Fallback dialog still opens with photoUrl & status caption
      }
    }

    if (activeFile) {
      const shareRes = await tryNativeFileShare({ file: activeFile, caption, requireMobile: true });
      if (shareRes.status === 'shared') {
        toast.success('Cleaning proof shared to WhatsApp!');
        return;
      }
      if (shareRes.status === 'cancelled') {
        return;
      }
    }

    setWaShareData({
      photoUrl,
      caption,
      isNotPresent,
      customerName: job.customerName || 'Customer',
      vehicle: job.vehicle || 'Vehicle',
      blob: activeBlob,
      file: activeFile,
    });
  }

  /** @param {React.FormEvent} e */
  async function submitDccCompletion(e) {
    e.preventDefault();
    if (!dccTarget || busyJobId) return;
    setDccFormError('');

    const vehKey = String(dccTarget.vehicleId || dccTarget.id || '');
    const existingQueued = queueByVehicle.get(vehKey);
    if (existingQueued && existingQueued.syncStatus !== 'sync_failed') {
      setDccFormError(t('jobs.alreadyQueuedErr'));
      return;
    }
    if (dccPhotoProcessing) {
      setDccFormError(t('jobs.photoOptimizingErr'));
      return;
    }
    if (!dccPhoto?.base64) {
      setDccFormError(t('jobs.photoRequiredErr'));
      return;
    }

    setBusyJobId(vehKey);
    try {
      const liveGps = dccPhoto.gps?.ok ? dccPhoto.gps : null;
      const fallbackGps = liveGps ? null : await getFastSoftGps(3000);
      const lat = liveGps?.latitude ?? fallbackGps?.latitude ?? null;
      const lng = liveGps?.longitude ?? fallbackGps?.longitude ?? null;
      const acc = liveGps?.accuracyMeters ?? fallbackGps?.accuracyMeters ?? null;
      const gpsCapturedAt = liveGps?.capturedAt ?? null;
      const gpsStatus = liveGps ? 'captured' : (fallbackGps?.punchLocationStatus || 'gps_unavailable');
      const completedAtDevice = new Date().toISOString();
      const targetSnapshot = dccTarget;
      const wasCarNotPresent = carNotPresent;
      const preloadedShare = buildPhotoFileFromBase64(dccPhoto.base64, dccPhoto.mimeType || 'image/jpeg', targetSnapshot.vehicle);
      const previewFallbackUrl = dccPhoto.previewUrl;
      const notes = [wasCarNotPresent ? dccReason : '', dccNotes.trim()].filter(Boolean).join(': ');
      const payload = {
        vehicleId: targetSnapshot.vehicleId,
        customerId: targetSnapshot.customerId,
        staffId: staff.staffId,
        photoBase64: dccPhoto.base64,
        mimeType: dccPhoto.mimeType || 'image/jpeg',
        perceptualHash: dccPhoto.perceptualHash || null,
        clientCapturedAt: dccPhoto.clientCapturedAt || completedAtDevice,
        imageWidth: dccPhoto.imageWidth || null,
        imageHeight: dccPhoto.imageHeight || null,
        captureSessionToken: dccPhoto.captureSessionToken || null,
        captureSessionId: dccPhoto.captureSessionId || null,
        evidenceSource: dccPhoto.evidenceSource || 'live_camera_pwa',
        requirePhoto: true,
        completedAtDevice,
        carNotPresent: wasCarNotPresent,
        tag: wasCarNotPresent ? 'car_not_present' : null,
        status: wasCarNotPresent ? 'car_not_present' : 'completed',
        notes,
        latitude: lat,
        longitude: lng,
        accuracyMeters: acc,
        punchLatitude: lat,
        punchLongitude: lng,
        punchAccuracyMeters: acc,
        gpsCapturedAt,
        punchLocationStatus: gpsStatus,
      };

      const outcome = await executeOrQueue({
        kind: 'daily_clean',
        label: `${targetSnapshot.customerName} (${targetSnapshot.vehicle || 'DCC'})`,
        payload,
        onlineExecutor: (clientMutationId) =>
          restStaffRequest('/api/v1/workforce/me/dcc-completions', {
            method: 'POST',
            body: { ...payload, clientMutationId },
          }),
      });

      if (existingQueued && existingQueued.syncStatus === 'sync_failed') {
        await dismissFailedItem(existingQueued.clientMutationId);
      }

      setDccTarget(null);
      setDccPhoto(null);
      setCarNotPresent(false);
      setDccNotes('');
      setDccFormError('');
      if (outcome.syncState === 'server_confirmed') {
        const confirmedPhotoUrl = outcome.res?.photoUrl || previewFallbackUrl;
        setLocalProofByVehicle((prev) => {
          const next = new Map(prev);
          next.set(vehKey, {
            photoUrl: confirmedPhotoUrl,
            completedAt: completedAtDevice,
            isNotPresent: wasCarNotPresent,
            createdAt: Date.now(),
          });
          return next;
        });
        toast.success(wasCarNotPresent ? t('jobs.dccExceptionToast') : t('jobs.dccConfirmedToast'));
        vibrateSuccess();
        queryClient.invalidateQueries({ queryKey: ['staff-data'] });
        await launchDccWhatsAppShare({
          job: targetSnapshot,
          photoUrl: confirmedPhotoUrl,
          preloaded: preloadedShare,
          isNotPresent: wasCarNotPresent,
          completedAt: completedAtDevice,
        });
      } else {
        toast.info(t('jobs.dccOfflineToast'));
      }
    } catch (/** @type {any} */ err) {
      // Never close the dialog or advance the job when photo upload / save fails
      setDccFormError(err?.message || 'Photo upload failed. Job was not completed — please retry.');
    } finally {
      setBusyJobId(null);
    }
  }

  /**
   * @param {any} job
   * @param {string} actionName
   * @param {string} successMsg
   */
  async function transitionSpecialJob(job, actionName, successMsg) {
    const jId = String(job.jobId || job.id);
    if (busyJobId) return;
    setBusyJobId(jId);
    try {
      const opMap = {
        enrollSpecialJob: 'enroll',
        startSpecialJob: 'start',
        completeSpecialJob: 'complete',
        failServiceJob: 'fail',
        cancelSpecialJob: 'cancel',
      };
      const op = opMap[actionName] || actionName;
      await restStaffRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(jId)}/${op}`, {
        method: 'POST',
        body: { jobId: jId, staffId: staff.staffId },
      });
      toast.success(successMsg);
      vibrateSuccess();
      queryClient.invalidateQueries({ queryKey: ['staff-data'] });
    } catch (/** @type {any} */ err) {
      toast.error(err?.message || 'Action failed.');
    } finally {
      setBusyJobId(null);
    }
  }

  /** @param {React.FormEvent} e */
  async function submitSpecialStart(e) {
    e.preventDefault();
    if (!specialStartTarget || busyJobId) return;
    setSpecialStartError('');
    if (specialBeforeProcessing || specialBefore2Processing) {
      setSpecialStartError(t('jobs.photoOptimizingErr'));
      return;
    }
    const requiresBefore = isCarWashJob(specialStartTarget);
    if (requiresBefore && !specialBeforePhoto?.base64) {
      setSpecialStartError(t('jobs.beforePhotoRequiredErr'));
      return;
    }

    const jId = String(specialStartTarget.jobId || specialStartTarget.id);
    setBusyJobId(jId);
    try {
      const primaryPhoto = specialBeforePhoto || specialBeforePhoto2;
      const liveGps = primaryPhoto?.gps?.ok ? primaryPhoto.gps : null;
      const fallbackGps = liveGps ? null : await getFastSoftGps(250);
      const lat = liveGps?.latitude ?? fallbackGps?.latitude ?? null;
      const lng = liveGps?.longitude ?? fallbackGps?.longitude ?? null;
      const acc = liveGps?.accuracyMeters ?? fallbackGps?.accuracyMeters ?? null;
      const gpsCapturedAt = liveGps?.capturedAt ?? null;
      /** @type {Record<string, any>} */
      const payload = {
        jobId: jId,
        staffId: staff.staffId,
        startedAtDevice: new Date().toISOString(),
        captureSessionToken: specialBeforePhoto?.captureSessionToken || specialBeforePhoto2?.captureSessionToken || null,
        perceptualHash: primaryPhoto?.perceptualHash || null,
        clientCapturedAt: primaryPhoto?.clientCapturedAt || null,
        latitude: lat,
        longitude: lng,
        accuracyMeters: acc,
        punchLatitude: lat,
        punchLongitude: lng,
        punchAccuracyMeters: acc,
        gpsCapturedAt,
        punchLocationStatus: liveGps ? 'captured' : (fallbackGps?.punchLocationStatus || 'gps_unavailable'),
      };
      const beforePhotosList = [];
      if (specialBeforePhoto?.base64) {
        beforePhotosList.push({ base64: specialBeforePhoto.base64, mimeType: specialBeforePhoto.mimeType || 'image/jpeg' });
      }
      if (specialBeforePhoto2?.base64) {
        beforePhotosList.push({ base64: specialBeforePhoto2.base64, mimeType: specialBeforePhoto2.mimeType || 'image/jpeg' });
      }
      if (beforePhotosList.length > 0) {
        payload.photos = beforePhotosList;
      }
      const outcome = await executeOrQueue({
        kind: 'special_start',
        label: `Start: ${specialStartTarget.customerName || jId}`,
        payload,
        onlineExecutor: (clientMutationId) =>
          restStaffRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(jId)}/start`, {
            method: 'POST',
            body: { ...payload, clientMutationId },
          }),
      });
      setSpecialStartTarget(null);
      setSpecialBeforePhoto(null);
      setSpecialBeforePhoto2(null);
      setShowSecondBeforePhoto(false);
      if (outcome.syncState === 'server_confirmed') {
        vibrateSuccess();
        toast.success(t('jobs.jobStartedToast'));
        queryClient.invalidateQueries({ queryKey: ['staff-data'] });
      } else {
        toast.info(t('jobs.jobStartedOfflineToast'));
      }
    } catch (/** @type {any} */ err) {
      setSpecialStartError(err?.message || 'Could not start job. Please try again.');
    } finally {
      setBusyJobId(null);
    }
  }

  /** @param {React.FormEvent} e */
  async function submitSpecialCompletion(e) {
    e.preventDefault();
    if (!specialCompleteTarget || busyJobId) return;
    setSpecialFormError('');

    const jId = String(specialCompleteTarget.jobId || specialCompleteTarget.id);
    const existingQueued = queueByJob.get(jId);
    if (existingQueued && existingQueued.syncStatus !== 'sync_failed') {
      setSpecialFormError('This job completion is already queued for sync.');
      return;
    }
    if (specialPhotoProcessing || specialPhoto2Processing) {
      setSpecialFormError(t('jobs.photoOptimizingErr'));
      return;
    }
    if (!specialPhoto?.base64) {
      setSpecialFormError(t('jobs.afterPhotoRequiredErr'));
      return;
    }

    setBusyJobId(jId);
    try {
      const liveGps = specialPhoto?.gps?.ok ? specialPhoto.gps : null;
      const fallbackGps = liveGps ? null : await getFastSoftGps(250);
      const lat = liveGps?.latitude ?? fallbackGps?.latitude ?? null;
      const lng = liveGps?.longitude ?? fallbackGps?.longitude ?? null;
      const acc = liveGps?.accuracyMeters ?? fallbackGps?.accuracyMeters ?? null;
      const gpsCapturedAt = liveGps?.capturedAt ?? null;
      const gpsStatus = liveGps ? 'captured' : (fallbackGps?.punchLocationStatus || 'gps_unavailable');
      const completedAtDevice = new Date().toISOString();
      const notes = specialNotes.trim();
      const photosList = [
        { base64: specialPhoto.base64, mimeType: specialPhoto.mimeType || 'image/jpeg', perceptualHash: specialPhoto.perceptualHash || null },
      ];
      if (specialPhoto2?.base64) {
        photosList.push({ base64: specialPhoto2.base64, mimeType: specialPhoto2.mimeType || 'image/jpeg', perceptualHash: specialPhoto2.perceptualHash || null });
      }
      const offlinePayload = {
        jobId: jId,
        staffId: staff.staffId,
        outcome: 'completed',
        photoBase64: photosList[0].base64,
        mimeType: photosList[0].mimeType,
        perceptualHash: specialPhoto.perceptualHash || null,
        clientCapturedAt: specialPhoto.clientCapturedAt || completedAtDevice,
        captureSessionToken: specialPhoto.captureSessionToken || null,
        photos: photosList,
        requirePhoto: true,
        notes,
        performedAddonIds: selectedAddonIds,
        completedAtDevice,
        latitude: lat,
        longitude: lng,
        accuracyMeters: acc,
        punchLatitude: lat,
        punchLongitude: lng,
        punchAccuracyMeters: acc,
        gpsCapturedAt,
        punchLocationStatus: gpsStatus,
      };

      const outcome = await executeOrQueue({
        kind: 'special_complete',
        label: `${specialCompleteTarget.customerName} (${specialCompleteTarget.serviceType || 'Job'})`,
        payload: offlinePayload,
        onlineExecutor: async (clientMutationId) => {
          return restStaffRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(jId)}/complete`, {
            method: 'POST',
            body: {
              ...offlinePayload,
              clientMutationId,
            },
          });
        },
      });

      if (existingQueued && existingQueued.syncStatus === 'sync_failed') {
        await dismissFailedItem(existingQueued.clientMutationId);
      }

      setSpecialCompleteTarget(null);
      setSpecialPhoto(null);
      setSpecialPhoto2(null);
      setShowSecondSpecialPhoto(false);
      setSpecialNotes('');
      setSpecialFormError('');
      if (outcome.syncState === 'server_confirmed') {
        vibrateSuccess();
        toast.success(t('jobs.specialConfirmedToast'));
        queryClient.invalidateQueries({ queryKey: ['staff-data'] });
      } else {
        toast.info(t('jobs.specialOfflineToast'));
      }
    } catch (/** @type {any} */ err) {
      // Fail closed: keep modal open & job in_progress so staff can fix/retry photo
      setSpecialFormError(err?.message || 'Photo upload failed. Job was not completed — please retry.');
    } finally {
      setBusyJobId(null);
    }
  }

  /** @param {React.FormEvent} e */
  async function submitException(e) {
    e.preventDefault();
    if (!exceptionTarget || busyJobId) return;
    setExceptionError('');
    const jId = String(exceptionTarget.jobId || exceptionTarget.id);
    const existingQueued = queueByJob.get(jId);
    if (existingQueued && existingQueued.syncStatus !== 'sync_failed') {
      setExceptionError('An exception for this job is already queued for sync.');
      return;
    }
    setBusyJobId(jId);
    try {
      const gps = await getFastSoftGps(250);
      const payload = {
        jobId: jId,
        staffId: staff.staffId,
        reason: excReason,
        failureReason: excReason,
        remarks: excRemarks.trim(),
        failureRemarks: excRemarks.trim(),
        latitude: gps.latitude,
        longitude: gps.longitude,
        accuracyMeters: gps.accuracyMeters,
        punchLatitude: gps.punchLatitude,
        punchLongitude: gps.punchLongitude,
        punchAccuracyMeters: gps.punchAccuracyMeters,
        punchLocationStatus: gps.punchLocationStatus,
      };

      const outcome = await executeOrQueue({
        kind: 'special_fail',
        label: `Exception: ${exceptionTarget.customerName}`,
        payload,
        onlineExecutor: () =>
          restStaffRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(jId)}/fail`, {
            method: 'POST',
            body: payload,
          }),
      });

      setExceptionTarget(null);
      setExcRemarks('');
      setExceptionError('');
      if (outcome.syncState === 'server_confirmed') {
        vibrateSuccess();
        toast.info(t('jobs.exceptionSentToast'));
        queryClient.invalidateQueries({ queryKey: ['staff-data'] });
      } else {
        toast.info(t('jobs.exceptionOfflineToast'));
      }
    } catch (/** @type {any} */ err) {
      setExceptionError(err?.message || 'Could not report exception.');
    } finally {
      setBusyJobId(null);
    }
  }

  /** @param {string | undefined} rawPhone */
  function safeTelHref(rawPhone) {
    const clean = String(rawPhone || '').replace(/[^\d+]/g, '');
    return clean.length >= 7 ? `tel:${clean}` : '';
  }

  /** @param {any} job */
  function renderJobChecklist(job) {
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
                <span className={done ? 'line-through text-slate-400' : ''}>{label}</span>
                {required && !done && <span className="text-[10px] font-semibold text-rose-600">*</span>}
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <h1 className="sr-only">{t('nav.jobs')}</h1>
      {/* Segment Tabs — dynamic eligible tabs + Completed History */}
      <div
        className={`grid p-1 rounded-2xl bg-slate-200/80 gap-1 ${
          eligibleTabs.length >= 4
            ? 'grid-cols-4'
            : eligibleTabs.length === 3
            ? 'grid-cols-3'
            : eligibleTabs.length === 2
            ? 'grid-cols-2'
            : 'grid-cols-1'
        }`}
        role="tablist"
        aria-label="Job categories"
      >
        {canDcc && (
          <button
            type="button"
            role="tab"
            aria-selected={segment === 'dcc'}
            onClick={() => setSegment('dcc')}
            className={`min-h-11 px-1.5 py-2 rounded-xl text-[11px] sm:text-xs font-bold whitespace-normal break-words leading-tight cursor-pointer ${
              segment === 'dcc' ? 'bg-[#0E141B] text-[#05EAF5]' : 'text-slate-700'
            }`}
          >
            {t('jobs.dccTab', { count: dccJobs.length })}
          </button>
        )}
        {hasOtherRoles && (
          <button
            type="button"
            role="tab"
            aria-selected={segment === 'special'}
            onClick={() => setSegment('special')}
            className={`min-h-11 px-1.5 py-2 rounded-xl text-[11px] sm:text-xs font-bold whitespace-normal break-words leading-tight cursor-pointer ${
              segment === 'special' ? 'bg-[#0E141B] text-[#05EAF5]' : 'text-slate-700'
            }`}
          >
            {t('jobs.specialTab', { count: otherJobs.length })}
          </button>
        )}
        {canSolar && (
          <button
            type="button"
            role="tab"
            aria-selected={segment === 'solar'}
            onClick={() => setSegment('solar')}
            className={`min-h-11 px-1.5 py-2 rounded-xl text-[11px] sm:text-xs font-bold whitespace-normal break-words leading-tight cursor-pointer ${
              segment === 'solar' ? 'bg-[#0E141B] text-[#05EAF5]' : 'text-slate-700'
            }`}
          >
            {t('solar.title')}
          </button>
        )}
        <button
          type="button"
          role="tab"
          aria-selected={segment === 'history'}
          onClick={() => setSegment('history')}
          className={`min-h-11 px-1.5 py-2 rounded-xl text-[11px] sm:text-xs font-bold whitespace-normal break-words leading-tight cursor-pointer ${
            segment === 'history' ? 'bg-[#0E141B] text-[#05EAF5]' : 'text-slate-700'
          }`}
        >
          {t('jobs.historyTab')}
        </button>
      </div>

      {/* Search + Refresh (for active job tabs) */}
      {(segment === 'dcc' || segment === 'special') && (
        <div className="flex items-center gap-2">
          <Input
            className="flex-1"
            placeholder={t('jobs.searchPlaceholder')}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <Button
            size="md"
            variant="secondary"
            icon="refresh"
            aria-label={t('jobs.refreshLabel')}
            title={t('jobs.refreshLabel')}
            onClick={() => refetch()}
            disabled={!isOnline}
          />
        </div>
      )}

      {segment === 'history' ? (
        <Card title={t('prof.completedWork')} subtitle={t('prof.completedWorkSub')}>
          <div className="flex flex-wrap gap-1.5 mb-3">
            {HISTORY_FILTERS.map((f) => (
              <button
                key={f.id}
                type="button"
                aria-pressed={historyCategory === f.id}
                onClick={() => setHistoryCategory(f.id)}
                className={`min-h-11 min-w-11 px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
                  historyCategory === f.id
                    ? 'bg-[#0E141B] text-[#05EAF5] border-[#0E141B]'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                {t(f.labelKey)}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-2 mb-3">
            <DatePicker label={t('prof.fromDate')} compact value={historyFrom} onChange={(v) => setHistoryFrom(v || '')} />
            <DatePicker label={t('prof.toDate')} compact value={historyTo} minDate={historyFrom || undefined} onChange={(v) => setHistoryTo(v || '')} />
          </div>

          {historyQuery.isLoading && historyOffset === 0 ? (
            <div className="h-16 rounded-xl bg-slate-100 animate-pulse" />
          ) : historyQuery.isError ? (
            <div role="alert" className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center justify-between gap-2">
              <span>{t('prof.historyError', { msg: t('today.loadHelp') })}</span>
              <Button size="sm" variant="secondary" onClick={() => historyQuery.refetch()}>
                {t('att.tryAgain')}
              </Button>
            </div>
          ) : historyItems.length === 0 ? (
            <p className="text-xs text-slate-500 py-2">{t('prof.noHistory')}</p>
          ) : (
            <div className="divide-y divide-slate-100">
              {historyItems.map((h, i) => (
                <div key={`${h.source}:${h.id || i}`} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900 truncate">
                      {h.customerName || 'Customer'}{h.registrationNo ? ` · ${h.registrationNo}` : ''}
                    </div>
                    <div className="text-slate-500">
                      {h.serviceName || h.serviceCategory} · {formatStaffDateDisplay(h.serviceDate, lang, { compact: true })}
                      {h.completedAt ? ` · ${formatStaffTimeDisplay(h.completedAt, lang)}` : ''}
                    </div>
                  </div>
                  <StatusBadge label={h.status === 'verified' ? t('jobs.statusVerified') : t('jobs.statusCompleted')} tone="success" />
                </div>
              ))}
              {hasMoreHistory && (
                <div className="pt-3">
                  <Button
                    size="sm"
                    variant="secondary"
                    className="w-full"
                    loading={Boolean(/** @type {any} */ (historyQuery).isFetching)}
                    onClick={() => setHistoryOffset((prev) => prev + HISTORY_PAGE_SIZE)}
                  >
                    {t('prof.loadMore')}
                  </Button>
                </div>
              )}
            </div>
          )}
        </Card>
      ) : segment === 'solar' ? (
        <StaffSolarVisitsPanel highlightVisitId={highlightJobId} activeOpenJob={activeOpenJob} />
      ) : isLoading ? (
        <div className="space-y-3" aria-busy="true">
          {[1, 2, 3].map((i) => <div key={i} className="h-28 rounded-2xl bg-slate-200 animate-pulse" />)}
        </div>
      ) : error && !roster ? (
        <Card title={t('today.unableToLoad')}>
          <div role="alert" className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center justify-between gap-2">
            <span>{t('jobs.loadError', { msg: t('today.loadHelp') })}</span>
            <Button size="sm" variant="secondary" onClick={() => refetch()}>
              {t('today.retry')}
            </Button>
          </div>
        </Card>
      ) : segment === 'dcc' ? (
        filteredDcc.length === 0 ? (
          <Card title={t('jobs.noDcc')} />
        ) : (
          <div className="space-y-3">
            {filteredDcc.map((job, idx) => {
              const vehKey = String(job.vehicleId || job.id || idx);
              const queued = queueByVehicle.get(vehKey);
              const syncConflict = queued?.syncStatus === 'sync_conflict';
              const syncFailed = queued?.syncStatus === 'sync_failed';
              const syncWaiting = Boolean(queued && !syncFailed && !syncConflict);
              const st = String(job.status || '').toLowerCase();
              const isStopped = Boolean(job.isStopped || String(job.serviceStatus || '').toLowerCase() === 'stopped');
              const localProof = localProofByVehicle.get(vehKey);
              const proofPhotoUrl = job.photoUrl || localProof?.photoUrl || '';
              const isDone = st === 'completed' || st === 'verified' || job.completedToday || Boolean(localProof);
              const isCarMissing = st === 'car_not_available' || job.carNotAvailable || Boolean(localProof?.isNotPresent);
              const telHref = safeTelHref(job.customerPhone || job.customerNumber || job.phone);

              const badgeLabel = syncConflict
                ? (lang === 'hi' ? 'टकराव — रीफ़्रेश करें' : 'Conflict (Refresh)')
                : syncFailed
                ? t('jobs.statusSyncFailed')
                : syncWaiting
                ? t('jobs.statusWaitingSync')
                : isStopped
                ? t('jobs.paused')
                : isCarMissing
                ? t('jobs.carNotPresent')
                : isDone
                ? t('jobs.statusSaved')
                : t('jobs.statusPending');

              const badgeTone = syncConflict
                ? 'warning'
                : syncFailed
                ? 'danger'
                : syncWaiting
                ? 'warning'
                : isStopped
                ? 'neutral'
                : isCarMissing
                ? 'warning'
                : isDone
                ? 'success'
                : 'info';

              const isHighlighted = Boolean(highlightJobId && String(vehKey) === String(highlightJobId));

              return (
                <div id={`job-card-${vehKey}`} key={vehKey} className={`scroll-mt-20 ${isHighlighted ? 'ring-2 ring-blue-600 rounded-2xl' : ''}`}>
                <Card>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-500">
                        {t('jobs.stopNumber', { num: job.stopOrder ?? idx + 1 })}
                        {job.frequency ? ` · ${job.frequency}` : ''}
                      </div>
                      <h3 className="text-lg font-bold text-slate-900 break-words">{job.customerName}</h3>
                      <div className="text-sm font-semibold text-slate-700 mt-1">
                        {job.vehicle || 'Vehicle'}
                        {job.carMake ? ` · ${job.carMake}` : ''}
                        {job.carColor ? ` · ${job.carColor}` : ''}
                      </div>
                    </div>
                    <StatusBadge label={badgeLabel} tone={badgeTone} />
                  </div>

                  {renderStaffAddressBlock(job, t)}
                  {job.instructions && job.instructions !== job.parkingDetails && (
                    <p className="text-sm leading-relaxed text-slate-700 mt-2 bg-amber-50 p-3 rounded-xl border border-amber-200">
                      {job.instructions}
                    </p>
                  )}
                  {isStopped && (
                    <div className="mt-2 p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-medium">
                      {t('jobs.servicePausedNote', { reason: job.stoppedReason || t('jobs.defaultStoppedReason') })}
                    </div>
                  )}

                  {renderJobChecklist(job)}

                  {syncConflict ? (
                    <div role="alert" className="mt-2.5 p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 space-y-2">
                      <div className="font-semibold">
                        {lang === 'hi'
                          ? 'ऑफिस सर्वर पर यह रिकॉर्ड बदल चुका है। नई स्थिति देखें या यह ड्राफ़्ट हटाएं।'
                          : 'This stop was updated on the server while you were offline. Refresh to verify status, or discard this phone draft.'}
                      </div>
                      <div className="flex flex-wrap gap-2">
                        <Button
                          size="sm"
                          variant="primary"
                          icon="refresh"
                          disabled={!isOnline}
                          onClick={() => queryClient.invalidateQueries({ queryKey: ['staff-data'] })}
                        >
                          {lang === 'hi' ? 'डेटा रीफ़्रेश करें' : 'Refresh Status'}
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => dismissFailedItem(queued.clientMutationId)}
                        >
                          {t('att.remove')}
                        </Button>
                      </div>
                    </div>
                  ) : syncFailed ? (
                    <div role="alert" className="mt-2.5 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 space-y-2">
                      <div className="font-semibold">
                        {t('jobs.updateSaveError', { msg: t('shell.syncErrorSimple') })}
                      </div>
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={syncing}
                          disabled={!isOnline}
                          onClick={() => retryItem(queued.clientMutationId)}
                        >
                          {t('att.tryAgain')}
                        </Button>
                        <Button
                          size="sm"
                          variant="primary"
                          icon="photo_camera"
                          onClick={() => openDccModal(job)}
                        >
                          {t('photo.retake')}
                        </Button>
                      </div>
                    </div>
                  ) : null}

                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      variant={isDone || syncWaiting || isStopped ? 'secondary' : 'success'}
                      size="md"
                      icon="photo_camera"
                      className="w-full"
                      disabled={Boolean(syncWaiting || isDone || isStopped)}
                      onClick={() => openDccModal(job)}
                    >
                      {isStopped
                        ? t('jobs.servicePausedBtn')
                        : syncWaiting
                        ? t('jobs.statusWaitingSync')
                        : isDone
                        ? t('jobs.statusCompleted')
                        : syncFailed
                        ? t('photo.retake')
                        : t('jobs.completeStop')}
                    </Button>
                    {(proofPhotoUrl || job.vehiclePhotoUrl) && (
                      <Button
                        variant="secondary"
                        size="md"
                        icon="image"
                        aria-label={t('jobs.viewPhoto')}
                        onClick={() =>
                          setPreviewPhoto({
                            title: `${job.customerName} — ${t('jobs.photoPreview')}`,
                            url: proofPhotoUrl || job.vehiclePhotoUrl,
                          })
                        }
                      />
                    )}
                    {!isStopped && (isDone || isCarMissing) && proofPhotoUrl && (
                      <Button
                        variant="success"
                        size="md"
                        icon="share"
                        aria-label={t('jobs.whatsappLabel')}
                        onClick={() =>
                          launchDccWhatsAppShare({
                            job,
                            photoUrl: proofPhotoUrl,
                            isNotPresent: isCarMissing,
                            completedAt: job.completedAt || localProof?.completedAt || null,
                          })
                        }
                      >
                        {t('jobs.whatsappShare')}
                      </Button>
                    )}
                    {telHref && (
                      <a
                        href={telHref}
                        aria-label={t('jobs.callCustomer')}
                        className="min-h-12 min-w-12 px-3 text-sm rounded-xl inline-flex items-center justify-center gap-1.5 font-semibold border bg-slate-50 text-slate-800 hover:bg-slate-100 border-slate-300"
                      >
                        <span className="material-symbols-outlined text-[19px]" aria-hidden="true">call</span>{t('jobs.callShort')}
                      </a>
                    )}
                    {(() => {
                      const navUrl = resolveStaffNavUrl(job);
                      return navUrl ? (
                        <a
                          href={navUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={t('jobs.navigate')}
                          className="min-h-12 min-w-12 px-3 text-sm rounded-xl inline-flex items-center justify-center gap-1.5 font-semibold border bg-slate-50 text-slate-800 hover:bg-slate-100 border-slate-300"
                        >
                          <span className="material-symbols-outlined text-[19px]" aria-hidden="true">directions</span>{t('jobs.directionsShort')}
                        </a>
                      ) : null;
                    })()}
                  </div>
                </Card>
                </div>
              );
            })}
          </div>
        )
      ) : otherJobs.length === 0 ? (
        <Card title={t('jobs.noSpecial')} />
      ) : (
        <div className="space-y-3">
          {activeServiceCategories.length > 1 && (
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Service category filter">
              {[{ id: 'all', label: t('jobs.catAll'), count: serviceCategoryCounts.all }, ...activeServiceCategories.map((id) => ({
                id,
                label: getServiceBucketMeta(id, t).label,
                count: serviceCategoryCounts[id],
              }))].map((chip) => (
                <button
                  key={chip.id}
                  type="button"
                  aria-pressed={serviceCatFilter === chip.id}
                  onClick={() => setServiceCatFilter(chip.id)}
                  className={`min-h-10 px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
                    serviceCatFilter === chip.id
                      ? 'bg-[#0E141B] text-[#05EAF5] border-[#0E141B]'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {chip.label} ({chip.count})
                </button>
              ))}
            </div>
          )}
          {filteredOther.length === 0 ? (
            <Card title={t('jobs.noSpecial')} />
          ) : filteredOther.map((job) => {
            const jId = String(job.jobId || job.id);
            const queued = queueByJob.get(jId);
            const syncConflict = queued?.syncStatus === 'sync_conflict';
            const syncFailed = queued?.syncStatus === 'sync_failed';
            const syncWaiting = Boolean(queued && !syncFailed && !syncConflict);
            const st = String(job.status || 'assigned').toLowerCase();
            const isFinal = st === 'completed' || st === 'verified' || st === 'cancelled' || st === 'failed';
            const telHref = safeTelHref(job.customerPhone || job.customerNumber || job.phone);

            const isHighlighted = Boolean(highlightJobId && String(jId) === String(highlightJobId));
            const catBucket = normalizeServiceJobBucket(job);
            const catMeta = getServiceBucketMeta(catBucket, t);

            return (
              <div id={`job-card-${jId}`} key={jId} className={`scroll-mt-20 ${isHighlighted ? 'ring-2 ring-blue-600 rounded-2xl' : ''}`}>
              <Card>
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5 mb-1">
                      <StatusBadge label={catMeta.label} tone={catMeta.tone} />
                      {(job.scheduledDate || job.scheduledTime) && (
                        <span className="text-xs font-semibold text-slate-600 tabular-nums">
                          {[
                            job.scheduledDate ? formatStaffDateDisplay(job.scheduledDate, lang, { compact: true }) : '',
                            job.scheduledTime ? formatStaffTimeDisplay(job.scheduledTime, lang, { includeSeconds: false }) : '',
                          ].filter(Boolean).join(' · ')}
                        </span>
                      )}
                    </div>
                    <div className="text-sm font-semibold text-blue-800">
                      {job.serviceType || catMeta.label}
                    </div>
                    <h3 className="text-lg font-bold text-slate-900 break-words">{job.customerName}</h3>
                    <div className="text-sm text-slate-600 mt-1">
                      {job.panelCount ? `${job.panelCount} Solar Panels` : job.vehicle || '—'}
                      {job.carColor ? ` · ${job.carColor}` : ''}
                    </div>
                  </div>
                  <StatusBadge
                    label={
                      syncConflict
                        ? (lang === 'hi' ? 'टकराव — रीफ़्रेश करें' : 'Conflict (Refresh)')
                        : syncFailed
                        ? t('jobs.statusSyncFailed')
                        : syncWaiting
                        ? t('jobs.statusWaitingSync')
                        : st === 'enrolled'
                        ? t('jobs.accepted')
                        : st === 'in_progress'
                        ? t('jobs.statusInProgress')
                        : st === 'completed'
                        ? t('jobs.statusCompleted')
                        : st === 'verified'
                        ? t('jobs.statusVerified')
                        : st === 'assigned'
                        ? t('jobs.statusAssigned')
                        : st === 'cancelled'
                        ? t('jobs.statusCancelled')
                        : st.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase())
                    }
                    tone={
                      syncConflict
                        ? 'warning'
                        : syncFailed
                        ? 'danger'
                        : syncWaiting
                        ? 'warning'
                        : st === 'completed' || st === 'verified'
                        ? 'success'
                        : st === 'in_progress'
                        ? 'info'
                        : 'neutral'
                    }
                  />
                </div>

                {renderStaffAddressBlock(job, t)}
                {(job.specialInstructions || job.instructions) && (
                  <p className="text-sm leading-relaxed text-slate-700 mt-2 bg-amber-50 p-3 rounded-xl border border-amber-200">
                    {job.specialInstructions || job.instructions}
                  </p>
                )}

                {st === 'in_progress' && (
                  <div className="mt-2.5 p-2.5 rounded-xl bg-sky-50 border border-sky-200 text-xs text-sky-950 space-y-1">
                    <div className="flex flex-wrap items-center justify-between gap-2 font-semibold">
                      <span className="inline-flex items-center gap-1">
                        <span className="material-symbols-outlined text-[15px] text-sky-700" aria-hidden="true">schedule</span>
                        {job.startedAt
                          ? t('jobs.inProgressStartedAt', { time: formatStaffTimeDisplay(job.startedAt, lang) })
                          : t('jobs.statusInProgress')}
                      </span>
                      {Array.isArray(job.beforePhotos) && job.beforePhotos.length > 0 && (
                        <button
                          type="button"
                          onClick={() =>
                            setPreviewPhoto({
                              title: `${job.customerName} — ${t('jobs.photoPreview')}`,
                              url: job.beforePhotos[0],
                            })
                          }
                          className="text-[11px] font-semibold text-sky-800 underline cursor-pointer"
                        >
                          {t('jobs.inProgressBeforeCount', { count: job.beforePhotos.length })}
                        </button>
                      )}
                    </div>
                    {isCarWashJob(job) && (
                      <div className="text-[11px] text-sky-900">{t('jobs.inProgressCarWashHint')}</div>
                    )}
                  </div>
                )}

                {renderJobChecklist(job)}

                {syncConflict ? (
                  <div role="alert" className="mt-2.5 p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-xs text-amber-950 space-y-2">
                    <div className="font-semibold">
                      {lang === 'hi'
                        ? 'ऑफिस सर्वर पर यह कार्य बदल चुका है। नई स्थिति देखने के लिए रीफ़्रेश करें या यह ड्राफ़्ट हटाएं।'
                        : 'This job was updated on the office server while you were offline. Refresh to check the latest status, or discard this phone draft.'}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        size="sm"
                        variant="primary"
                        icon="refresh"
                        disabled={!isOnline}
                        onClick={() => queryClient.invalidateQueries({ queryKey: ['staff-data'] })}
                      >
                        {lang === 'hi' ? 'डेटा रीफ़्रेश करें' : 'Refresh Status'}
                      </Button>
                      <Button
                        size="sm"
                        variant="danger"
                        onClick={() => dismissFailedItem(queued.clientMutationId)}
                      >
                        {t('att.remove')}
                      </Button>
                    </div>
                  </div>
                ) : syncFailed ? (
                  <div role="alert" className="mt-2.5 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 space-y-2">
                    <div className="font-semibold">
                      {t('jobs.updateSaveError', { msg: t('shell.syncErrorSimple') })}
                    </div>
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={syncing}
                        disabled={!isOnline}
                        onClick={() => retryItem(queued.clientMutationId)}
                      >
                        {t('att.tryAgain')}
                      </Button>
                      <Button
                        size="sm"
                        variant="primary"
                        icon="photo_camera"
                        onClick={() => openSpecialCompleteModal(job)}
                      >
                        {t('photo.retake')}
                      </Button>
                    </div>
                  </div>
                ) : null}

                {!isFinal && !syncWaiting && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {(st === 'assigned' || st === 'pending' || st === 'scheduled') && (
                      <Button
                        variant="action"
                        size="md"
                        className="w-full"
                        loading={busyJobId === jId}
                        disabled={!isOnline}
                        onClick={() => transitionSpecialJob(job, 'enrollSpecialJob', t('jobs.jobAcceptedToast'))}
                      >
                        {t('jobs.acceptJob')}
                      </Button>
                    )}
                    {st === 'enrolled' && (
                      <Button
                        variant="action"
                        size="md"
                        icon="play_arrow"
                        className="w-full"
                        loading={busyJobId === jId}
                        onClick={() => openSpecialStartModal(job)}
                      >
                        {t('jobs.startJob')}
                      </Button>
                    )}
                    {st === 'in_progress' && (
                      <Button
                        variant="success"
                        size="md"
                        icon="check_circle"
                        className="w-full"
                        onClick={() => openSpecialCompleteModal(job)}
                      >
                        {isCarWashJob(job) ? t('jobs.completeAfterWashBtn') : t('jobs.complete')}
                      </Button>
                    )}
                    <Button
                      variant="secondary"
                      size="md"
                      icon="report_problem"
                      onClick={() => {
                        setExceptionTarget(job);
                        setExcReason('customer_unavailable');
                        setExcRemarks('');
                        setExceptionError('');
                      }}
                    >
                      {t('jobs.reportException')}
                    </Button>
                    {telHref && (
                      <a
                        href={telHref}
                        aria-label={t('jobs.callCustomer')}
                        className="min-h-12 min-w-12 px-3 text-sm rounded-xl inline-flex items-center justify-center gap-1.5 font-semibold border bg-slate-50 text-slate-800 hover:bg-slate-100 border-slate-300"
                      >
                        <span className="material-symbols-outlined text-[19px]" aria-hidden="true">call</span>{t('jobs.callShort')}
                      </a>
                    )}
                    {(() => {
                      const navUrl = resolveStaffNavUrl(job);
                      return navUrl ? (
                        <a
                          href={navUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          aria-label={t('jobs.navigate')}
                          className="min-h-12 min-w-12 px-3 text-sm rounded-xl inline-flex items-center justify-center gap-1.5 font-semibold border bg-slate-50 text-slate-800 hover:bg-slate-100 border-slate-300"
                        >
                          <span className="material-symbols-outlined text-[19px]" aria-hidden="true">directions</span>{t('jobs.directionsShort')}
                        </a>
                      ) : null;
                    })()}
                  </div>
                )}
              </Card>
              </div>
            );
          })}
        </div>
      )}

      {/* Photo Preview Lightbox Dialog */}
      <Dialog
        open={Boolean(previewPhoto)}
        onClose={() => setPreviewPhoto(null)}
        title={previewPhoto?.title || t('jobs.photoPreview')}
        footer={<Button variant="secondary" onClick={() => setPreviewPhoto(null)}>{t('jobs.close')}</Button>}
      >
        {previewPhoto?.url && (
          <img
            src={previewPhoto.url}
            alt={previewPhoto.title}
            className="w-full max-h-[60vh] object-contain rounded-2xl border border-slate-200 bg-slate-50"
          />
        )}
      </Dialog>

      {/* WhatsApp Proof Group Share Dialog */}
      <WhatsAppShareDialog
        shareData={waShareData}
        onClose={() => setWaShareData(null)}
      />

      {/* DCC Proof Capture / Car Not Present Dialog */}
      <Dialog
        open={Boolean(dccTarget)}
        onClose={closeDccModal}
        busy={Boolean(busyJobId)}
        error={dccFormError}
        title={dccTarget?.customerName || t('jobs.captureProofTitle')}
        subtitle={dccTarget?.vehicle || t('today.dcc')}
        footer={
          <>
            <Button variant="secondary" disabled={Boolean(busyJobId)} onClick={closeDccModal}>{t('jobs.cancel')}</Button>
            <Button
              type="submit"
              form="dcc-proof-form"
              variant="primary"
              loading={Boolean(busyJobId)}
              disabled={dccPhotoProcessing}
            >
              {isOnline ? t('jobs.confirmSave') : t('jobs.saveOnPhone')}
            </Button>
          </>
        }
      >
        <form id="dcc-proof-form" onSubmit={submitDccCompletion} className="space-y-4">
          <p className="rounded-xl bg-sky-50 border border-sky-200 p-3 text-sm text-sky-950">{t('jobs.dccProofGuide')}</p>
          <PhotoCaptureField
            label={carNotPresent ? t('jobs.emptyParkingPhoto') : t('jobs.cleaningProofPhoto')}
            required
            captureMode="environment"
            photo={dccPhoto}
            evidenceContext={dccTarget?.vehicleId ? {
              targetType: 'dcc_job',
              targetId: String(dccTarget.vehicleId),
              evidenceType: carNotPresent ? 'dcc_car_not_present' : 'dcc_after',
              title: dccTarget?.customerName || 'DCC Proof',
              subtitle: dccTarget?.vehicle || t('today.dcc'),
            } : null}
            onChange={(next) => {
              setDccPhoto(next);
              if (next) setDccFormError('');
            }}
            onProcessingChange={setDccPhotoProcessing}
            emptyHint={carNotPresent ? t('jobs.captureEmptyParkingHint') : t('jobs.captureCleaningHint')}
          />

          <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
            <input
              type="checkbox"
              checked={carNotPresent}
              onChange={(e) => setCarNotPresent(e.target.checked)}
              className="w-4 h-4"
            />
            <span className="text-xs font-semibold text-slate-800">
              {t('jobs.carNotPresentCheck')}
            </span>
          </label>

          {carNotPresent && (
            <Select
              label={t('jobs.exceptionReason')}
              value={dccReason}
              onChange={(e) => setDccReason(e.target.value)}
              options={[
                { value: 'car_not_present', label: t('jobs.reasonCarMissing') },
                { value: 'customer_unavailable', label: t('jobs.reasonCustUnavail') },
                { value: 'parking_locked', label: t('jobs.reasonParkingLocked') },
                { value: 'reschedule_requested', label: t('jobs.reasonReschedule') },
              ]}
            />
          )}

          <Input
            label={t('jobs.notesOptional')}
            value={dccNotes}
            onChange={(e) => setDccNotes(e.target.value)}
            placeholder={t('jobs.remarksPlaceholder')}
          />
        </form>
      </Dialog>

      {/* Special Job Start Dialog (Car Wash: 1 required + optional 2nd before photo) */}
      <Dialog
        open={Boolean(specialStartTarget)}
        onClose={closeSpecialStartModal}
        busy={Boolean(busyJobId)}
        error={specialStartError}
        title={t('jobs.startServiceTitle')}
        subtitle={specialStartTarget?.customerName}
        footer={
          <>
            <Button variant="secondary" disabled={Boolean(busyJobId)} onClick={closeSpecialStartModal}>{t('jobs.cancel')}</Button>
            <Button
              type="submit"
              form="special-start-form"
              variant="action"
              icon="play_arrow"
              loading={Boolean(busyJobId)}
              disabled={specialBeforeProcessing || specialBefore2Processing}
            >
              {t('jobs.startJobNow')}
            </Button>
          </>
        }
      >
        <form id="special-start-form" onSubmit={submitSpecialStart} className="space-y-4">
          <p className="rounded-xl bg-sky-50 border border-sky-200 p-3 text-sm text-sky-950">{t('jobs.startGuide')}</p>
          <PhotoCaptureField
            label={isCarWashJob(specialStartTarget) ? t('jobs.beforePhotoRequiredLabel') : t('jobs.beforePhotoLabel')}
            required={isCarWashJob(specialStartTarget)}
            captureMode="environment"
            photo={specialBeforePhoto}
            evidenceContext={specialStartTarget ? {
              targetType: 'service_job',
              targetId: String(specialStartTarget.jobId || specialStartTarget.id),
              evidenceType: 'job_before',
              title: t('jobs.startServiceTitle'),
              subtitle: specialStartTarget.customerName || '',
            } : null}
            onChange={(next) => {
              setSpecialBeforePhoto(next);
              if (next) setSpecialStartError('');
            }}
            onProcessingChange={setSpecialBeforeProcessing}
            emptyHint={isCarWashJob(specialStartTarget) ? t('jobs.beforePhotoRequiredHint') : t('jobs.beforePhotoHint')}
          />

          {isCarWashJob(specialStartTarget) && (
            !showSecondBeforePhoto ? (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                icon="add_photo_alternate"
                className="w-full"
                onClick={() => setShowSecondBeforePhoto(true)}
              >
                {t('jobs.addSecondBeforePhoto')}
              </Button>
            ) : (
              <PhotoCaptureField
                label={t('jobs.secondBeforePhotoLabel')}
                captureMode="environment"
                photo={specialBeforePhoto2}
                onChange={(next) => {
                  setSpecialBeforePhoto2(next);
                  if (next) setSpecialStartError('');
                }}
                onProcessingChange={setSpecialBefore2Processing}
                emptyHint={t('jobs.secondBeforePhotoHint')}
              />
            )
          )}
        </form>
      </Dialog>

      {/* Special Job Complete Dialog */}
      <Dialog
        open={Boolean(specialCompleteTarget)}
        onClose={closeSpecialCompleteModal}
        busy={Boolean(busyJobId)}
        error={specialFormError}
        title={t('jobs.completeServiceTitle')}
        subtitle={specialCompleteTarget?.customerName}
        footer={
          <>
            <Button variant="secondary" disabled={Boolean(busyJobId)} onClick={closeSpecialCompleteModal}>{t('jobs.cancel')}</Button>
            <Button
              type="submit"
              form="special-complete-form"
              variant="success"
              loading={Boolean(busyJobId)}
              disabled={specialPhotoProcessing || specialPhoto2Processing}
            >
              {isOnline ? t('jobs.completeJob') : t('prof.savedOnPhone')}
            </Button>
          </>
        }
      >
        <form id="special-complete-form" onSubmit={submitSpecialCompletion} className="space-y-4">
          <PhotoCaptureField
            label={t('jobs.afterPhotoLabel')}
            required
            captureMode="environment"
            photo={specialPhoto}
            evidenceContext={specialCompleteTarget ? {
              targetType: 'service_job',
              targetId: String(specialCompleteTarget.jobId || specialCompleteTarget.id),
              evidenceType: 'job_after',
              title: t('jobs.completeServiceTitle'),
              subtitle: specialCompleteTarget.customerName || '',
            } : null}
            onChange={(next) => {
              setSpecialPhoto(next);
              if (next) setSpecialFormError('');
            }}
            onProcessingChange={setSpecialPhotoProcessing}
            emptyHint={t('jobs.afterPhotoHint')}
          />

          {showSecondSpecialPhoto ? (
            <PhotoCaptureField
              label={t('jobs.secondPhotoLabel')}
              captureMode="environment"
              photo={specialPhoto2}
              onChange={(next) => {
                setSpecialPhoto2(next);
                if (next) setSpecialFormError('');
              }}
              onProcessingChange={setSpecialPhoto2Processing}
              emptyHint={t('jobs.secondPhotoHint')}
            />
          ) : (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              icon="add_photo_alternate"
              className="w-full"
              onClick={() => setShowSecondSpecialPhoto(true)}
            >
              {t('jobs.addSecondPhoto')}
            </Button>
          )}

          <Input
            label={t('jobs.completionNotes')}
            value={specialNotes}
            onChange={(e) => setSpecialNotes(e.target.value)}
            placeholder={t('jobs.serviceRemarksPlaceholder')}
          />

          {Array.isArray(specialCompleteTarget?.addons) && specialCompleteTarget.addons.length > 0 && (
            <div className="space-y-2 rounded-xl border border-slate-200 bg-slate-50 p-3">
              <div className="text-xs font-bold text-slate-800">
                {lang === 'hi' ? 'अतिरिक्त सेवाएँ (Add-ons)' : 'Add-on Services Performed'}
              </div>
              <div className="space-y-1.5">
                {specialCompleteTarget.addons.map((addon) => {
                  const aId = String(addon.addonId || addon.addon_id || '');
                  const checked = selectedAddonIds.includes(aId);
                  return (
                    <label
                      key={addon.id || aId}
                      className="flex items-center gap-3 min-h-[44px] px-2.5 py-1.5 rounded-lg bg-white border border-slate-200 cursor-pointer"
                    >
                      <input
                        type="checkbox"
                        className="w-5 h-5 accent-[#008C99]"
                        checked={checked}
                        disabled={Boolean(addon.isRequired)}
                        onChange={(e) => {
                          if (!aId) return;
                          setSelectedAddonIds((prev) =>
                            e.target.checked
                              ? [...new Set([...prev, aId])]
                              : prev.filter((id) => id !== aId)
                          );
                        }}
                      />
                      <span className="text-sm font-medium text-slate-800 flex-1">{addon.name}</span>
                      {addon.isRequired ? (
                        <span className="text-[11px] text-slate-500">{lang === 'hi' ? 'अनिवार्य' : 'Included'}</span>
                      ) : null}
                    </label>
                  );
                })}
              </div>
            </div>
          )}
        </form>
      </Dialog>

      {/* Exception / Reschedule Request Dialog */}
      <Dialog
        open={Boolean(exceptionTarget)}
        onClose={() => !busyJobId && setExceptionTarget(null)}
        busy={Boolean(busyJobId)}
        error={exceptionError}
        title={t('jobs.reportExceptionTitle')}
        subtitle={exceptionTarget?.customerName}
        footer={
          <>
            <Button variant="secondary" disabled={Boolean(busyJobId)} onClick={() => setExceptionTarget(null)}>{t('jobs.cancel')}</Button>
            <Button type="submit" form="exception-form" variant="danger" loading={Boolean(busyJobId)}>
              {t('jobs.submitException')}
            </Button>
          </>
        }
      >
        <form id="exception-form" onSubmit={submitException} className="space-y-4">
          <Select
            label={t('jobs.reasonLabel')}
            value={excReason}
            onChange={(e) => setExcReason(e.target.value)}
            options={[
              { value: 'customer_unavailable', label: t('jobs.reasonCustUnavail') },
              { value: 'reschedule_requested', label: t('jobs.reasonReschedule') },
              { value: 'vehicle_not_found', label: t('jobs.reasonVehicleMissing') },
              { value: 'water_power_issue', label: t('jobs.reasonWaterPower') },
              { value: 'access_denied', label: t('jobs.reasonAccessDenied') },
            ]}
          />
          <Input
            label={t('jobs.notesOptional')}
            value={excRemarks}
            onChange={(e) => setExcRemarks(e.target.value)}
            placeholder={t('jobs.detailsPlaceholder')}
          />
        </form>
      </Dialog>
    </div>
  );
}

import React, { useEffect, useMemo, useState } from 'react';
import { useSearch } from 'wouter';
import { useQueryClient } from '@tanstack/react-query';
import { formatIstDateDisplay } from '../lib/dateTime';
import { restStaffRequest } from '../lib/apiClient';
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

function renderStaffAddressBlock(job) {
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
            <div className="text-[11px] text-slate-500">Landmark: {job.landmark}</div>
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
          <strong>Entry:</strong> {job.gateEntryInstructions}
        </p>
      )}
      {job.parkingDetails && (
        <p className="text-xs text-slate-700 bg-sky-50/70 px-2.5 py-1.5 rounded-xl border border-sky-100">
          <strong>Parking:</strong> {job.parkingDetails}
        </p>
      )}
      {(job.onsiteContactName || job.onsiteContactMobile) && (
        <p className="text-[11px] text-slate-600">
          <strong>On-site:</strong> {[job.onsiteContactName, job.onsiteContactMobile].filter(Boolean).join(' · ')}
        </p>
      )}
    </div>
  );
}

export default function JobsPage() {
  const { staff } = useStaffAuth();
  const { t } = useI18n();
  const { roster, isLoading, refetch, dataUpdatedAt } = useStaffRoster();
  const { executeOrQueue, queue, retryItem, dismissFailedItem, syncing, isOnline } = useSync();
  const queryClient = useQueryClient();
  const toast = useToast();
  const searchString = useSearch();

  const [segment, setSegment] = useState(() => {
    try {
      return new URLSearchParams(searchString || '').get('tab') === 'special' ? 'special' : 'dcc';
    } catch {
      return 'dcc';
    }
  });

  useEffect(() => {
    try {
      const tab = new URLSearchParams(searchString || '').get('tab');
      if (tab === 'special' || tab === 'dcc') {
        setSegment(tab);
      }
    } catch {
      // ignore invalid query
    }
  }, [searchString]);

  const [search, setSearch] = useState('');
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

  // Special job start modal state (optional before photo)
  /** @type {[any, Function]} */
  const [specialStartTarget, setSpecialStartTarget] = useState(null);
  /** @type {[PreparedPhoto | null, Function]} */
  const [specialBeforePhoto, setSpecialBeforePhoto] = useState(null);
  const [specialBeforeProcessing, setSpecialBeforeProcessing] = useState(false);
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
  const otherJobs = roster?.otherJobs || [];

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
  const hasOtherRoles =
    (staff?.serviceCapabilities || []).some((c) => NON_DCC_CAPABILITIES.has(String(c).toLowerCase())) ||
    otherJobs.length > 0;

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

  const filteredOther = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return otherJobs;
    return otherJobs.filter((j) =>
      `${j.customerName || ''} ${j.serviceType || ''} ${j.vehicle || ''} ${j.address || ''}`.toLowerCase().includes(q)
    );
  }, [otherJobs, search]);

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
    prewarmSoftGps();
    setSpecialStartTarget(job);
    setSpecialBeforePhoto(null);
    setSpecialBeforeProcessing(false);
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
      setDccFormError('This stop is already saved and waiting to send.');
      return;
    }
    if (dccPhotoProcessing) {
      setDccFormError('Please wait while your photo finishes optimizing.');
      return;
    }
    if (!dccPhoto?.base64) {
      setDccFormError('Please capture or select a photo first.');
      return;
    }

    setBusyJobId(vehKey);
    try {
      const gps = await getFastSoftGps(250);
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
        requirePhoto: true,
        completedAtDevice,
        carNotPresent: wasCarNotPresent,
        tag: wasCarNotPresent ? 'car_not_present' : null,
        status: wasCarNotPresent ? 'car_not_present' : 'completed',
        notes,
        latitude: gps.latitude,
        longitude: gps.longitude,
        accuracyMeters: gps.accuracyMeters,
        punchLatitude: gps.punchLatitude,
        punchLongitude: gps.punchLongitude,
        punchAccuracyMeters: gps.punchAccuracyMeters,
        punchLocationStatus: gps.punchLocationStatus,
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
        toast.success(wasCarNotPresent ? 'Exception confirmed by server.' : 'Daily clean confirmed by server!');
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
        toast.info('Saved locally — share to WhatsApp once synced online.');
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
    if (specialBeforeProcessing) {
      setSpecialStartError('Please wait while your photo finishes optimizing.');
      return;
    }

    const jId = String(specialStartTarget.jobId || specialStartTarget.id);
    setBusyJobId(jId);
    try {
      const gps = await getFastSoftGps(250);
      /** @type {Record<string, any>} */
      const payload = {
        jobId: jId,
        staffId: staff.staffId,
        startedAtDevice: new Date().toISOString(),
        latitude: gps.latitude,
        longitude: gps.longitude,
        accuracyMeters: gps.accuracyMeters,
        punchLatitude: gps.punchLatitude,
        punchLongitude: gps.punchLongitude,
        punchAccuracyMeters: gps.punchAccuracyMeters,
        punchLocationStatus: gps.punchLocationStatus,
      };
      if (specialBeforePhoto?.base64) {
        payload.photos = [{ base64: specialBeforePhoto.base64, mimeType: specialBeforePhoto.mimeType || 'image/jpeg' }];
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
      if (outcome.syncState === 'server_confirmed') {
        vibrateSuccess();
        toast.success('Job started!');
        queryClient.invalidateQueries({ queryKey: ['staff-data'] });
      } else {
        toast.info('Start saved locally — waiting for sync.');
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
      setSpecialFormError('Please wait while your photo finishes optimizing.');
      return;
    }
    if (!specialPhoto?.base64) {
      setSpecialFormError('Add an after-service photo before completing the job.');
      return;
    }

    setBusyJobId(jId);
    try {
      const gps = await getFastSoftGps(250);
      const completedAtDevice = new Date().toISOString();
      const notes = specialNotes.trim();
      const photosList = [
        { base64: specialPhoto.base64, mimeType: specialPhoto.mimeType || 'image/jpeg' },
      ];
      if (specialPhoto2?.base64) {
        photosList.push({ base64: specialPhoto2.base64, mimeType: specialPhoto2.mimeType || 'image/jpeg' });
      }
      const offlinePayload = {
        jobId: jId,
        staffId: staff.staffId,
        outcome: 'completed',
        photoBase64: photosList[0].base64,
        mimeType: photosList[0].mimeType,
        photos: photosList,
        requirePhoto: true,
        notes,
        completedAtDevice,
        latitude: gps.latitude,
        longitude: gps.longitude,
        accuracyMeters: gps.accuracyMeters,
        punchLatitude: gps.punchLatitude,
        punchLongitude: gps.punchLongitude,
        punchAccuracyMeters: gps.punchAccuracyMeters,
        punchLocationStatus: gps.punchLocationStatus,
      };

      const outcome = await executeOrQueue({
        kind: 'special_complete',
        label: `${specialCompleteTarget.customerName} (${specialCompleteTarget.serviceType || 'Job'})`,
        payload: offlinePayload,
        onlineExecutor: async (clientMutationId) => {
          // Step 1: Upload and verify proof photo(s) while job remains in_progress.
          // If upload fails, completeSpecialJob is never invoked.
          const proofRes = await restStaffRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(jId)}/proof-photos`, {
            method: 'POST',
            body: { photos: photosList },
          });
          const uploadedUrls = Array.isArray(proofRes?.afterPhotos) ? proofRes.afterPhotos : [];
          if (uploadedUrls.length === 0) {
            throw new Error('Photo upload did not return a confirmed image URL.');
          }
          // Step 2: Complete job using the confirmed uploaded URL(s).
          return restStaffRequest(`/api/v1/bookings/special-jobs/${encodeURIComponent(jId)}/complete`, {
            method: 'POST',
            body: {
              jobId: jId,
              staffId: staff.staffId,
              outcome: 'completed',
              afterPhotoUrls: uploadedUrls,
              notes,
              completedAtDevice,
              clientMutationId,
              latitude: gps.latitude,
              longitude: gps.longitude,
              accuracyMeters: gps.accuracyMeters,
              punchLatitude: gps.punchLatitude,
              punchLongitude: gps.punchLongitude,
              punchAccuracyMeters: gps.punchAccuracyMeters,
              punchLocationStatus: gps.punchLocationStatus,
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
        toast.success('Job completed and confirmed by server!');
        queryClient.invalidateQueries({ queryKey: ['staff-data'] });
      } else {
        toast.info('Completion saved locally — waiting for sync.');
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
        toast.info('Exception reported to server.');
        queryClient.invalidateQueries({ queryKey: ['staff-data'] });
      } else {
        toast.info('Exception saved locally — waiting for sync.');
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
        <div className="text-[11px] font-bold uppercase tracking-wider text-slate-600">
          Service Checklist ({items.length})
        </div>
        <ul className="space-y-1 text-xs text-slate-700">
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
      {/* Segment Tabs — full-width single-line mobile bar */}
      <div className="grid grid-cols-3 p-1 rounded-2xl bg-slate-200/80 gap-1" role="tablist" aria-label="Job categories">
        <button
          type="button"
          role="tab"
          aria-selected={segment === 'dcc'}
          onClick={() => setSegment('dcc')}
          className={`min-h-11 px-2 py-2 rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer ${
            segment === 'dcc' ? 'bg-[#0E141B] text-[#05EAF5]' : 'text-slate-700'
          }`}
        >
          {t('jobs.dccTab', { count: dccJobs.length })}
        </button>
        {hasOtherRoles && (
          <button
            type="button"
            role="tab"
            aria-selected={segment === 'special'}
            onClick={() => setSegment('special')}
            className={`min-h-11 px-2 py-2 rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer ${
              segment === 'special' ? 'bg-[#0E141B] text-[#05EAF5]' : 'text-slate-700'
            }`}
          >
            {t('jobs.specialTab', { count: otherJobs.length })}
          </button>
        )}
        <button
          type="button"
          role="tab"
          aria-selected={segment === 'solar'}
          onClick={() => setSegment('solar')}
          className={`min-h-11 px-2 py-2 rounded-xl text-xs font-bold whitespace-nowrap cursor-pointer ${
            !hasOtherRoles ? 'col-span-2' : ''
          } ${segment === 'solar' ? 'bg-[#0E141B] text-[#05EAF5]' : 'text-slate-700'}`}
        >
          Solar Visits
        </button>
      </div>

      {/* Search + Refresh */}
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
          aria-label="Refresh jobs"
          title="Refresh jobs"
          onClick={() => refetch()}
          disabled={!isOnline}
        />
      </div>

      {segment === 'solar' ? (
        <StaffSolarVisitsPanel />
      ) : isLoading ? (
        <div className="space-y-3" aria-busy="true">
          {[1, 2, 3].map((i) => <div key={i} className="h-28 rounded-2xl bg-slate-200 animate-pulse" />)}
        </div>
      ) : segment === 'dcc' ? (
        filteredDcc.length === 0 ? (
          <Card title={t('jobs.noDcc')} />
        ) : (
          <div className="space-y-3">
            {filteredDcc.map((job, idx) => {
              const vehKey = String(job.vehicleId || job.id || idx);
              const queued = queueByVehicle.get(vehKey);
              const syncFailed = queued?.syncStatus === 'sync_failed';
              const syncWaiting = Boolean(queued && !syncFailed);
              const st = String(job.status || '').toLowerCase();
              const isStopped = Boolean(job.isStopped || String(job.serviceStatus || '').toLowerCase() === 'stopped');
              const localProof = localProofByVehicle.get(vehKey);
              const proofPhotoUrl = job.photoUrl || localProof?.photoUrl || '';
              const isDone = st === 'completed' || st === 'verified' || job.completedToday || Boolean(localProof);
              const isCarMissing = st === 'car_not_available' || job.carNotAvailable || Boolean(localProof?.isNotPresent);
              const telHref = safeTelHref(job.customerPhone || job.customerNumber || job.phone);

              const badgeLabel = syncFailed
                ? 'Needs attention'
                : syncWaiting
                ? 'Pending send'
                : isStopped
                ? 'Paused'
                : isCarMissing
                ? 'Car Not Present'
                : isDone
                ? 'Saved'
                : 'Pending';

              const badgeTone = syncFailed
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

              return (
                <Card key={vehKey}>
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="text-xs font-semibold text-slate-500">
                        Stop #{job.stopOrder ?? idx + 1}
                        {job.frequency ? ` · ${job.frequency}` : ''}
                      </div>
                      <h3 className="text-base font-bold text-slate-900 truncate">{job.customerName}</h3>
                      <div className="text-xs font-semibold text-blue-700 mt-0.5">
                        {job.vehicle || 'Vehicle'}
                        {job.carMake ? ` · ${job.carMake}` : ''}
                        {job.carColor ? ` · ${job.carColor}` : ''}
                      </div>
                    </div>
                    <StatusBadge label={badgeLabel} tone={badgeTone} />
                  </div>

                  {renderStaffAddressBlock(job)}
                  {job.instructions && job.instructions !== job.parkingDetails && (
                    <p className="text-xs text-slate-500 mt-1 bg-slate-50 p-2 rounded-xl border border-slate-100">
                      {job.instructions}
                    </p>
                  )}
                  {isStopped && (
                    <div className="mt-2 p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-medium">
                      Service paused/stopped: {job.stoppedReason || 'Stopped by admin — do not clean today.'}
                    </div>
                  )}

                  {renderJobChecklist(job)}

                  {syncFailed && (
                    <div role="alert" className="mt-2.5 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 space-y-2">
                      <div className="font-semibold">
                        Update could not be saved: {queued.lastError || 'Please try again.'}
                      </div>
                      <div className="flex gap-2">
                        <Button
                          size="sm"
                          variant="secondary"
                          loading={syncing}
                          disabled={!isOnline}
                          onClick={() => retryItem(queued.clientMutationId)}
                        >
                          Try Again
                        </Button>
                        <Button
                          size="sm"
                          variant="primary"
                          icon="photo_camera"
                          onClick={() => openDccModal(job)}
                        >
                          Retake Photo
                        </Button>
                      </div>
                    </div>
                  )}

                  <div className="mt-3 flex flex-wrap gap-2">
                    <Button
                      variant={isDone || syncWaiting || isStopped ? 'secondary' : 'primary'}
                      size="md"
                      icon="photo_camera"
                      className="flex-1"
                      disabled={Boolean(syncWaiting || isDone || isStopped)}
                      onClick={() => openDccModal(job)}
                    >
                      {isStopped
                        ? 'Service Paused'
                        : syncWaiting
                        ? 'Pending Send'
                        : isDone
                        ? 'Completed'
                        : syncFailed
                        ? 'Retake & Save'
                        : 'Complete Stop'}
                    </Button>
                    {(proofPhotoUrl || job.vehiclePhotoUrl) && (
                      <Button
                        variant="secondary"
                        size="md"
                        icon="image"
                        aria-label="View car or proof photo"
                        onClick={() =>
                          setPreviewPhoto({
                            title: proofPhotoUrl ? `${job.customerName} — Proof Photo` : `${job.customerName} — Vehicle Photo`,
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
                        aria-label="Share proof to WhatsApp"
                        onClick={() =>
                          launchDccWhatsAppShare({
                            job,
                            photoUrl: proofPhotoUrl,
                            isNotPresent: isCarMissing,
                            completedAt: job.completedAt || localProof?.completedAt || null,
                          })
                        }
                      >
                        WhatsApp
                      </Button>
                    )}
                    {telHref && (
                      <a href={telHref}>
                        <Button variant="secondary" size="md" icon="call" aria-label="Call customer" />
                      </a>
                    )}
                    {(() => {
                      const navUrl = resolveStaffNavUrl(job);
                      return navUrl ? (
                        <a href={navUrl} target="_blank" rel="noopener noreferrer">
                          <Button variant="secondary" size="md" icon="directions" aria-label="Navigate to service location" />
                        </a>
                      ) : null;
                    })()}
                  </div>
                </Card>
              );
            })}
          </div>
        )
      ) : filteredOther.length === 0 ? (
        <Card title={t('jobs.noSpecial')} />
      ) : (
        <div className="space-y-3">
          {filteredOther.map((job) => {
            const jId = String(job.jobId || job.id);
            const queued = queueByJob.get(jId);
            const syncFailed = queued?.syncStatus === 'sync_failed';
            const syncWaiting = Boolean(queued && !syncFailed);
            const st = String(job.status || 'assigned').toLowerCase();
            const isFinal = st === 'completed' || st === 'verified' || st === 'cancelled' || st === 'failed';
            const telHref = safeTelHref(job.customerPhone || job.customerNumber || job.phone);

            return (
              <Card key={jId}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-xs font-semibold uppercase text-slate-500">
                      {job.serviceType || 'Service'}
                      {job.scheduledDate ? ` · ${formatIstDateDisplay(job.scheduledDate, { compact: true })}` : ''}
                    </div>
                    <h3 className="text-base font-bold text-slate-900">{job.customerName}</h3>
                    <div className="text-xs text-slate-600 mt-0.5">
                      {job.panelCount ? `${job.panelCount} Solar Panels` : job.vehicle || '—'}
                      {job.carColor ? ` · ${job.carColor}` : ''}
                    </div>
                  </div>
                  <StatusBadge
                    label={
                      syncFailed
                        ? 'Needs attention'
                        : syncWaiting
                        ? 'Pending send'
                        : st === 'enrolled'
                        ? 'Accepted'
                        : st.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase())
                    }
                    tone={
                      syncFailed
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

                {renderStaffAddressBlock(job)}
                {(job.specialInstructions || job.instructions) && (
                  <p className="text-xs text-slate-500 mt-1 bg-slate-50 p-2 rounded-xl border border-slate-100">
                    {job.specialInstructions || job.instructions}
                  </p>
                )}

                {renderJobChecklist(job)}

                {syncFailed && (
                  <div role="alert" className="mt-2.5 p-2.5 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 space-y-2">
                    <div className="font-semibold">
                      Update could not be saved: {queued.lastError || 'Please try again.'}
                    </div>
                    <div className="flex gap-2">
                      <Button
                        size="sm"
                        variant="secondary"
                        loading={syncing}
                        disabled={!isOnline}
                        onClick={() => retryItem(queued.clientMutationId)}
                      >
                        Try Again
                      </Button>
                      <Button
                        size="sm"
                        variant="primary"
                        icon="photo_camera"
                        onClick={() => openSpecialCompleteModal(job)}
                      >
                        Retake Photo
                      </Button>
                    </div>
                  </div>
                )}

                {!isFinal && !syncWaiting && (
                  <div className="mt-3 flex flex-wrap gap-2">
                    {(st === 'assigned' || st === 'pending' || st === 'scheduled') && (
                      <Button
                        variant="action"
                        size="md"
                        className="flex-1"
                        loading={busyJobId === jId}
                        disabled={!isOnline}
                        onClick={() => transitionSpecialJob(job, 'enrollSpecialJob', 'Job accepted! Tap Start Job when ready.')}
                      >
                        Accept Job
                      </Button>
                    )}
                    {st === 'enrolled' && (
                      <Button
                        variant="action"
                        size="md"
                        icon="play_arrow"
                        className="flex-1"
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
                        className="flex-1"
                        onClick={() => openSpecialCompleteModal(job)}
                      >
                        {syncFailed ? 'Retake & Complete' : 'Complete'}
                      </Button>
                    )}
                    <Button
                      variant="danger"
                      size="md"
                      icon="report_problem"
                      onClick={() => {
                        setExceptionTarget(job);
                        setExcReason('customer_unavailable');
                        setExcRemarks('');
                        setExceptionError('');
                      }}
                    >
                      Exception
                    </Button>
                    {telHref && (
                      <a href={telHref}>
                        <Button variant="secondary" size="md" icon="call" aria-label="Call customer" />
                      </a>
                    )}
                    {(() => {
                      const navUrl = resolveStaffNavUrl(job);
                      return navUrl ? (
                        <a href={navUrl} target="_blank" rel="noopener noreferrer">
                          <Button variant="secondary" size="md" icon="directions" aria-label="Navigate to service location" />
                        </a>
                      ) : null;
                    })()}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {/* Photo Preview Lightbox Dialog */}
      <Dialog
        open={Boolean(previewPhoto)}
        onClose={() => setPreviewPhoto(null)}
        title={previewPhoto?.title || 'Photo Preview'}
        footer={<Button variant="secondary" onClick={() => setPreviewPhoto(null)}>Close</Button>}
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
        title={dccTarget?.customerName || 'Capture Proof'}
        subtitle={dccTarget?.vehicle || 'Daily Car Cleaning'}
        footer={
          <>
            <Button variant="secondary" disabled={Boolean(busyJobId)} onClick={closeDccModal}>Cancel</Button>
            <Button
              type="submit"
              form="dcc-proof-form"
              variant="primary"
              loading={Boolean(busyJobId)}
              disabled={dccPhotoProcessing}
            >
              {isOnline ? 'Confirm & Save' : 'Save on Phone'}
            </Button>
          </>
        }
      >
        <form id="dcc-proof-form" onSubmit={submitDccCompletion} className="space-y-4">
          <PhotoCaptureField
            label={carNotPresent ? 'Empty Parking Proof Photo' : 'Cleaning Proof Photo'}
            required
            captureMode="environment"
            photo={dccPhoto}
            onChange={(next) => {
              setDccPhoto(next);
              if (next) setDccFormError('');
            }}
            onProcessingChange={setDccPhotoProcessing}
            emptyHint={carNotPresent ? 'Capture empty parking spot photo' : 'Take or select cleaning photo'}
          />

          <label className="flex items-center gap-2.5 p-3 rounded-xl border border-slate-200 bg-slate-50 cursor-pointer">
            <input
              type="checkbox"
              checked={carNotPresent}
              onChange={(e) => setCarNotPresent(e.target.checked)}
              className="w-4 h-4"
            />
            <span className="text-xs font-semibold text-slate-800">
              Car Not Present / Customer Unavailable
            </span>
          </label>

          {carNotPresent && (
            <Select
              label="Exception Reason"
              value={dccReason}
              onChange={(e) => setDccReason(e.target.value)}
              options={[
                { value: 'car_not_present', label: 'Car Not Present in Parking' },
                { value: 'customer_unavailable', label: 'Customer Unavailable' },
                { value: 'parking_locked', label: 'Parking Locked / No Access' },
                { value: 'reschedule_requested', label: 'Customer Requested Reschedule' },
              ]}
            />
          )}

          <Input
            label="Notes (Optional)"
            value={dccNotes}
            onChange={(e) => setDccNotes(e.target.value)}
            placeholder="Remarks for supervisor..."
          />
        </form>
      </Dialog>

      {/* Special Job Start Dialog (Optional Before Photo) */}
      <Dialog
        open={Boolean(specialStartTarget)}
        onClose={closeSpecialStartModal}
        busy={Boolean(busyJobId)}
        error={specialStartError}
        title="Start Service Job"
        subtitle={specialStartTarget?.customerName}
        footer={
          <>
            <Button variant="secondary" disabled={Boolean(busyJobId)} onClick={closeSpecialStartModal}>Cancel</Button>
            <Button
              type="submit"
              form="special-start-form"
              variant="action"
              icon="play_arrow"
              loading={Boolean(busyJobId)}
              disabled={specialBeforeProcessing}
            >
              Start Job Now
            </Button>
          </>
        }
      >
        <form id="special-start-form" onSubmit={submitSpecialStart} className="space-y-4">
          <PhotoCaptureField
            label="Before-Service Photo (Optional)"
            captureMode="environment"
            photo={specialBeforePhoto}
            onChange={(next) => {
              setSpecialBeforePhoto(next);
              if (next) setSpecialStartError('');
            }}
            onProcessingChange={setSpecialBeforeProcessing}
            emptyHint="Optionally capture condition before starting"
          />
        </form>
      </Dialog>

      {/* Special Job Complete Dialog */}
      <Dialog
        open={Boolean(specialCompleteTarget)}
        onClose={closeSpecialCompleteModal}
        busy={Boolean(busyJobId)}
        error={specialFormError}
        title="Complete Service Job"
        subtitle={specialCompleteTarget?.customerName}
        footer={
          <>
            <Button variant="secondary" disabled={Boolean(busyJobId)} onClick={closeSpecialCompleteModal}>Cancel</Button>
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
            label="After-Service Proof Photo"
            required
            captureMode="environment"
            photo={specialPhoto}
            onChange={(next) => {
              setSpecialPhoto(next);
              if (next) setSpecialFormError('');
            }}
            onProcessingChange={setSpecialPhotoProcessing}
            emptyHint="Take or select after-service photo"
          />

          {!showSecondSpecialPhoto ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              icon="add_photo_alternate"
              className="w-full"
              onClick={() => setShowSecondSpecialPhoto(true)}
            >
              Add 2nd Photo (Optional)
            </Button>
          ) : (
            <PhotoCaptureField
              label="Second After-Service Photo (Optional)"
              captureMode="environment"
              photo={specialPhoto2}
              onChange={(next) => {
                setSpecialPhoto2(next);
                if (next) setSpecialFormError('');
              }}
              onProcessingChange={setSpecialPhoto2Processing}
              emptyHint="Take or select second angle photo"
            />
          )}

          <Input
            label="Completion Notes"
            value={specialNotes}
            onChange={(e) => setSpecialNotes(e.target.value)}
            placeholder="Service remarks..."
          />
        </form>
      </Dialog>

      {/* Exception / Reschedule Request Dialog */}
      <Dialog
        open={Boolean(exceptionTarget)}
        onClose={() => !busyJobId && setExceptionTarget(null)}
        busy={Boolean(busyJobId)}
        error={exceptionError}
        title="Report Job Exception"
        subtitle={exceptionTarget?.customerName}
        footer={
          <>
            <Button variant="secondary" disabled={Boolean(busyJobId)} onClick={() => setExceptionTarget(null)}>Cancel</Button>
            <Button type="submit" form="exception-form" variant="danger" loading={Boolean(busyJobId)}>
              Submit Exception
            </Button>
          </>
        }
      >
        <form id="exception-form" onSubmit={submitException} className="space-y-4">
          <Select
            label="Reason"
            value={excReason}
            onChange={(e) => setExcReason(e.target.value)}
            options={[
              { value: 'customer_unavailable', label: 'Customer Unavailable' },
              { value: 'reschedule_requested', label: 'Reschedule Requested' },
              { value: 'vehicle_not_found', label: 'Vehicle / Asset Not Available' },
              { value: 'water_power_issue', label: 'Water / Power Unavailable' },
              { value: 'access_denied', label: 'Society / Gate Access Denied' },
            ]}
          />
          <Input
            label="Details / Preferred Reschedule Time"
            value={excRemarks}
            onChange={(e) => setExcRemarks(e.target.value)}
            placeholder="Describe issue or requested reschedule slot..."
          />
        </form>
      </Dialog>
    </div>
  );
}

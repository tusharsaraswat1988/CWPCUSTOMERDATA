import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { restStaffRequest, isNetworkOfflineError } from '../lib/apiClient';
import { formatStaffDateDisplay, formatStaffTimeDisplay } from '../lib/dateTime';
import { getFastSoftGps, getClientTelemetryMeta } from '../lib/geolocation';
import { createMutationId, loadAuthorizedSolarVisits, saveAuthorizedSolarVisits } from '../lib/offlineStore';
import { useStaffAuth } from '../lib/staffAuthContext';
import { useI18n } from '../lib/i18n';
import { useSync } from '../lib/syncEngine';
import { Button, Card, Dialog, Input, PhotoCaptureField, Select, StatusBadge, useToast } from '../components/ui';
import AssetVerificationModal from '../components/AssetVerificationModal';

/** @typedef {import('../components/ui').PreparedPhoto} PreparedPhoto */

function visitTone(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'completed') return 'success';
  if (s === 'assigned' || s === 'in_progress') return 'info';
  if (s === 'customer_unavailable' || s === 'company_missed' || s === 'rescheduled') return 'warning';
  if (s === 'cancelled') return 'danger';
  return 'neutral';
}

export default function StaffSolarVisitsPanel({ highlightVisitId = '', activeOpenJob = null }) {
  const { staff, isAuthenticated } = useStaffAuth();
  const { lang, t } = useI18n();
  const { executeOrQueue, queue, retryItem, dismissFailedItem, syncing } = useSync();
  const queryClient = useQueryClient();
  const toast = useToast();
  const staffId = staff?.staffId || null;
  /** @type {{ current: { visitId: string | null, kind: string | null, mutationId: string | null } }} */
  const attemptRef = useRef({ visitId: null, kind: null, mutationId: null });
  /** @type {[any, Function]} */
  const [completeTarget, setCompleteTarget] = useState(null);
  /** @type {[PreparedPhoto | null, Function]} */
  const [proofPhoto, setProofPhoto] = useState(null);
  const [photoProcessing, setPhotoProcessing] = useState(false);
  const [proofNotes, setProofNotes] = useState('');
  const [panelsChecked, setPanelsChecked] = useState('');
  const [inverterStatus, setInverterStatus] = useState('normal');
  const [hotspotDetected, setHotspotDetected] = useState(false);
  const [preCleanKw, setPreCleanKw] = useState('');
  const [postCleanKw, setPostCleanKw] = useState('');
  const [startingVisitId, setStartingVisitId] = useState(null);
  const [submittingComplete, setSubmittingComplete] = useState(false);
  /** @type {[{open:boolean, target:any}, Function]} */
  const [solarVerifyState, setSolarVerifyState] = useState({ open: false, target: null });
  const [verifiedSolarIds, setVerifiedSolarIds] = useState(() => new Set());
  const [panelAccessException, setPanelAccessException] = useState('');

  function needsSolarVerify(v) {
    const sid = v?.solar_installation_id;
    if (!sid || verifiedSolarIds.has(String(sid))) return false;
    const st = String(v?.solar_verification_status || '').toLowerCase();
    return Boolean(v?.solar_is_estimated) || st === 'estimated' || st === 'recheck_required';
  }

  /** @type {[any, Function]} */
  const [outcomeTarget, setOutcomeTarget] = useState(null);
  const [outcomeType, setOutcomeType] = useState('customer_unavailable');
  const [outcomeNotes, setOutcomeNotes] = useState('');
  const [submittingOutcome, setSubmittingOutcome] = useState(false);

  // Pre-sale Site Visit Survey state (D-18 safe: operational fields only)
  /** @type {[any, Function]} */
  const [surveyTarget, setSurveyTarget] = useState(null);
  const [surveyPanels, setSurveyPanels] = useState('');
  const [surveyRoof, setSurveyRoof] = useState('staircase');
  const [surveyWater, setSurveyWater] = useState(true);
  const [surveyInverter, setSurveyInverter] = useState('normal');
  const [surveyDifficulty, setSurveyDifficulty] = useState('moderate');
  const [surveyNotes, setSurveyNotes] = useState('');
  const [submittingSurvey, setSubmittingSurvey] = useState(false);

  const siteSurveysQuery = useQuery({
    queryKey: ['staffSolarSiteSurveys', staffId],
    enabled: Boolean(isAuthenticated && staffId),
    queryFn: async () => {
      const res = await restStaffRequest('/api/v1/workforce/me/solar-site-visits');
      return Array.isArray(res?.siteVisits) ? res.siteVisits : [];
    },
    staleTime: 30_000,
    retry: 1,
  });

  async function handleSurveySubmit() {
    if (!surveyTarget || submittingSurvey) return;
    const count = Number(surveyPanels || 0);
    if (!Number.isInteger(count) || count < 1) {
      toast.error('Please enter valid verified panel count.');
      return;
    }
    setSubmittingSurvey(true);
    try {
      await restStaffRequest(`/api/v1/workforce/me/solar-site-visits/${encodeURIComponent(surveyTarget.id)}/submit-survey`, {
        method: 'POST',
        body: {
          verifiedPanelCount: count,
          roofAccessType: surveyRoof,
          waterAvailable: Boolean(surveyWater),
          inverterCondition: surveyInverter,
          cleaningDifficulty: surveyDifficulty,
          surveyNotes: surveyNotes.trim() || null,
        },
      });
      toast.success('Site survey submitted! Admin panel par details bhej di gayi hain.');
      setSurveyTarget(null);
      queryClient.invalidateQueries({ queryKey: ['staffSolarSiteSurveys'] });
    } catch (/** @type {any} */ err) {
      toast.error(err?.message || 'Survey submit karne mein error aayi.');
    } finally {
      setSubmittingSurvey(false);
    }
  }

  function visitStatusLabel(status) {
    const s = String(status || 'assigned').toLowerCase();
    if (s === 'in_progress') return t('solar.statusInProgress');
    if (s === 'customer_unavailable') return t('solar.statusCustUnavailable');
    if (s === 'company_missed') return t('solar.statusMissed');
    if (s === 'assigned') return t('solar.statusAssigned');
    if (s === 'rescheduled') return t('solar.statusRescheduled');
    if (s === 'completed') return t('solar.statusCompleted');
    if (s === 'cancelled') return t('solar.statusCancelled');
    return s.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
  }

  const visitsQuery = useQuery({
    queryKey: ['staffSolarVisits', staffId],
    enabled: Boolean(isAuthenticated && staffId),
    queryFn: async () => {
      try {
        const res = await restStaffRequest('/api/v1/workforce/me/solar-visits');
        const list = Array.isArray(res?.visits) ? res.visits : [];
        if (staffId) await saveAuthorizedSolarVisits(staffId, list);
        return { visits: list, source: 'server' };
      } catch (err) {
        if (isNetworkOfflineError(err) && staffId) {
          const cached = await loadAuthorizedSolarVisits(staffId);
          if (cached) return { visits: cached, source: 'offline_cache' };
        }
        throw err;
      }
    },
    staleTime: 30_000,
    retry: 1,
  });

  useEffect(() => {
    if (!highlightVisitId) return;
    const el = document.getElementById(`solar-visit-${highlightVisitId}`);
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [highlightVisitId, visitsQuery.data]);

  const queuedByVisit = useMemo(() => {
    const map = new Map();
    for (const item of queue) {
      if ((item.kind === 'solar_visit_complete' || item.kind === 'solar_visit_outcome') && item.payload?.visitId) {
        map.set(String(item.payload.visitId), item);
      }
    }
    return map;
  }, [queue]);

  async function handleCompleteSubmit() {
    if (!completeTarget || submittingComplete || photoProcessing) return;
    if (!proofPhoto?.base64) {
      toast.error(t('jobs.photoRequiredErr'));
      return;
    }
    setSubmittingComplete(true);
    try {
      const visitId = String(completeTarget.id);
      const stableMutId =
        attemptRef.current.visitId === visitId && attemptRef.current.kind === 'solar_visit_complete' && attemptRef.current.mutationId
          ? attemptRef.current.mutationId
          : createMutationId();
      attemptRef.current = { visitId, kind: 'solar_visit_complete', mutationId: stableMutId };

      const liveGps = proofPhoto.gps?.ok ? proofPhoto.gps : null;
      const fallbackGps = liveGps ? null : await getFastSoftGps(350);
      const lat = liveGps?.latitude ?? fallbackGps?.latitude ?? null;
      const lng = liveGps?.longitude ?? fallbackGps?.longitude ?? null;
      const acc = liveGps?.accuracyMeters ?? fallbackGps?.accuracyMeters ?? null;
      const gpsCapturedAt = liveGps?.capturedAt ?? null;
      const meta = getClientTelemetryMeta();
      const payload = {
        visitId,
        latitude: lat,
        longitude: lng,
        accuracyMeters: acc,
        gpsCapturedAt,
        permissionStatus: liveGps ? 'granted' : (fallbackGps?.punchLocationStatus || 'unavailable'),
        captureSessionToken: proofPhoto.captureSessionToken || null,
        ...meta,
        completionProof: {
          photoBase64: proofPhoto.base64,
          mimeType: proofPhoto.mimeType || 'image/jpeg',
          perceptualHash: proofPhoto.perceptualHash || null,
          clientCapturedAt: proofPhoto.clientCapturedAt || new Date().toISOString(),
          notes: proofNotes.trim() || 'Solar visit completed by staff',
          clientMutationId: stableMutId,
        },
        inspection: {
          panelCountChecked: Number(panelsChecked || 1),
          cleanedPanelCount: Number(panelsChecked || 0),
          panelAccessException: panelAccessException.trim() || null,
          inverterStatus,
          hotspotDetected,
          preCleanOutputKw: preCleanKw !== '' ? Number(preCleanKw) : null,
          postCleanOutputKw: postCleanKw !== '' ? Number(postCleanKw) : null,
          notes: proofNotes.trim() || null,
        },
      };

      const outcome = await executeOrQueue({
        kind: 'solar_visit_complete',
        label: `${t('solar.visitNum', { num: completeTarget.contract_visit_number || 1 })} — ${completeTarget.customer_name || 'Site'}`,
        payload,
        clientMutationId: stableMutId,
        onlineExecutor: (mutId) =>
          restStaffRequest(`/api/v1/workforce/me/solar-visits/${encodeURIComponent(visitId)}/complete`, {
            method: 'POST',
            body: {
              latitude: payload.latitude,
              longitude: payload.longitude,
              accuracyMeters: payload.accuracyMeters,
              permissionStatus: payload.permissionStatus,
              sourcePlatform: payload.sourcePlatform,
              appVersion: payload.appVersion,
              networkType: payload.networkType,
              connectivityStatus: payload.connectivityStatus,
              completionProof: { ...payload.completionProof, clientMutationId: mutId },
              inspection: payload.inspection,
              idempotencyKey: mutId,
              clientMutationId: mutId,
            },
          }),
      });

      attemptRef.current = { visitId: null, kind: null, mutationId: null };
      const prevQueued = queuedByVisit.get(visitId);
      if (prevQueued?.syncStatus === 'sync_failed') {
        await dismissFailedItem(prevQueued.clientMutationId);
      }

      setCompleteTarget(null);
      setProofPhoto(null);
      setProofNotes('');
      setPanelAccessException('');
      setInverterStatus('normal');
      setHotspotDetected(false);
      setPreCleanKw('');
      setPostCleanKw('');
      if (outcome.syncState === 'server_confirmed') {
        toast.success(outcome.res?.idempotentReplay ? t('solar.alreadySavedToast') : t('solar.completedToast'));
        queryClient.invalidateQueries({ queryKey: ['staffSolarVisits'] });
        queryClient.invalidateQueries({ queryKey: ['staff-history'] });
      } else {
        toast.info(t('att.savedOffline'));
      }
    } catch (/** @type {any} */ err) {
      toast.error(err?.message || t('jobs.updateSaveError', { msg: 'Error' }));
    } finally {
      setSubmittingComplete(false);
    }
  }

  async function handleStartVisit(visit, { skipVerifyCheck = false } = {}) {
    if (!visit || startingVisitId) return;
    if (!skipVerifyCheck && needsSolarVerify(visit)) {
      setSolarVerifyState({ open: true, target: visit });
      return;
    }
    const visitId = String(visit.id);
    if (activeOpenJob && String(activeOpenJob.id) !== visitId) {
      toast.warning(t('jobs.closePreviousFirst', { customer: activeOpenJob.customerName }));
      return;
    }
    const localOpenVisit = (visitsQuery.data?.visits || []).find((v) => {
      const id = String(v.id || '');
      if (id === visitId) return false;
      const q = queuedByVisit.get(id);
      if (q && q.syncStatus !== 'sync_failed') return false;
      return String(v.work_status || '').toLowerCase() === 'in_progress';
    });
    if (localOpenVisit) {
      toast.warning(t('jobs.closePreviousFirst', { customer: localOpenVisit.customer_name || 'Customer' }));
      return;
    }
    setStartingVisitId(visitId);
    try {
      const gps = await getFastSoftGps(350);
      const meta = getClientTelemetryMeta();
      await restStaffRequest(`/api/v1/workforce/me/solar-visits/${encodeURIComponent(visit.id)}/start`, {
        method: 'POST',
        body: {
          latitude: gps.latitude,
          longitude: gps.longitude,
          accuracyMeters: gps.accuracyMeters,
          permissionStatus: gps.punchLocationStatus,
          ...meta,
        },
      });
      toast.success(t('solar.startedToast'));
      queryClient.invalidateQueries({ queryKey: ['staffSolarVisits'] });
    } catch (/** @type {any} */ err) {
      toast.error(err?.message || t('jobs.updateSaveError', { msg: 'Error' }));
    } finally {
      setStartingVisitId(null);
    }
  }

  async function handleOutcomeSubmit() {
    if (!outcomeTarget || submittingOutcome) return;
    setSubmittingOutcome(true);
    try {
      const visitId = String(outcomeTarget.id);
      const stableMutId =
        attemptRef.current.visitId === visitId && attemptRef.current.kind === 'solar_visit_outcome' && attemptRef.current.mutationId
          ? attemptRef.current.mutationId
          : createMutationId();
      attemptRef.current = { visitId, kind: 'solar_visit_outcome', mutationId: stableMutId };

      const gps = await getFastSoftGps(350);
      const meta = getClientTelemetryMeta();
      const payload = {
        visitId,
        outcome: outcomeType,
        notes: outcomeNotes,
        latitude: gps.latitude,
        longitude: gps.longitude,
        accuracyMeters: gps.accuracyMeters,
        permissionStatus: gps.punchLocationStatus,
        ...meta,
      };
      const outcome = await executeOrQueue({
        kind: 'solar_visit_outcome',
        label: `${t('solar.reportIssue')} — ${outcomeTarget.customer_name || 'Site'}`,
        payload,
        clientMutationId: stableMutId,
        onlineExecutor: (mutId) =>
          restStaffRequest(`/api/v1/workforce/me/solar-visits/${encodeURIComponent(visitId)}/outcome`, {
            method: 'POST',
            body: { ...payload, clientMutationId: mutId },
          }),
      });

      attemptRef.current = { visitId: null, kind: null, mutationId: null };
      setOutcomeTarget(null);
      setOutcomeNotes('');
      if (outcome.syncState === 'server_confirmed') {
        toast.success(t('solar.issueSavedToast'));
        queryClient.invalidateQueries({ queryKey: ['staffSolarVisits'] });
      } else {
        toast.info(t('att.savedOffline'));
      }
    } catch (/** @type {any} */ err) {
      toast.error(err?.message || t('jobs.updateSaveError', { msg: 'Error' }));
    } finally {
      setSubmittingOutcome(false);
    }
  }

  const visits = visitsQuery.data?.visits || [];
  const siteSurveys = siteSurveysQuery.data || [];

  const renderSiteSurveysSection = () => {
    if (siteSurveys.length === 0) return null;
    return (
      <div className="space-y-3 mb-4">
        <div className="px-1 text-xs font-semibold uppercase tracking-wide text-slate-600">
          Site Survey Visits (Pre-Quote Inspection)
        </div>
        {siteSurveys.map((sv) => {
          const isDone = sv.status !== 'assigned';
          const badgeTone = isDone ? 'success' : 'info';
          const badgeLabel =
            sv.status === 'assigned'
              ? 'Survey Pending'
              : sv.status === 'visited'
              ? 'Survey Submitted'
              : sv.status === 'quoted'
              ? 'Reviewed by Admin'
              : sv.status === 'converted'
              ? 'Booked'
              : sv.status;
          return (
            <Card
              key={`svr-${sv.id}`}
              title={sv.customer_name || 'Solar Customer'}
              subtitle={`${sv.site_label || sv.location_label || 'Solar Site'} · ${sv.request_number || 'Survey'}`}
              actions={<StatusBadge label={badgeLabel} tone={badgeTone} />}
            >
              <div className="space-y-1.5 text-xs text-slate-700">
                <div><strong>Plan:</strong> {sv.target_plan_name || 'Solar Cleaning'} · <strong>Approx Panels:</strong> {sv.requested_panel_count}</div>
                {sv.scheduled_date && (
                  <div><strong>Scheduled:</strong> {formatStaffDateDisplay(sv.scheduled_date, lang, { compact: true })}</div>
                )}
                {sv.address_text && <div><strong>Address:</strong> {sv.address_text}</div>}
                {sv.google_maps_url && (
                  <div>
                    <a href={sv.google_maps_url} target="_blank" rel="noopener noreferrer" className="min-h-12 inline-flex gap-2 items-center rounded-xl border border-slate-300 bg-slate-50 px-3 text-slate-800 font-semibold">
                      <span className="material-symbols-outlined" aria-hidden="true">directions</span>{t('solar.openMaps')}
                    </a>
                  </div>
                )}
                {sv.request_notes && <div><strong>Notes:</strong> {sv.request_notes}</div>}
                {sv.survey_submitted_at && (
                  <div className="p-2 rounded-lg bg-emerald-50 border border-emerald-200 text-emerald-900">
                    Verified: <strong>{sv.verified_panel_count}</strong> panels · {sv.cleaning_difficulty || '—'} · Water: {sv.water_available ? 'Yes' : 'No'}
                    {sv.survey_notes ? ` · “${sv.survey_notes}”` : ''}
                  </div>
                )}
                {['assigned', 'visited'].includes(sv.status) && (
                  <div className="pt-1.5">
                    <Button
                      size="sm"
                      variant={sv.status === 'assigned' ? 'primary' : 'secondary'}
                      onClick={() => {
                        setSurveyTarget(sv);
                        setSurveyPanels(String(sv.verified_panel_count || sv.requested_panel_count || 100));
                        setSurveyRoof(sv.roof_access_type || 'staircase');
                        setSurveyWater(sv.water_available !== false);
                        setSurveyInverter(sv.inverter_condition || 'normal');
                        setSurveyDifficulty(sv.cleaning_difficulty || 'moderate');
                        setSurveyNotes(sv.survey_notes || '');
                      }}
                    >
                      {sv.status === 'assigned' ? 'Submit Site Survey' : 'Update Survey'}
                    </Button>
                  </div>
                )}
              </div>
            </Card>
          );
        })}
      </div>
    );
  };

  if (visitsQuery.isLoading && siteSurveysQuery.isLoading) {
    return (
      <div className="space-y-3" aria-busy="true">
        <div className="h-28 rounded-2xl bg-slate-200 animate-pulse" />
        <div className="h-28 rounded-2xl bg-slate-100 animate-pulse" />
      </div>
    );
  }

  if (visitsQuery.isError && siteSurveys.length === 0) {
    return (
      <Card title={t('solar.title')}>
        <div role="alert" className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center justify-between gap-2">
          <span>{t('solar.loadError', { msg: visitsQuery.error?.message || t('shell.offline') })}</span>
          <Button size="sm" variant="secondary" onClick={() => visitsQuery.refetch()}>
            {t('today.retry')}
          </Button>
        </div>
      </Card>
    );
  }

  if (visits.length === 0 && siteSurveys.length === 0) {
    return <Card title={t('solar.title')}><p className="text-xs text-slate-500">{t('solar.empty')}</p></Card>;
  }

  return (
    <div className="space-y-3">
      {renderSiteSurveysSection()}
      {visitsQuery.data?.source === 'offline_cache' && (
        <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
          {t('solar.offlineBanner')}
        </div>
      )}
      {visits.map((v) => {
        const qItem = queuedByVisit.get(String(v.id));
        const isQueuedPending = Boolean(qItem && qItem.syncStatus !== 'sync_failed');
        const isSyncFailed = Boolean(qItem && qItem.syncStatus === 'sync_failed');
        const isHighlighted = Boolean(highlightVisitId && String(v.id) === String(highlightVisitId));
        const effectiveBadge = isSyncFailed
          ? { label: t('jobs.statusSyncFailed'), tone: 'danger' }
          : isQueuedPending
          ? { label: syncing ? t('shell.sending') : (qItem.syncStatus === 'waiting_sync' ? t('jobs.statusWaitingSync') : t('prof.savedOnPhone')), tone: 'warning' }
          : { label: visitStatusLabel(v.work_status), tone: visitTone(v.work_status) };
        const panelCnt = v.panel_count_snapshot || v.current_panel_count || '—';
        return (
          <div id={`solar-visit-${v.id}`} key={v.id} className={`scroll-mt-20 ${isHighlighted ? 'ring-2 ring-blue-600 rounded-2xl' : ''}`}>
            <Card
              title={v.customer_name || 'Solar Customer'}
              subtitle={`${v.site_label || v.location_label || 'Solar Site'} · ${t('solar.visitNum', { num: v.contract_visit_number || 1 })}`}
              actions={<StatusBadge label={effectiveBadge.label} tone={effectiveBadge.tone} />}
            >
              <div className="space-y-2 text-sm text-slate-700">
                <div><strong>{t('solar.contract')}</strong> {v.contract_number || '—'} · <strong>{t('solar.visitNum', { num: v.contract_visit_number || 1 })}</strong></div>
                <div>
                  <strong>{t('solar.scheduled')}</strong> {formatStaffDateDisplay(v.scheduled_date, lang, { compact: true })}
                  {v.scheduled_time ? ` · ${formatStaffTimeDisplay(v.scheduled_time, lang, { includeSeconds: false })}` : ''}
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <strong>{t('solar.installedPanels')}</strong> {panelCnt}
                  {v.kw_load ? ` · ${v.kw_load} kW` : ''}
                  {needsSolarVerify(v) && (
                    <StatusBadge label={t('av.estimatedSolarBadge')} tone="warning" />
                  )}
                  {!['completed', 'cancelled'].includes(v.work_status) && (
                    <button
                      type="button"
                      onClick={() => setSolarVerifyState({ open: true, target: v })}
                      className="text-[11px] font-medium text-sky-700 hover:underline ml-1"
                    >
                      {t('av.editCountBtn')}
                    </button>
                  )}
                </div>
                {v.address_text && <div><strong>{t('solar.address')}</strong> {v.address_text}</div>}
                {v.google_maps_url && (
                  <div>
                    <a href={v.google_maps_url} target="_blank" rel="noopener noreferrer" className="min-h-11 inline-flex items-center text-sky-700 font-medium hover:underline">
                      {t('solar.openMaps')}
                    </a>
                  </div>
                )}
                <div><strong>{t('solar.instructionsLabel')}</strong> {t('solar.instructionsText', { count: panelCnt })}</div>
                {isSyncFailed && (
                  <div role="alert" className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 space-y-2">
                    <div className="font-medium">{t('jobs.updateSaveError', { msg: t('shell.syncErrorSimple') })}</div>
                    <div className="flex gap-2">
                      <Button size="sm" variant="secondary" onClick={() => retryItem(qItem.clientMutationId)}>
                        {t('att.tryAgain')}
                      </Button>
                      <Button size="sm" variant="danger" onClick={() => dismissFailedItem(qItem.clientMutationId)}>
                        {t('att.remove')}
                      </Button>
                    </div>
                  </div>
                )}
                {!['completed', 'cancelled'].includes(v.work_status) && !isQueuedPending && (
                  <div className="flex flex-wrap gap-2 pt-2">
                    {['assigned', 'rescheduled'].includes(v.work_status) && (
                      <Button
                        size="sm"
                        variant="action"
                        className="w-full"
                        loading={startingVisitId === String(v.id)}
                        onClick={() => handleStartVisit(v)}
                      >
                        {t('solar.startVisit')}
                      </Button>
                    )}
                    <Button
                      size="sm"
                      variant={v.work_status === 'in_progress' ? 'success' : 'secondary'}
                      className={v.work_status === 'in_progress' ? 'w-full' : ''}
                      onClick={() => {
                        setCompleteTarget(v);
                        setProofPhoto(null);
                        setPanelsChecked(String(v.panel_count_snapshot || v.current_panel_count || 1));
                        setInverterStatus('normal');
                        setHotspotDetected(false);
                        setPreCleanKw('');
                        setPostCleanKw('');
                      }}
                    >
                      {t('solar.completeVisit')}
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setOutcomeTarget(v)}
                    >
                      {t('solar.reportIssue')}
                    </Button>
                  </div>
                )}
              </div>
            </Card>
          </div>
        );
      })}

      {completeTarget && (
        <Dialog
          open
          title={t('solar.completeTitle')}
          subtitle={completeTarget.customer_name || 'Solar Site'}
          busy={submittingComplete || photoProcessing}
          onClose={() => !submittingComplete && !photoProcessing && setCompleteTarget(null)}
          footer={
            <>
              <Button variant="secondary" disabled={submittingComplete} onClick={() => setCompleteTarget(null)}>{t('jobs.cancel')}</Button>
              <Button
                variant="primary"
                loading={submittingComplete}
                disabled={photoProcessing || !proofPhoto?.base64}
                onClick={handleCompleteSubmit}
              >
                {t('solar.confirmComplete')}
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <PhotoCaptureField
              label={t('solar.proofPhotoLabel')}
              required
              captureMode="environment"
              photo={proofPhoto}
              evidenceContext={completeTarget ? {
                targetType: 'solar_visit',
                targetId: String(completeTarget.id),
                evidenceType: 'solar_after',
                title: t('solar.completeTitle'),
                subtitle: completeTarget.customer_name || 'Solar Site',
              } : null}
              onChange={(next) => setProofPhoto(next)}
              onProcessingChange={setPhotoProcessing}
            />
            <Input
              label={t('solar.panelsChecked')}
              type="number"
              inputMode="numeric"
              pattern="[0-9]*"
              enterKeyHint="next"
              value={panelsChecked}
              onChange={(e) => setPanelsChecked(e.target.value)}
            />
            <div className="grid grid-cols-2 gap-3">
              <Select
                label={t('solar.inverterStatus')}
                value={inverterStatus}
                onChange={(e) => setInverterStatus(e.target.value)}
                options={[
                  { value: 'normal', label: t('solar.inverterNormal') },
                  { value: 'fault', label: t('solar.inverterFault') },
                  { value: 'offline', label: t('solar.inverterOffline') },
                  { value: 'not_applicable', label: t('solar.inverterNa') },
                ]}
              />
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 pt-5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hotspotDetected}
                  onChange={(e) => setHotspotDetected(e.target.checked)}
                />
                {t('solar.hotspotDetected')}
              </label>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Input
                label={t('solar.preCleanKw')}
                type="number"
                inputMode="decimal"
                enterKeyHint="next"
                step="0.1"
                placeholder={t('solar.optional')}
                value={preCleanKw}
                onChange={(e) => setPreCleanKw(e.target.value)}
              />
              <Input
                label={t('solar.postCleanKw')}
                type="number"
                inputMode="decimal"
                enterKeyHint="next"
                step="0.1"
                placeholder={t('solar.optional')}
                value={postCleanKw}
                onChange={(e) => setPostCleanKw(e.target.value)}
              />
            </div>
            <Input
              label={t('jobs.completionNotes')}
              placeholder={t('solar.notesPlaceholder')}
              value={proofNotes}
              onChange={(e) => setProofNotes(e.target.value)}
            />
            <Input
              label={lang === 'hi' ? 'अगर कुछ पैनल साफ नहीं हुए तो कारण लिखें' : 'Access Exception (if fewer cleaned than installed)'}
              placeholder={lang === 'hi' ? 'जैसे 2 पैनल शेड के कारण inaccessible' : 'e.g. 2 panels inaccessible — installed count stays unchanged'}
              value={panelAccessException}
              onChange={(e) => setPanelAccessException(e.target.value)}
            />
          </div>
        </Dialog>
      )}

      {outcomeTarget && (
        <Dialog
          open
          title={t('solar.issueTitle')}
          subtitle={outcomeTarget.customer_name || 'Solar Site'}
          busy={submittingOutcome}
          onClose={() => !submittingOutcome && setOutcomeTarget(null)}
          footer={
            <>
              <Button variant="secondary" disabled={submittingOutcome} onClick={() => setOutcomeTarget(null)}>{t('jobs.cancel')}</Button>
              <Button
                variant="primary"
                loading={submittingOutcome}
                onClick={handleOutcomeSubmit}
              >
                {t('solar.submitIssue')}
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <Select
              label={t('solar.issueReason')}
              value={outcomeType}
              onChange={(e) => setOutcomeType(e.target.value)}
              options={[
                { value: 'customer_unavailable', label: t('solar.issueUnavailable') },
                { value: 'company_missed', label: t('solar.issueMissed') },
              ]}
            />
            <Input
              label={t('jobs.notesOptional')}
              placeholder={t('solar.issueNotesPlaceholder')}
              value={outcomeNotes}
              onChange={(e) => setOutcomeNotes(e.target.value)}
            />
          </div>
        </Dialog>
      )}

      {surveyTarget && (
        <Dialog
          open
          title="Submit Site Survey"
          subtitle={`${surveyTarget.customer_name || 'Solar Customer'} · ${surveyTarget.request_number || ''}`}
          busy={submittingSurvey}
          onClose={() => !submittingSurvey && setSurveyTarget(null)}
          footer={
            <>
              <Button variant="secondary" disabled={submittingSurvey} onClick={() => setSurveyTarget(null)}>Cancel</Button>
              <Button variant="primary" loading={submittingSurvey} onClick={handleSurveySubmit}>
                Submit Survey
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <Input
              label="Verified Panel Count (Actual)"
              type="number"
              inputMode="numeric"
              pattern="[0-9]*"
              enterKeyHint="next"
              value={surveyPanels}
              onChange={(e) => setSurveyPanels(e.target.value)}
            />
            <div className="grid grid-cols-2 gap-3">
              <Select
                label="Roof Access"
                value={surveyRoof}
                onChange={(e) => setSurveyRoof(e.target.value)}
                options={[
                  { value: 'staircase', label: 'Staircase' },
                  { value: 'ladder', label: 'Ladder Required' },
                  { value: 'lift_and_stairs', label: 'Lift + Stairs' },
                  { value: 'shed_roof', label: 'Shed / Tin Roof' },
                ]}
              />
              <Select
                label="Cleaning Difficulty"
                value={surveyDifficulty}
                onChange={(e) => setSurveyDifficulty(e.target.value)}
                options={[
                  { value: 'easy', label: 'Easy' },
                  { value: 'moderate', label: 'Moderate' },
                  { value: 'difficult', label: 'Difficult' },
                ]}
              />
            </div>
            <div className="grid grid-cols-2 gap-3 items-center">
              <Select
                label="Inverter Condition"
                value={surveyInverter}
                onChange={(e) => setSurveyInverter(e.target.value)}
                options={[
                  { value: 'normal', label: 'Normal' },
                  { value: 'warning', label: 'Warning / Dust' },
                  { value: 'fault', label: 'Fault' },
                  { value: 'offline', label: 'Offline' },
                ]}
              />
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 pt-5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={surveyWater}
                  onChange={(e) => setSurveyWater(e.target.checked)}
                />
                Water Available
              </label>
            </div>
            <Input
              label="Survey Notes / Observations"
              placeholder="Roof height, safety, heavy dust, shade…"
              value={surveyNotes}
              onChange={(e) => setSurveyNotes(e.target.value)}
            />
          </div>
        </Dialog>
      )}
      <AssetVerificationModal
        open={solarVerifyState.open}
        mode="solar_verify"
        target={solarVerifyState.target}
        onClose={() => setSolarVerifyState({ open: false, target: null })}
        onVerified={(res) => {
          const v = solarVerifyState.target;
          if (v?.solar_installation_id) {
            setVerifiedSolarIds((prev) => new Set([...prev, String(v.solar_installation_id)]));
          }
          queryClient.invalidateQueries({ queryKey: ['staffSolarVisits'] });
          if (res?.canProceedWithWork !== false && v && ['assigned', 'rescheduled'].includes(v.work_status)) {
            handleStartVisit(v, { skipVerifyCheck: true });
          }
        }}
      />
    </div>
  );
}

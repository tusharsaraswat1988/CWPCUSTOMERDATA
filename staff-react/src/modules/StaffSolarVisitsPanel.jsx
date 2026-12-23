import React, { useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { restStaffRequest, isNetworkOfflineError } from '../lib/apiClient';
import { createMutationId, loadAuthorizedSolarVisits, saveAuthorizedSolarVisits } from '../lib/offlineStore';
import { useStaffAuth } from '../lib/staffAuthContext';
import { useSync } from '../lib/syncEngine';
import { Button, Card, Dialog, Input, PhotoCaptureField, Select, StatusBadge, useToast } from '../components/ui';

/** @typedef {import('../components/ui').PreparedPhoto} PreparedPhoto */

function visitStatusLabel(status) {
  const s = String(status || 'assigned').toLowerCase();
  if (s === 'in_progress') return 'In Progress';
  if (s === 'customer_unavailable') return 'Customer Unavailable';
  if (s === 'company_missed') return 'Missed';
  return s.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function visitTone(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'completed') return 'success';
  if (s === 'assigned' || s === 'in_progress') return 'info';
  if (s === 'customer_unavailable' || s === 'company_missed' || s === 'rescheduled') return 'warning';
  if (s === 'cancelled') return 'danger';
  return 'neutral';
}

export default function StaffSolarVisitsPanel() {
  const { staff } = useStaffAuth();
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
  const [proofNotes, setProofNotes] = useState('');
  const [panelsChecked, setPanelsChecked] = useState('');
  const [inverterStatus, setInverterStatus] = useState('normal');
  const [hotspotDetected, setHotspotDetected] = useState(false);
  const [preCleanKw, setPreCleanKw] = useState('');
  const [postCleanKw, setPostCleanKw] = useState('');
  const [startingVisitId, setStartingVisitId] = useState(null);
  const [submittingComplete, setSubmittingComplete] = useState(false);

  /** @type {[any, Function]} */
  const [outcomeTarget, setOutcomeTarget] = useState(null);
  const [outcomeType, setOutcomeType] = useState('customer_unavailable');
  const [outcomeNotes, setOutcomeNotes] = useState('');
  const [submittingOutcome, setSubmittingOutcome] = useState(false);

  const visitsQuery = useQuery({
    queryKey: ['staffSolarVisits', staffId],
    enabled: Boolean(staffId),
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
    if (!completeTarget || submittingComplete) return;
    setSubmittingComplete(true);
    try {
      const visitId = String(completeTarget.id);
      const stableMutId =
        attemptRef.current.visitId === visitId && attemptRef.current.kind === 'solar_visit_complete' && attemptRef.current.mutationId
          ? attemptRef.current.mutationId
          : createMutationId();
      attemptRef.current = { visitId, kind: 'solar_visit_complete', mutationId: stableMutId };

      const photoUrl = proofPhoto?.base64
        ? `data:${proofPhoto.mimeType || 'image/jpeg'};base64,${proofPhoto.base64}`
        : null;
      const payload = {
        visitId,
        completionProof: {
          photoUrl,
          notes: proofNotes.trim() || 'Solar visit completed by staff',
          clientMutationId: stableMutId,
        },
        inspection: {
          panelCountChecked: Number(panelsChecked || 1),
          inverterStatus,
          hotspotDetected,
          preCleanOutputKw: preCleanKw !== '' ? Number(preCleanKw) : null,
          postCleanOutputKw: postCleanKw !== '' ? Number(postCleanKw) : null,
          notes: proofNotes.trim() || null,
        },
      };

      const outcome = await executeOrQueue({
        kind: 'solar_visit_complete',
        label: `Solar Visit #${completeTarget.contract_visit_number || 1} — ${completeTarget.customer_name || 'Site'}`,
        payload,
        clientMutationId: stableMutId,
        onlineExecutor: (mutId) =>
          restStaffRequest(`/api/v1/workforce/me/solar-visits/${encodeURIComponent(visitId)}/complete`, {
            method: 'POST',
            body: {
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
      setInverterStatus('normal');
      setHotspotDetected(false);
      setPreCleanKw('');
      setPostCleanKw('');
      if (outcome.syncState === 'server_confirmed') {
        toast.success(outcome.res?.idempotentReplay ? 'Solar visit already saved.' : 'Solar visit completed!');
        queryClient.invalidateQueries({ queryKey: ['staffSolarVisits'] });
      } else {
        toast.info('Saved on phone. Will send when connected.');
      }
    } catch (/** @type {any} */ err) {
      toast.error(err?.message || 'Failed to complete solar visit.');
    } finally {
      setSubmittingComplete(false);
    }
  }

  async function handleStartVisit(visit) {
    if (!visit || startingVisitId) return;
    setStartingVisitId(String(visit.id));
    try {
      await restStaffRequest(`/api/v1/workforce/me/solar-visits/${encodeURIComponent(visit.id)}/start`, {
        method: 'POST',
        body: {},
      });
      toast.success('Solar visit started.');
      queryClient.invalidateQueries({ queryKey: ['staffSolarVisits'] });
    } catch (/** @type {any} */ err) {
      toast.error(err?.message || 'Failed to start solar visit.');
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

      const payload = {
        visitId,
        outcome: outcomeType,
        notes: outcomeNotes,
      };
      const outcome = await executeOrQueue({
        kind: 'solar_visit_outcome',
        label: `Solar Visit Issue — ${outcomeTarget.customer_name || 'Site'}`,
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
        toast.success('Solar visit update saved.');
        queryClient.invalidateQueries({ queryKey: ['staffSolarVisits'] });
      } else {
        toast.info('Saved on phone. Will send when connected.');
      }
    } catch (/** @type {any} */ err) {
      toast.error(err?.message || 'Failed to update visit outcome.');
    } finally {
      setSubmittingOutcome(false);
    }
  }

  const visits = visitsQuery.data?.visits || [];

  if (visitsQuery.isLoading) {
    return <Card title="Solar Visits"><p className="text-xs text-slate-500">Loading assigned solar visits...</p></Card>;
  }

  if (visitsQuery.isError) {
    return (
      <Card title="Solar Visits">
        <div role="alert" className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center justify-between gap-2">
          <span>Unable to load solar visits ({visitsQuery.error?.message || 'Network or server error'}).</span>
          <Button size="sm" variant="secondary" onClick={() => visitsQuery.refetch()}>
            Retry
          </Button>
        </div>
      </Card>
    );
  }

  if (visits.length === 0) {
    return <Card title="Solar Visits"><p className="text-xs text-slate-500">No solar visits assigned to you.</p></Card>;
  }

  return (
    <div className="space-y-3">
      {visitsQuery.data?.source === 'offline_cache' && (
        <div className="px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
          You are offline — showing saved solar visits. Completed work will send when connected.
        </div>
      )}
      {visits.map((v) => {
        const qItem = queuedByVisit.get(String(v.id));
        const isQueuedPending = Boolean(qItem && qItem.syncStatus !== 'sync_failed');
        const isSyncFailed = Boolean(qItem && qItem.syncStatus === 'sync_failed');
        const effectiveBadge = isSyncFailed
          ? { label: 'Needs attention', tone: 'danger' }
          : isQueuedPending
          ? { label: syncing ? 'Sending...' : (qItem.syncStatus === 'waiting_sync' ? 'Pending send' : 'Saved on phone'), tone: 'warning' }
          : { label: visitStatusLabel(v.work_status), tone: visitTone(v.work_status) };
        return (
        <Card
          key={v.id}
          title={v.customer_name || 'Solar Customer'}
          subtitle={`${v.site_label || v.location_label || 'Solar Site'} · Visit #${v.contract_visit_number || 1}`}
          actions={<StatusBadge label={effectiveBadge.label} tone={effectiveBadge.tone} />}
        >
          <div className="space-y-2 text-xs text-slate-700">
            <div><strong>Contract:</strong> {v.contract_number || '—'} · <strong>Visit #{v.contract_visit_number || 1}</strong></div>
            <div><strong>Scheduled:</strong> {String(v.scheduled_date || '').slice(0, 10)}</div>
            <div>
              <strong>Installed Panels:</strong> {v.panel_count_snapshot || v.current_panel_count || '—'}
              {v.kw_load ? ` · ${v.kw_load} kW` : ''}
            </div>
            {v.address_text && <div><strong>Address:</strong> {v.address_text}</div>}
            {v.google_maps_url && (
              <div>
                <a href={v.google_maps_url} target="_blank" rel="noopener noreferrer" className="text-sky-700 font-medium hover:underline">
                  Open Site Location in Maps →
                </a>
              </div>
            )}
            <div><strong>Instructions:</strong> Clean {v.panel_count_snapshot || v.current_panel_count || ''} panels, inspect inverter &amp; upload proof.</div>
            {isSyncFailed && (
              <div role="alert" className="p-2.5 rounded-lg bg-rose-50 border border-rose-200 text-rose-900 space-y-2">
                <div className="font-medium">Update could not be saved: {qItem.lastError || 'Please try again.'}</div>
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" onClick={() => retryItem(qItem.clientMutationId)}>
                    Try Again
                  </Button>
                  <Button size="sm" variant="danger" onClick={() => dismissFailedItem(qItem.clientMutationId)}>
                    Remove
                  </Button>
                </div>
              </div>
            )}
            {!['completed', 'cancelled'].includes(v.work_status) && !isQueuedPending && (
              <div className="flex flex-wrap gap-2 pt-2">
                {['assigned', 'rescheduled'].includes(v.work_status) && (
                  <Button
                    size="sm"
                    variant="tonal"
                    loading={startingVisitId === String(v.id)}
                    onClick={() => handleStartVisit(v)}
                  >
                    Start Job
                  </Button>
                )}
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    setCompleteTarget(v);
                    setPanelsChecked(String(v.panel_count_snapshot || v.current_panel_count || 1));
                    setInverterStatus('normal');
                    setHotspotDetected(false);
                    setPreCleanKw('');
                    setPostCleanKw('');
                  }}
                >
                  Complete Visit
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setOutcomeTarget(v)}
                >
                  Report Issue
                </Button>
              </div>
            )}
          </div>
        </Card>
        );
      })}

      {completeTarget && (
        <Dialog
          open
          title="Complete Solar Visit"
          subtitle={completeTarget.customer_name || 'Solar Site'}
          busy={submittingComplete}
          onClose={() => !submittingComplete && setCompleteTarget(null)}
          footer={
            <>
              <Button variant="secondary" disabled={submittingComplete} onClick={() => setCompleteTarget(null)}>Cancel</Button>
              <Button
                variant="primary"
                loading={submittingComplete}
                disabled={!proofNotes.trim() && !proofPhoto}
                onClick={handleCompleteSubmit}
              >
                Confirm Complete
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <PhotoCaptureField
              label="Solar Completion Proof Photo"
              required
              captureMode="environment"
              photo={proofPhoto}
              onChange={(next) => setProofPhoto(next)}
            />
            <Input
              label="Panels Cleaned / Checked"
              type="number"
              value={panelsChecked}
              onChange={(e) => setPanelsChecked(e.target.value)}
            />
            <div className="grid grid-cols-2 gap-3">
              <Select
                label="Inverter Status"
                value={inverterStatus}
                onChange={(e) => setInverterStatus(e.target.value)}
                options={[
                  { value: 'normal', label: 'Normal' },
                  { value: 'fault', label: 'Fault / Warning' },
                  { value: 'offline', label: 'Offline' },
                  { value: 'not_applicable', label: 'Not Applicable' },
                ]}
              />
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 pt-5 cursor-pointer">
                <input
                  type="checkbox"
                  checked={hotspotDetected}
                  onChange={(e) => setHotspotDetected(e.target.checked)}
                />
                Hotspot / Damage Detected
              </label>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <Input
                label="Pre-Clean Output (kW)"
                type="number"
                step="0.1"
                placeholder="Optional"
                value={preCleanKw}
                onChange={(e) => setPreCleanKw(e.target.value)}
              />
              <Input
                label="Post-Clean Output (kW)"
                type="number"
                step="0.1"
                placeholder="Optional"
                value={postCleanKw}
                onChange={(e) => setPostCleanKw(e.target.value)}
              />
            </div>
            <Input
              label="Completion Notes"
              placeholder="e.g. All panels cleaned, inverter normal"
              value={proofNotes}
              onChange={(e) => setProofNotes(e.target.value)}
            />
          </div>
        </Dialog>
      )}

      {outcomeTarget && (
        <Dialog
          open
          title="Report Solar Visit Issue"
          subtitle={outcomeTarget.customer_name || 'Solar Site'}
          busy={submittingOutcome}
          onClose={() => !submittingOutcome && setOutcomeTarget(null)}
          footer={
            <>
              <Button variant="secondary" disabled={submittingOutcome} onClick={() => setOutcomeTarget(null)}>Cancel</Button>
              <Button
                variant="primary"
                loading={submittingOutcome}
                onClick={handleOutcomeSubmit}
              >
                Submit Issue
              </Button>
            </>
          }
        >
          <div className="space-y-3">
            <Select
              label="Issue Reason"
              value={outcomeType}
              onChange={(e) => setOutcomeType(e.target.value)}
              options={[
                { value: 'customer_unavailable', label: 'Customer Unavailable' },
                { value: 'company_missed', label: 'Unable to Complete Visit' },
              ]}
            />
            <Input
              label="Notes"
              placeholder="Reason / site notes"
              value={outcomeNotes}
              onChange={(e) => setOutcomeNotes(e.target.value)}
            />
          </div>
        </Dialog>
      )}
    </div>
  );
}

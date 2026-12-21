import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { restStaffRequest } from '../lib/apiClient';
import { Button, Card, Dialog, Input, PhotoCaptureField, StatusBadge, useToast } from '../components/ui';

/** @typedef {import('../components/ui').PreparedPhoto} PreparedPhoto */

function visitTone(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'completed') return 'success';
  if (s === 'assigned' || s === 'in_progress') return 'info';
  if (s === 'customer_unavailable' || s === 'company_missed' || s === 'rescheduled') return 'warning';
  if (s === 'cancelled') return 'danger';
  return 'neutral';
}

export default function StaffSolarVisitsPanel() {
  const queryClient = useQueryClient();
  const toast = useToast();
  /** @type {[any, Function]} */
  const [completeTarget, setCompleteTarget] = useState(null);
  /** @type {[PreparedPhoto | null, Function]} */
  const [proofPhoto, setProofPhoto] = useState(null);
  const [proofNotes, setProofNotes] = useState('');
  const [panelsChecked, setPanelsChecked] = useState('');
  const [submittingComplete, setSubmittingComplete] = useState(false);

  /** @type {[any, Function]} */
  const [outcomeTarget, setOutcomeTarget] = useState(null);
  const [outcomeType, setOutcomeType] = useState('customer_unavailable');
  const [outcomeNotes, setOutcomeNotes] = useState('');
  const [submittingOutcome, setSubmittingOutcome] = useState(false);

  const visitsQuery = useQuery({
    queryKey: ['staffSolarVisits'],
    queryFn: () => restStaffRequest('/api/v1/workforce/me/solar-visits'),
    staleTime: 30_000,
    retry: 1,
  });

  async function handleCompleteSubmit() {
    if (!completeTarget) return;
    setSubmittingComplete(true);
    try {
      await restStaffRequest(`/api/v1/workforce/me/solar-visits/${encodeURIComponent(completeTarget.id)}/complete`, {
        method: 'POST',
        body: {
          completionProof: {
            photoUrl: proofPhoto?.base64
              ? `data:${proofPhoto.mimeType || 'image/jpeg'};base64,${proofPhoto.base64}`
              : (proofPhoto?.previewUrl || null),
            notes: proofNotes.trim() || 'Solar visit completed by staff',
          },
          inspection: {
            panelCountChecked: Number(panelsChecked || 1),
            notes: proofNotes.trim() || null,
          },
        },
      });
      toast.success('Solar visit completed.');
      setCompleteTarget(null);
      setProofPhoto(null);
      setProofNotes('');
      queryClient.invalidateQueries({ queryKey: ['staffSolarVisits'] });
    } catch (err) {
      toast.error(err?.message || 'Failed to complete solar visit.');
    } finally {
      setSubmittingComplete(false);
    }
  }

  async function handleOutcomeSubmit() {
    if (!outcomeTarget) return;
    setSubmittingOutcome(true);
    try {
      await restStaffRequest(`/api/v1/workforce/me/solar-visits/${encodeURIComponent(outcomeTarget.id)}/outcome`, {
        method: 'POST',
        body: { outcome: outcomeType, notes: outcomeNotes },
      });
      toast.success('Solar visit outcome recorded.');
      setOutcomeTarget(null);
      setOutcomeNotes('');
      queryClient.invalidateQueries({ queryKey: ['staffSolarVisits'] });
    } catch (err) {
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
      {visits.map((v) => (
        <Card
          key={v.id}
          title={v.customer_name || 'Solar Customer'}
          subtitle={`${v.site_label || v.location_label || 'Solar Site'} · Visit #${v.contract_visit_number || 1}`}
          actions={<StatusBadge label={String(v.work_status || 'assigned')} tone={visitTone(v.work_status)} />}
        >
          <div className="space-y-2 text-xs text-slate-700">
            <div><strong>Scheduled:</strong> {String(v.scheduled_date || '').slice(0, 10)}</div>
            <div><strong>Installed Panels:</strong> {v.panel_count_snapshot || v.current_panel_count || '—'}</div>
            {v.address_text && <div><strong>Address:</strong> {v.address_text}</div>}
            <div><strong>Instructions:</strong> Clean {v.panel_count_snapshot || v.current_panel_count || ''} panels, inspect inverter &amp; upload proof.</div>
            {!['completed', 'cancelled'].includes(v.work_status) && (
              <div className="flex gap-2 pt-2">
                <Button
                  size="sm"
                  variant="primary"
                  onClick={() => {
                    setCompleteTarget(v);
                    setPanelsChecked(String(v.panel_count_snapshot || v.current_panel_count || 1));
                  }}
                >
                  Complete Visit
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setOutcomeTarget(v)}
                >
                  Report Issue
                </Button>
              </div>
            )}
          </div>
        </Card>
      ))}

      {completeTarget && (
        <Dialog
          open
          title="Complete Solar Visit"
          onClose={() => setCompleteTarget(null)}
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
            <Input
              label="Completion Proof / Notes"
              placeholder="e.g. All panels cleaned, inverter normal"
              value={proofNotes}
              onChange={(e) => setProofNotes(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setCompleteTarget(null)}>Cancel</Button>
              <Button
                variant="primary"
                loading={submittingComplete}
                disabled={!proofNotes.trim() && !proofPhoto}
                onClick={handleCompleteSubmit}
              >
                Confirm Complete
              </Button>
            </div>
          </div>
        </Dialog>
      )}

      {outcomeTarget && (
        <Dialog
          open
          title="Report Solar Visit Outcome"
          onClose={() => setOutcomeTarget(null)}
        >
          <div className="space-y-3">
            <select
              aria-label="Outcome"
              value={outcomeType}
              onChange={(e) => setOutcomeType(e.target.value)}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
            >
              <option value="customer_unavailable">Customer Unavailable</option>
              <option value="company_missed">Operational / Company Missed</option>
            </select>
            <Input
              label="Notes"
              placeholder="Reason / site notes"
              value={outcomeNotes}
              onChange={(e) => setOutcomeNotes(e.target.value)}
            />
            <div className="flex justify-end gap-2">
              <Button variant="outline" onClick={() => setOutcomeTarget(null)}>Cancel</Button>
              <Button
                variant="primary"
                loading={submittingOutcome}
                onClick={handleOutcomeSubmit}
              >
                Submit Outcome
              </Button>
            </div>
          </div>
        </Dialog>
      )}
    </div>
  );
}

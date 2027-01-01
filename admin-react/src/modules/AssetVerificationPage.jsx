import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  AppIcon,
  Button,
  Card,
  Dialog,
  Input,
  StatusBadge,
  Tabs,
  Textarea,
  useToast,
} from '../components/ui';
import { formatCurrency, restRequest } from '../lib/apiClient';
import { formatIstDateTime } from '../lib/dateTime';

const STATUS_META = {
  pending_review: { label: 'Pending Review', tone: 'warning' },
  conflict_review: { label: 'Conflict Review', tone: 'danger' },
  approved: { label: 'Approved', tone: 'success' },
  corrected_and_approved: { label: 'Corrected & Approved', tone: 'success' },
  rejected: { label: 'Rejected', tone: 'danger' },
  recheck_requested: { label: 'Recheck Requested', tone: 'info' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

const KIND_LABELS = {
  pending_plate_capture: 'Pending Plate Capture',
  plate_unavailable_exception: 'Plate Unavailable / Unreadable',
  plate_correction: 'Plate Correction Proposal',
  solar_count_confirm: 'Solar Count Confirmed',
  solar_count_change: 'Solar Panel Count Change',
  solar_recheck: 'Solar Recheck Submission',
};

const FINANCE_META = {
  none: null,
  no_change: { label: 'No Bill Change', tone: 'neutral' },
  bill_created: { label: 'Final Bill Issued', tone: 'success' },
  debit_note_created: { label: 'Debit Note Issued', tone: 'warning' },
  credit_note_created: { label: 'Credit Note Issued', tone: 'info' },
  customer_credit_created: { label: 'Customer Credit Created', tone: 'info' },
  contract_amendment_proposed: { label: 'AMC Amendment Proposed', tone: 'warning' },
  contract_amendment_applied: { label: 'AMC Amendment Applied', tone: 'success' },
  pending_finance_review: { label: 'Pending Finance Review', tone: 'warning' },
};

const ACK_META = {
  not_required: null,
  pending: { label: 'Customer Ack Pending', tone: 'warning' },
  accepted: { label: 'Customer Accepted', tone: 'success' },
  refused: { label: 'Customer Refused', tone: 'danger' },
  disputed: { label: 'Pricing Disputed', tone: 'danger' },
};

export default function AssetVerificationPage() {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [tab, setTab] = useState('open');
  const [search, setSearch] = useState('');
  const [previewUrl, setPreviewUrl] = useState('');
  const [reviewTarget, setReviewTarget] = useState(null);
  const [reviewDecision, setReviewDecision] = useState('approve');
  const [correctedReg, setCorrectedReg] = useState('');
  const [correctedPanels, setCorrectedPanels] = useState('');
  const [reviewReason, setReviewReason] = useState('');
  const [flagTarget, setFlagTarget] = useState(null);
  const [flagReason, setFlagReason] = useState('');

  const summaryQuery = useQuery({
    queryKey: ['asset-verifications', 'summary'],
    queryFn: () => restRequest('/api/v1/asset-verifications/summary'),
    refetchInterval: 30_000,
  });

  const queueQuery = useQuery({
    queryKey: ['asset-verifications', 'list', tab, search],
    enabled: tab !== 'legacy',
    queryFn: () => {
      const sp = new URLSearchParams();
      if (tab === 'open') sp.set('status', 'open');
      else if (tab === 'vehicle') { sp.set('status', 'open'); sp.set('assetType', 'vehicle'); }
      else if (tab === 'solar') { sp.set('status', 'open'); sp.set('assetType', 'solar'); }
      else if (tab === 'conflicts') sp.set('status', 'conflict_review');
      if (search.trim()) sp.set('search', search.trim());
      return restRequest(`/api/v1/asset-verifications?${sp.toString()}`);
    },
  });

  const legacyQuery = useQuery({
    queryKey: ['asset-verifications', 'legacy'],
    enabled: tab === 'legacy',
    queryFn: () => restRequest('/api/v1/asset-verifications/reconciliation/vehicles'),
  });

  const reviewMutation = useMutation({
    mutationFn: ({ id, body }) =>
      restRequest(`/api/v1/asset-verifications/${encodeURIComponent(id)}/review`, {
        method: 'POST',
        body,
      }),
    onSuccess: (res) => {
      const fNote = res?.request?.finance_note ? ` — ${res.request.finance_note}` : '';
      toast.success(`Verification updated${fNote}`);
      setReviewTarget(null);
      setReviewReason('');
      setCorrectedReg('');
      setCorrectedPanels('');
      queryClient.invalidateQueries({ queryKey: ['asset-verifications'] });
      queryClient.invalidateQueries({ queryKey: ['bookings'] });
      queryClient.invalidateQueries({ queryKey: ['customers'] });
      queryClient.invalidateQueries({ queryKey: ['customer-profile'] });
      queryClient.invalidateQueries({ queryKey: ['finance'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to review request.'),
  });

  const applyAmendMutation = useMutation({
    mutationFn: ({ contractId, amendmentId }) =>
      restRequest(`/api/v1/asset-verifications/contracts/${encodeURIComponent(contractId)}/amendment-apply`, {
        method: 'POST',
        body: { amendmentId },
      }),
    onSuccess: () => {
      toast.success('Solar AMC amendment applied cleanly.');
      queryClient.invalidateQueries({ queryKey: ['asset-verifications'] });
      queryClient.invalidateQueries({ queryKey: ['solarContracts'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to apply amendment.'),
  });

  const flagMutation = useMutation({
    mutationFn: ({ assetType, assetId, reason }) =>
      restRequest(`/api/v1/asset-verifications/assets/${assetType}/${encodeURIComponent(assetId)}/flag-recheck`, {
        method: 'POST',
        body: { reason },
      }),
    onSuccess: () => {
      toast.success('Asset flagged for on-site re-verification at the next assigned job.');
      setFlagTarget(null);
      setFlagReason('');
      queryClient.invalidateQueries({ queryKey: ['asset-verifications'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to flag asset.'),
  });

  const summary = summaryQuery.data?.summary || {};
  const requests = queueQuery.data?.requests || [];
  const legacyReport = legacyQuery.data || { summary: {}, candidates: [] };

  const openReview = (reqItem, decision) => {
    setReviewTarget(reqItem);
    setReviewDecision(decision);
    setCorrectedReg(reqItem.proposed_value_json?.registrationNo || reqItem.current_registration_no || '');
    setCorrectedPanels(
      reqItem.proposed_value_json?.panelCount != null
        ? String(reqItem.proposed_value_json.panelCount)
        : String(reqItem.current_panel_count || '')
    );
    setReviewReason('');
  };

  const submitReview = (e) => {
    e.preventDefault();
    if (!reviewTarget) return;
    if (['reject', 'recheck'].includes(reviewDecision) && !reviewReason.trim()) {
      toast.error('Please enter a reason for rejecting or requesting a recheck.');
      return;
    }
    reviewMutation.mutate({
      id: reviewTarget.id,
      body: {
        decision: reviewDecision,
        expectedRevision: reviewTarget.revision,
        reviewReason: reviewReason.trim() || undefined,
        correctedRegistrationNo:
          reviewTarget.asset_type === 'vehicle' && reviewDecision === 'correct_and_approve'
            ? correctedReg.trim()
            : undefined,
        correctedPanelCount:
          reviewTarget.asset_type === 'solar' && reviewDecision === 'correct_and_approve'
            ? Number(correctedPanels)
            : undefined,
      },
    });
  };

  const tabs = useMemo(
    () => [
      { id: 'open', label: 'Open Queue', count: (summary.pending_review || 0) + (summary.conflict_review || 0), icon: 'fact_check' },
      { id: 'vehicle', label: 'Vehicles', count: summary.vehicle_pending || 0, icon: 'directions_car' },
      { id: 'solar', label: 'Solar Panels', count: summary.solar_pending || 0, icon: 'solar_power' },
      { id: 'conflicts', label: 'Conflicts', count: summary.conflict_review || 0, icon: 'warning' },
      { id: 'all', label: 'History', icon: 'history' },
      { id: 'legacy', label: 'Legacy Vehicle Audit', icon: 'troubleshoot' },
    ],
    [summary]
  );

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        {[
          { label: 'Pending Review', value: summary.pending_review ?? 0, tone: 'text-amber-700', icon: 'hourglass_top' },
          { label: 'Conflicts', value: summary.conflict_review ?? 0, tone: 'text-rose-700', icon: 'warning' },
          { label: 'Pending Plates', value: summary.pendingVehiclesTotal ?? 0, tone: 'text-sky-700', icon: 'directions_car' },
          { label: 'Estimated Solar', value: summary.estimatedSolarTotal ?? 0, tone: 'text-teal-700', icon: 'solar_power' },
          { label: 'Approved Total', value: summary.approved ?? 0, tone: 'text-emerald-700', icon: 'verified' },
        ].map((kpi) => (
          <div key={kpi.label} className="rounded-xl border border-slate-200 bg-white px-3.5 py-3 flex items-center justify-between gap-2">
            <div>
              <p className="text-[11px] font-medium text-slate-500">{kpi.label}</p>
              <p className={`text-xl font-bold tabular-nums ${kpi.tone}`}>{kpi.value}</p>
            </div>
            <AppIcon name={kpi.icon} size={22} className="text-slate-400" />
          </div>
        ))}
      </div>

      <Card
        title="Asset Verification Queue"
        subtitle="Review on-site vehicle registration captures, plate exceptions, duplicate conflicts, and solar panel count changes."
        actions={
          <Button
            size="sm"
            variant="secondary"
            icon="refresh"
            onClick={() => queryClient.invalidateQueries({ queryKey: ['asset-verifications'] })}
          >
            Refresh
          </Button>
        }
      >
        <div className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Tabs tabs={tabs} activeTab={tab} onChange={setTab} />
            {tab !== 'legacy' && (
              <div className="w-full sm:w-64">
                <Input
                  placeholder="Search customer, plate, ref…"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                />
              </div>
            )}
          </div>

          {tab === 'legacy' ? (
            <div className="space-y-3">
              {legacyQuery.isLoading ? (
                <p className="text-xs text-slate-500 py-6 text-center">Auditing vehicle records…</p>
              ) : (
                <>
                  <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-7 gap-2 text-xs">
                    {[
                      ['Total Active', legacyReport.summary?.total || 0],
                      ['Pending Plate', legacyReport.summary?.pendingRegistration || 0],
                      ['Std Indian', legacyReport.summary?.validIndian || 0],
                      ['BH Series', legacyReport.summary?.validBh || 0],
                      ['Non-Std Format', legacyReport.summary?.uncommonOrSuspicious || 0],
                      ['No Digits', legacyReport.summary?.alphaOnlyModelLike || 0],
                      ['Duplicate Norm', `${legacyReport.summary?.duplicateNormalized || 0} (${legacyReport.summary?.duplicateNormalizedGroups ?? 0} grp)`],
                    ].map(([k, v]) => (
                      <div key={k} className="rounded-lg bg-slate-50 border border-slate-200 p-2">
                        <div className="text-[10px] text-slate-500">{k}</div>
                        <div className="text-sm font-bold text-slate-900 tabular-nums">{v}</div>
                      </div>
                    ))}
                  </div>

                  {legacyReport.candidates.length === 0 ? (
                    <p className="text-xs text-slate-500 py-6 text-center">No flagged legacy vehicles found.</p>
                  ) : (
                    <div className="overflow-x-auto border border-slate-200 rounded-xl">
                      <table className="w-full text-xs text-left">
                        <thead className="bg-slate-50 text-slate-600 border-b border-slate-200">
                          <tr>
                            <th className="py-2 px-3">Customer</th>
                            <th className="py-2 px-3">Current Plate / Raw</th>
                            <th className="py-2 px-3">Vehicle</th>
                            <th className="py-2 px-3">Flags</th>
                            <th className="py-2 px-3">Status</th>
                            <th className="py-2 px-3 text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-100">
                          {legacyReport.candidates.slice(0, 100).map((cand) => (
                            <tr key={cand.id} className="hover:bg-slate-50/70">
                              <td className="py-2 px-3 font-medium text-slate-900">
                                {cand.customerName}
                                {cand.customerCode && <span className="text-slate-400 ml-1">({cand.customerCode})</span>}
                              </td>
                              <td className="py-2 px-3 font-mono text-[11px]">
                                {cand.registrationNo || <span className="text-amber-700 italic">NULL (Pending)</span>}
                                {cand.legacyRawRegistration && (
                                  <div className="text-[10px] text-slate-400">Raw: {cand.legacyRawRegistration}</div>
                                )}
                              </td>
                              <td className="py-2 px-3 text-slate-700">{[cand.carModel, cand.carColor].filter(Boolean).join(' · ') || '—'}</td>
                              <td className="py-2 px-3">
                                <div className="flex flex-wrap gap-1">
                                  {cand.flags.map((f) => (
                                    <StatusBadge key={f} label={f.replace(/_/g, ' ')} tone={f === 'pending_registration' ? 'warning' : 'neutral'} />
                                  ))}
                                </div>
                              </td>
                              <td className="py-2 px-3">{cand.verificationStatus}</td>
                              <td className="py-2 px-3 text-right">
                                <Button
                                  size="xs"
                                  variant="secondary"
                                  onClick={() => { setFlagTarget({ assetType: 'vehicle', id: cand.id, label: cand.registrationNo || cand.carModel || 'Vehicle' }); setFlagReason('Legacy format review — verify number plate on site'); }}
                                >
                                  Flag Recheck
                                </Button>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </>
              )}
            </div>
          ) : queueQuery.isLoading ? (
            <p className="text-xs text-slate-500 py-8 text-center">Loading verification queue…</p>
          ) : requests.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 p-8 text-center text-xs text-slate-500">
              No asset verification requests match this view.
            </div>
          ) : (
            <div className="space-y-3">
              {requests.map((item) => {
                const st = STATUS_META[item.status] || { label: item.status, tone: 'neutral' };
                const fin = FINANCE_META[item.finance_action_status];
                const ack = ACK_META[item.customer_ack_status];
                const isOpen = ['pending_review', 'conflict_review'].includes(item.status);
                const isSolar = item.asset_type === 'solar';
                const oldVal = isSolar
                  ? `${item.old_value_json?.panelCount ?? item.current_panel_count ?? '—'} panels`
                  : (item.old_value_json?.registrationNo || 'Number Plate Pending');
                const propVal = isSolar
                  ? `${item.proposed_value_json?.panelCount ?? '—'} panels`
                  : (item.proposed_value_json?.registrationNo || `Exception: ${String(item.exception_code || 'unavailable').replace(/_/g, ' ')}`);
                const panelDelta = isSolar && item.proposed_value_json?.panelCount != null && item.old_value_json?.panelCount != null
                  ? Number(item.proposed_value_json.panelCount) - Number(item.old_value_json.panelCount)
                  : null;
                const amendPending = item.amendment_id && item.amendment_after_snapshot?.status !== 'applied';

                return (
                  <div
                    key={item.id}
                    className="rounded-xl border border-slate-200 bg-white p-4 space-y-3 hover:border-slate-300 transition-colors"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <AppIcon name={isSolar ? 'solar_power' : 'directions_car'} size={18} className={isSolar ? 'text-teal-700' : 'text-sky-700'} />
                          <span className="text-sm font-semibold text-slate-900">{item.customer_name}</span>
                          <span className="text-xs text-slate-400 font-mono">{item.request_number}</span>
                          <StatusBadge label={st.label} tone={st.tone} />
                          {fin && <StatusBadge label={fin.label} tone={fin.tone} />}
                          {ack && <StatusBadge label={ack.label} tone={ack.tone} />}
                        </div>
                        <p className="text-xs text-slate-600">
                          {KIND_LABELS[item.request_kind] || item.request_kind}
                          {' · '}
                          {isSolar
                            ? (item.site_label || item.location_label || 'Solar Installation')
                            : ([item.car_model, item.car_color].filter(Boolean).join(' ') || 'Vehicle')}
                          {item.location_label ? ` · ${item.location_label}` : ''}
                          {item.contract_number ? ` · Contract ${item.contract_number}` : ''}
                        </p>
                      </div>
                      <div className="text-[11px] text-slate-500 text-right">
                        <div>By <strong>{item.staff_name || item.submitted_by}</strong></div>
                        <div>{formatIstDateTime(item.submitted_at)}</div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
                      <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                        <div className="text-[10px] uppercase tracking-wider text-slate-500">Previous Value</div>
                        <div className="font-semibold text-slate-800 mt-0.5">{oldVal}</div>
                      </div>
                      <div className="rounded-lg bg-sky-50 border border-sky-200 p-2.5">
                        <div className="text-[10px] uppercase tracking-wider text-sky-700">Proposed / Observed</div>
                        <div className="font-semibold text-sky-950 mt-0.5">
                          {propVal}
                          {panelDelta !== null && panelDelta !== 0 && (
                            <span className={`ml-2 text-[11px] font-bold ${panelDelta > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                              ({panelDelta > 0 ? `+${panelDelta}` : panelDelta})
                            </span>
                          )}
                        </div>
                      </div>
                      {isSolar ? (
                        <div className="rounded-lg bg-teal-50/70 border border-teal-200 p-2.5">
                          <div className="text-[10px] uppercase tracking-wider text-teal-700">Commercial Impact (Server Calc)</div>
                          {item.requires_negotiated_quote ? (
                            <div className="font-semibold text-amber-800 mt-0.5">Negotiated Quote Required</div>
                          ) : (
                            <div className="mt-0.5 flex flex-wrap items-center gap-2">
                              <span>Orig: <strong>{item.original_quote_amount != null ? formatCurrency(item.original_quote_amount) : '—'}</strong></span>
                              <span>→</span>
                              <span>Rev: <strong>{item.revised_quote_amount != null ? formatCurrency(item.revised_quote_amount) : '—'}</strong></span>
                              {item.price_delta != null && Number(item.price_delta) !== 0 && (
                                <span className={`font-bold ${Number(item.price_delta) > 0 ? 'text-amber-700' : 'text-emerald-700'}`}>
                                  ({Number(item.price_delta) > 0 ? '+' : ''}{formatCurrency(item.price_delta)})
                                </span>
                              )}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="rounded-lg bg-slate-50 border border-slate-200 p-2.5">
                          <div className="text-[10px] uppercase tracking-wider text-slate-500">Conflict / Details</div>
                          <div className="font-medium text-slate-800 mt-0.5">
                            {item.conflict_scope === 'other_customer'
                              ? `Matches another customer's vehicle (${item.conflict_customer_name || 'Other customer'})`
                              : item.conflict_scope === 'same_customer'
                              ? 'Duplicate registration on this customer'
                              : (item.exception_code ? item.exception_code.replace(/_/g, ' ') : 'Ready for approval')}
                          </div>
                        </div>
                      )}
                    </div>

                    {(item.reason || item.finance_note || item.review_reason) && (
                      <div className="text-xs space-y-1 text-slate-700">
                        {item.reason && <div><strong>Reason:</strong> {item.reason}</div>}
                        {item.customer_ack_notes && <div><strong>Customer Ack Note:</strong> {item.customer_ack_notes}</div>}
                        {item.finance_note && (
                          <div className="text-teal-900 bg-teal-50 border border-teal-200 rounded-lg px-2.5 py-1.5">
                            <strong>Finance:</strong> {item.finance_note}
                            {item.finance_document_number ? ` (Doc: ${item.finance_document_number})` : ''}
                          </div>
                        )}
                        {item.review_reason && <div><strong>Review Note:</strong> {item.review_reason}</div>}
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-100">
                      <div>
                        {item.evidence_url ? (
                          <Button size="xs" variant="secondary" icon="image" onClick={() => setPreviewUrl(item.evidence_url)}>
                            View Evidence Photo
                          </Button>
                        ) : (
                          <span className="text-[11px] text-slate-400">No photo attached</span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {isOpen && (
                          <>
                            <Button size="xs" variant="primary" icon="check" onClick={() => openReview(item, 'approve')}>
                              Approve
                            </Button>
                            <Button size="xs" variant="secondary" icon="edit" onClick={() => openReview(item, 'correct_and_approve')}>
                              Correct &amp; Approve
                            </Button>
                            <Button size="xs" variant="secondary" icon="replay" onClick={() => openReview(item, 'recheck')}>
                              Recheck
                            </Button>
                            <Button size="xs" variant="danger" icon="close" onClick={() => openReview(item, 'reject')}>
                              Reject
                            </Button>
                          </>
                        )}
                        {amendPending && (
                          <Button
                            size="xs"
                            variant="primary"
                            icon="gavel"
                            loading={applyAmendMutation.isPending}
                            onClick={() => applyAmendMutation.mutate({ contractId: item.contract_id, amendmentId: item.amendment_id })}
                          >
                            Apply AMC Amendment
                          </Button>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </Card>

      <Dialog
        open={Boolean(previewUrl)}
        onClose={() => setPreviewUrl('')}
        title="Evidence Photo"
        size="md"
        footer={<Button variant="secondary" onClick={() => setPreviewUrl('')}>Close</Button>}
      >
        {previewUrl && (
          <img src={previewUrl} alt="Asset verification evidence" className="w-full max-h-[65vh] object-contain rounded-xl border border-slate-200 bg-slate-50" />
        )}
      </Dialog>

      <Dialog
        open={Boolean(reviewTarget)}
        onClose={() => !reviewMutation.isPending && setReviewTarget(null)}
        title={
          reviewDecision === 'approve'
            ? 'Approve Verification'
            : reviewDecision === 'correct_and_approve'
            ? 'Correct & Approve'
            : reviewDecision === 'recheck'
            ? 'Request On-Site Recheck'
            : 'Reject Verification'
        }
        subtitle={reviewTarget ? `${reviewTarget.customer_name} · ${reviewTarget.request_number}` : ''}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setReviewTarget(null)} disabled={reviewMutation.isPending}>Cancel</Button>
            <Button
              type="submit"
              form="av-review-form"
              variant={reviewDecision === 'reject' ? 'danger' : 'primary'}
              loading={reviewMutation.isPending}
            >
              Confirm Decision
            </Button>
          </>
        }
      >
        <form id="av-review-form" onSubmit={submitReview} className="space-y-3">
          {reviewDecision === 'correct_and_approve' && reviewTarget?.asset_type === 'vehicle' && (
            <Input
              label="Corrected Registration Number"
              required
              value={correctedReg}
              onChange={(e) => setCorrectedReg(e.target.value)}
              placeholder="e.g. UP32AB1234"
            />
          )}
          {reviewDecision === 'correct_and_approve' && reviewTarget?.asset_type === 'solar' && (
            <Input
              label="Approved Panel Count"
              type="number"
              min="1"
              required
              value={correctedPanels}
              onChange={(e) => setCorrectedPanels(e.target.value)}
            />
          )}
          <Textarea
            label={['reject', 'recheck'].includes(reviewDecision) ? 'Reason (required)' : 'Review Note (optional)'}
            required={['reject', 'recheck'].includes(reviewDecision)}
            rows={3}
            value={reviewReason}
            onChange={(e) => setReviewReason(e.target.value)}
            placeholder="Record decision rationale for audit trail…"
          />
        </form>
      </Dialog>

      <Dialog
        open={Boolean(flagTarget)}
        onClose={() => !flagMutation.isPending && setFlagTarget(null)}
        title="Flag Asset for Recheck"
        subtitle={flagTarget?.label || ''}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setFlagTarget(null)}>Cancel</Button>
            <Button
              loading={flagMutation.isPending}
              onClick={() => flagTarget && flagMutation.mutate({ assetType: flagTarget.assetType, assetId: flagTarget.id, reason: flagReason })}
            >
              Flag for Next Job
            </Button>
          </>
        }
      >
        <Textarea
          label="Recheck Reason"
          rows={3}
          value={flagReason}
          onChange={(e) => setFlagReason(e.target.value)}
          placeholder="Staff will be prompted to verify on the next assigned job…"
        />
      </Dialog>
    </div>
  );
}

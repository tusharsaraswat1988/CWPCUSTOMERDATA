import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, ConfirmDialog, Dialog, StatusBadge, statusToneFor, useToast } from '../components/ui';
import { formatCurrency, restRequest } from '../lib/apiClient';
import { formatSolarPanelsLabel, resolveSolarPanelInfo } from '../lib/serviceClassification';

function formatPricingModelLabel(model) {
  if (model === 'discount_from_onetime') return 'Standard One-Time − AMC Discount';
  if (model === 'negotiated_fixed') return 'Negotiated Fixed Contract';
  if (model === 'annual_panel') return 'Annual Panel Rate';
  if (model === 'per_visit_panel') return 'Per-Visit Panel Rate';
  return model ? String(model).replace(/_/g, ' ') : 'Standard';
}

function formatVisitStatusLabel(status) {
  const s = String(status || 'unassigned').toLowerCase();
  if (s === 'unassigned') return 'Unassigned';
  if (s === 'assigned') return 'Assigned';
  if (s === 'in_progress') return 'In Progress';
  if (s === 'rescheduled') return 'Rescheduled';
  if (s === 'customer_unavailable') return 'Customer Unavailable';
  if (s === 'company_missed') return 'Company Missed';
  if (s === 'completed') return 'Completed';
  if (s === 'cancelled') return 'Cancelled';
  return s.replace(/_/g, ' ').replace(/\b\w/g, (ch) => ch.toUpperCase());
}

function siteVisitTone(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'converted' || s === 'quoted') return 'success';
  if (s === 'visited') return 'info';
  if (s === 'assigned') return 'warning';
  if (s === 'cancelled') return 'danger';
  return 'neutral';
}

function siteVisitStatusLabel(status) {
  const s = String(status || 'requested').toLowerCase();
  if (s === 'requested') return 'Requested';
  if (s === 'assigned') return 'Staff Assigned';
  if (s === 'visited') return 'Survey Received';
  if (s === 'quoted') return 'Quote Approved';
  if (s === 'converted') return 'Contract Created';
  if (s === 'cancelled') return 'Cancelled';
  return s;
}

export default function SolarContractsVisitsTab({ canManageContracts = false }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [selectedStaffByVisit, setSelectedStaffByVisit] = useState({});
  const [reschedDateByVisit, setReschedDateByVisit] = useState({});
  const [svrStaffByReq, setSvrStaffByReq] = useState({});
  const [cancelSvrTarget, setCancelSvrTarget] = useState(null);
  const [svrDateByReq, setSvrDateByReq] = useState({});

  // Create Site Visit dialog
  const [createSvrOpen, setCreateSvrOpen] = useState(false);
  const [newSvr, setNewSvr] = useState({
    customerId: '',
    solarInstallationId: '',
    targetKey: '',
    requestedPanelCount: '150',
    scheduledDate: '',
    requestNotes: '',
  });

  // Survey entry dialog (Admin override / manual entry)
  const [surveyTarget, setSurveyTarget] = useState(null);
  const [surveyForm, setSurveyForm] = useState({
    verifiedPanelCount: '',
    roofAccessType: 'staircase',
    waterAvailable: true,
    inverterCondition: 'normal',
    cleaningDifficulty: 'moderate',
    surveyNotes: '',
  });

  // Approve Negotiated Quote dialog
  const [approveTarget, setApproveTarget] = useState(null);
  const [approveForm, setApproveForm] = useState({
    panelCount: '',
    amount: '',
    reason: '',
    taxRatePct: '18',
    visitCount: '',
  });

  const siteVisitsQuery = useQuery({
    queryKey: ['solarSiteVisits'],
    queryFn: () => restRequest('/api/v1/contracts/solar/site-visits'),
  });
  const quotesQuery = useQuery({
    queryKey: ['solarQuotes'],
    queryFn: () => restRequest('/api/v1/catalogue/quotes'),
  });
  const contractsQuery = useQuery({
    queryKey: ['solarContracts'],
    queryFn: () => restRequest('/api/v1/contracts?contractType=solar_amc&limit=500'),
  });
  const visitsQuery = useQuery({
    queryKey: ['solarVisits'],
    queryFn: () => restRequest('/api/v1/contracts/solar/visits'),
  });
  const staffQuery = useQuery({
    queryKey: ['workforceStaffForSolar'],
    queryFn: () => restRequest('/api/v1/workforce/staff'),
  });

  // Supporting queries for "+ New Site Visit Request" modal
  const customersQuery = useQuery({
    queryKey: ['solarQuoteCustomers'],
    enabled: createSvrOpen,
    queryFn: () => restRequest('/api/v1/crm/customers').catch(() => ({ customers: [] })),
    staleTime: 60_000,
  });
  const sitesQuery = useQuery({
    queryKey: ['solarQuoteSites', newSvr.customerId],
    enabled: createSvrOpen && Boolean(newSvr.customerId),
    queryFn: () => restRequest(`/api/v1/crm/customers/${encodeURIComponent(newSvr.customerId)}/profile`).catch(() => ({})),
  });
  const packagesQuery = useQuery({
    queryKey: ['packages'],
    enabled: createSvrOpen,
    queryFn: () => restRequest('/api/v1/catalogue/packages?includeInactive=true'),
    staleTime: 60_000,
  });
  const servicesQuery = useQuery({
    queryKey: ['services'],
    enabled: createSvrOpen,
    queryFn: () => restRequest('/api/v1/catalogue/services?includeInactive=true'),
    staleTime: 60_000,
  });

  const planOptions = useMemo(() => {
    const opts = [];
    for (const s of (servicesQuery.data?.services || [])) {
      if (s.category === 'solar' || /solar/i.test(s.name || '')) {
        const pub = (s.versions || []).find((v) => v.status === 'published');
        if (pub) opts.push({ key: `services:${pub.id}`, kind: 'services', versionId: pub.id, name: s.name });
      }
    }
    for (const p of (packagesQuery.data?.packages || [])) {
      if (p.includes_solar || p.pricing_model === 'per_panel' || /solar/i.test(p.name || '')) {
        const pub = (p.versions || []).find((v) => v.status === 'published');
        if (pub) opts.push({ key: `packages:${pub.id}`, kind: 'packages', versionId: pub.id, name: p.name });
      }
    }
    return opts;
  }, [servicesQuery.data, packagesQuery.data]);

  const customerList = Array.isArray(customersQuery.data)
    ? customersQuery.data
    : (customersQuery.data?.customers || customersQuery.data?.data || []);
  const customerSites =
    sitesQuery.data?.profile?.solarInstallations ||
    sitesQuery.data?.solarInstallations ||
    sitesQuery.data?.customer?.solarInstallations ||
    [];

  const createSvrMutation = useMutation({
    mutationFn: () => {
      const plan = planOptions.find((o) => o.key === newSvr.targetKey) || planOptions[0];
      if (!newSvr.customerId) throw new Error('Select a customer.');
      if (!plan) throw new Error('No published Solar plan available.');
      return restRequest('/api/v1/contracts/solar/site-visits', {
        method: 'POST',
        body: {
          customerId: newSvr.customerId,
          solarInstallationId: newSvr.solarInstallationId || null,
          targetKind: plan.kind,
          targetVersionId: plan.versionId,
          targetPlanName: plan.name,
          requestedPanelCount: Number(newSvr.requestedPanelCount || 150),
          scheduledDate: newSvr.scheduledDate || null,
          requestNotes: newSvr.requestNotes.trim() || null,
        },
      });
    },
    onSuccess: (res) => {
      toast.success(`Site visit request ${res?.siteVisit?.request_number || ''} created.`);
      setCreateSvrOpen(false);
      setNewSvr({ customerId: '', solarInstallationId: '', targetKey: '', requestedPanelCount: '150', scheduledDate: '', requestNotes: '' });
      queryClient.invalidateQueries({ queryKey: ['solarSiteVisits'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to create site visit request.'),
  });

  const assignSvrMutation = useMutation({
    mutationFn: ({ id, staffId, scheduledDate }) =>
      restRequest(`/api/v1/contracts/solar/site-visits/${encodeURIComponent(id)}/assign`, {
        method: 'POST',
        body: { staffId, scheduledDate: scheduledDate || null },
      }),
    onSuccess: () => {
      toast.success('Staff assigned for site visit.');
      queryClient.invalidateQueries({ queryKey: ['solarSiteVisits'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to assign staff.'),
  });

  const cancelSvrMutation = useMutation({
    mutationFn: (id) =>
      restRequest(`/api/v1/contracts/solar/site-visits/${encodeURIComponent(id)}/cancel`, {
        method: 'POST',
        body: { reason: 'Cancelled by admin' },
      }),
    onSuccess: () => {
      toast.success('Site visit request cancelled.');
      queryClient.invalidateQueries({ queryKey: ['solarSiteVisits'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to cancel site visit.'),
  });

  const submitAdminSurveyMutation = useMutation({
    mutationFn: () =>
      restRequest(`/api/v1/contracts/solar/site-visits/${encodeURIComponent(surveyTarget.id)}/survey`, {
        method: 'POST',
        body: {
          verifiedPanelCount: Number(surveyForm.verifiedPanelCount),
          roofAccessType: surveyForm.roofAccessType,
          waterAvailable: Boolean(surveyForm.waterAvailable),
          inverterCondition: surveyForm.inverterCondition,
          cleaningDifficulty: surveyForm.cleaningDifficulty,
          surveyNotes: surveyForm.surveyNotes.trim() || null,
        },
      }),
    onSuccess: () => {
      toast.success('Site survey saved. Ready for quote approval.');
      setSurveyTarget(null);
      queryClient.invalidateQueries({ queryKey: ['solarSiteVisits'] });
    },
    onError: (err) => toast.error(err.message || 'Failed to save survey.'),
  });

  const approveQuoteMutation = useMutation({
    mutationFn: () =>
      restRequest(`/api/v1/contracts/solar/site-visits/${encodeURIComponent(approveTarget.id)}/approve-quote`, {
        method: 'POST',
        body: {
          panelCount: Number(approveForm.panelCount || approveTarget.verified_panel_count || approveTarget.requested_panel_count),
          amount: Number(approveForm.amount),
          reason: approveForm.reason.trim(),
          taxRatePct: Number(approveForm.taxRatePct || 18),
          visitCount: approveForm.visitCount ? Number(approveForm.visitCount) : undefined,
        },
      }),
    onSuccess: async (res) => {
      toast.success(`Quote ${res?.quote?.quote_number || ''} approved! Now click "Accept & Create Contract" below.`);
      setApproveTarget(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['solarSiteVisits'] }),
        queryClient.invalidateQueries({ queryKey: ['solarQuotes'] }),
      ]);
    },
    onError: (err) => toast.error(err.message || 'Failed to approve quote.'),
  });

  const acceptQuoteMutation = useMutation({
    mutationFn: (quoteId) =>
      restRequest('/api/v1/contracts/solar/from-quote', {
        method: 'POST',
        body: { quoteId },
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['solarSiteVisits'] }),
        queryClient.invalidateQueries({ queryKey: ['solarQuotes'] }),
        queryClient.invalidateQueries({ queryKey: ['solarContracts'] }),
      ]);
      toast.success('Quote accepted and solar contract created.');
    },
    onError: (err) => toast.error(err.message || 'Failed to accept quote.'),
  });

  const activateContractMutation = useMutation({
    mutationFn: (contractId) =>
      restRequest(`/api/v1/contracts/${encodeURIComponent(contractId)}/solar-activate`, {
        method: 'POST',
        body: { issueAdvanceInvoice: true },
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['solarContracts'] }),
        queryClient.invalidateQueries({ queryKey: ['solarVisits'] }),
      ]);
      toast.success('Solar contract activated and visits scheduled.');
    },
    onError: (err) => toast.error(err.message || 'Failed to activate solar contract.'),
  });

  const expireContractMutation = useMutation({
    mutationFn: (contractId) =>
      restRequest(`/api/v1/contracts/${encodeURIComponent(contractId)}/solar-expire`, {
        method: 'POST',
        body: { reason: 'Admin manual solar expiry' },
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['solarContracts'] }),
        queryClient.invalidateQueries({ queryKey: ['solarVisits'] }),
      ]);
      toast.success('Solar contract marked expired.');
    },
    onError: (err) => toast.error(err.message || 'Failed to expire solar contract.'),
  });

  const visitActionMutation = useMutation({
    mutationFn: ({ visitId, action, body }) =>
      restRequest(`/api/v1/contracts/solar/visits/${encodeURIComponent(visitId)}/${action}`, {
        method: 'POST',
        body,
      }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['solarVisits'] }),
        queryClient.invalidateQueries({ queryKey: ['solarContracts'] }),
      ]);
      toast.success('Solar visit updated.');
    },
    onError: (err) => toast.error(err.message || 'Failed to update solar visit.'),
  });

  const siteVisits = siteVisitsQuery.data?.siteVisits || [];
  const quotes = quotesQuery.data?.quotes || [];
  const contracts = contractsQuery.data?.contracts || [];
  const visits = visitsQuery.data?.visits || [];
  const staffList = staffQuery.data?.staff || [];

  return (
    <div className="space-y-6">
      {/* SECTION 1: PRE-SALE SITE VISIT REQUESTS (101+ PANELS) */}
      <Card
        title="Pre-Sale Site Visits (101+ Panels)"
        subtitle="101+ panels wale customers ke liye site survey assign karein, staff ke survey findings dekhein, aur negotiated quote approve karein."
        actions={
          canManageContracts && (
            <Button
              size="sm"
              variant="primary"
              icon="add"
              onClick={() => setCreateSvrOpen(true)}
            >
              New Site Visit Request
            </Button>
          )
        }
      >
        {siteVisits.length === 0 ? (
          <p className="text-sm text-slate-500">
            No site visit requests yet. Create one here or from the Price Calculator when a 101+ panel quote triggers Site Visit.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                  <th className="py-2 pr-3">Request #</th>
                  <th className="py-2 pr-3">Customer / Site</th>
                  <th className="py-2 pr-3">Plan &amp; Panels</th>
                  <th className="py-2 pr-3">Assigned Staff</th>
                  <th className="py-2 pr-3">Staff Survey Details</th>
                  <th className="py-2 pr-3">Status / Quote</th>
                  <th className="py-2">Actions</th>
                </tr>
              </thead>
              <tbody>
                {siteVisits.map((r) => (
                  <tr key={r.id} className="border-b border-slate-100 align-top">
                    <td className="py-2.5 pr-3 font-mono text-xs">{r.request_number || r.id}</td>
                    <td className="py-2.5 pr-3">
                      <div className="font-medium text-slate-900">{r.customer_name || r.customer_id}</div>
                      <div className="text-xs text-slate-500">{r.site_label || r.address_text || 'Solar Site'}</div>
                      {r.request_notes && <div className="text-xs text-slate-500 italic mt-0.5">{r.request_notes}</div>}
                    </td>
                    <td className="py-2.5 pr-3 text-xs">
                      <div className="font-medium text-slate-800">{r.target_plan_name || 'Solar Plan'}</div>
                      <div className="text-slate-600">
                        Requested: <strong>{r.requested_panel_count}</strong>
                        {r.verified_panel_count ? (
                          <span className="text-emerald-700"> → Verified: <strong>{r.verified_panel_count}</strong></span>
                        ) : null}
                      </div>
                    </td>
                    <td className="py-2.5 pr-3 text-xs">
                      <div className="font-medium text-slate-800">{r.assigned_staff_name || 'Unassigned'}</div>
                      <div className="text-slate-500">{r.scheduled_date ? String(r.scheduled_date).slice(0, 10) : 'No date'}</div>
                    </td>
                    <td className="py-2.5 pr-3 text-xs">
                      {r.survey_submitted_at ? (
                        <div className="space-y-0.5 text-slate-700">
                          <div>Panels: <strong>{r.verified_panel_count}</strong> · Difficulty: <strong className="capitalize">{r.cleaning_difficulty || '—'}</strong></div>
                          <div>Roof: {r.roof_access_type || '—'} · Water: {r.water_available === true ? 'Yes' : r.water_available === false ? 'No' : '—'} · Inverter: {r.inverter_condition || '—'}</div>
                          {r.survey_notes && <div className="text-slate-600 italic">“{r.survey_notes}”</div>}
                          <div className="text-[11px] text-slate-500">By {r.survey_submitted_by || 'staff'}</div>
                        </div>
                      ) : (
                        <span className="text-slate-500">Waiting for survey</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-3">
                      <div className="flex flex-col items-start gap-1">
                        <StatusBadge label={siteVisitStatusLabel(r.status)} tone={siteVisitTone(r.status)} />
                        {r.quote_number && (
                          <span className="text-[11px] font-mono text-emerald-800">
                            {r.quote_number} · {formatCurrency(r.quote_total_amount || r.approved_amount)}
                          </span>
                        )}
                      </div>
                    </td>
                    <td className="py-2.5">
                      {canManageContracts && !['converted', 'cancelled'].includes(r.status) && (
                        <div className="flex flex-col gap-1.5 min-w-[200px]">
                          {['requested', 'assigned'].includes(r.status) && (
                            <div className="flex flex-wrap items-center gap-1">
                              <select
                                aria-label={`Assign staff for site visit ${r.request_number}`}
                                value={svrStaffByReq[r.id] ?? r.assigned_staff_id ?? ''}
                                onChange={(e) => setSvrStaffByReq((m) => ({ ...m, [r.id]: e.target.value }))}
                                className="px-2 py-1 border border-slate-300 rounded text-xs bg-white"
                              >
                                <option value="">Staff…</option>
                                {staffList.map((s) => (
                                  <option key={s.id} value={s.id}>{s.name}</option>
                                ))}
                              </select>
                              <input
                                type="date"
                                aria-label={`Date for site visit ${r.request_number}`}
                                value={svrDateByReq[r.id] ?? (r.scheduled_date ? String(r.scheduled_date).slice(0, 10) : '')}
                                onChange={(e) => setSvrDateByReq((m) => ({ ...m, [r.id]: e.target.value }))}
                                className="px-2 py-1 border border-slate-300 rounded text-xs bg-white"
                              />
                              <Button
                                size="xs"
                                variant="tonal"
                                disabled={!(svrStaffByReq[r.id] || r.assigned_staff_id)}
                                loading={assignSvrMutation.isPending}
                                onClick={() =>
                                  assignSvrMutation.mutate({
                                    id: r.id,
                                    staffId: svrStaffByReq[r.id] || r.assigned_staff_id,
                                    scheduledDate: svrDateByReq[r.id] || null,
                                  })
                                }
                              >
                                Assign
                              </Button>
                            </div>
                          )}
                          <div className="flex flex-wrap gap-1">
                            {['requested', 'assigned', 'visited'].includes(r.status) && (
                              <Button
                                size="xs"
                                variant="secondary"
                                onClick={() => {
                                  setSurveyTarget(r);
                                  setSurveyForm({
                                    verifiedPanelCount: String(r.verified_panel_count || r.requested_panel_count || 150),
                                    roofAccessType: r.roof_access_type || 'staircase',
                                    waterAvailable: r.water_available !== false,
                                    inverterCondition: r.inverter_condition || 'normal',
                                    cleaningDifficulty: r.cleaning_difficulty || 'moderate',
                                    surveyNotes: r.survey_notes || '',
                                  });
                                }}
                              >
                                {r.survey_submitted_at ? 'Edit Survey' : 'Record Survey'}
                              </Button>
                            )}
                            {['visited', 'assigned', 'requested'].includes(r.status) && (
                              <Button
                                size="xs"
                                variant="primary"
                                onClick={() => {
                                  setApproveTarget(r);
                                  setApproveForm({
                                    panelCount: String(r.verified_panel_count || r.requested_panel_count || 150),
                                    amount: '',
                                    reason: r.survey_submitted_at
                                      ? `Verified on site (${r.verified_panel_count} panels, ${r.cleaning_difficulty || 'standard'} access)`
                                      : 'Site visit verified & approved',
                                    taxRatePct: '18',
                                    visitCount: '',
                                  });
                                }}
                              >
                                Approve Quote
                              </Button>
                            )}
                            {r.status !== 'quoted' && (
                              <Button
                                size="xs"
                                variant="danger"
                                onClick={() => setCancelSvrTarget(r)}
                              >
                                Cancel
                              </Button>
                            )}
                          </div>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* SECTION 2: SAVED SOLAR QUOTES */}
      <Card
        title="Saved Solar Quotes"
        subtitle="Accept an immutable solar quote to create a Solar AMC contract."
      >
        {quotes.length === 0 ? (
          <p className="text-sm text-slate-500">No saved solar quotes yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                  <th className="py-2 pr-3">Quote #</th>
                  <th className="py-2 pr-3">Customer / Site</th>
                  <th className="py-2 pr-3">Panels</th>
                  <th className="py-2 pr-3">Model / Visits</th>
                  <th className="py-2 pr-3">Total</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody>
                {quotes.map((q) => (
                  <tr key={q.id} className="border-b border-slate-100">
                    <td className="py-2 pr-3 font-mono text-xs">{q.quote_number}</td>
                    <td className="py-2 pr-3">
                      <div className="font-medium text-slate-800">{q.customer_name || q.customer_id}</div>
                      <div className="text-xs text-slate-500">{q.site_label || 'Solar Site'}</div>
                    </td>
                    <td className="py-2 pr-3">{q.panel_count_snapshot}</td>
                    <td className="py-2 pr-3 text-xs">
                      {(() => {
                        const sm = q.quote_snapshot?.solarMeta;
                        if (q.pricing_model === 'negotiated_fixed' || sm?.requiresNegotiatedQuote) {
                          return <span className="text-amber-700 font-medium">Negotiated Fixed · {q.visit_count} visits</span>;
                        }
                        if (sm?.pricingModel === 'discount_from_onetime') {
                          return (
                            <span>
                              One-Time {formatCurrency(sm.oneTimeAmount)} × {q.visit_count}
                              {sm.amcDiscountPct > 0 ? ` (−${sm.amcDiscountPct}% / −${formatCurrency(sm.amcDiscountAmount)})` : ''}
                            </span>
                          );
                        }
                        return <span>{formatPricingModelLabel(q.pricing_model)} · {q.visit_count} visits</span>;
                      })()}
                    </td>
                    <td className="py-2 pr-3 font-medium">{formatCurrency(q.total_amount)}</td>
                    <td className="py-2 pr-3">
                      <StatusBadge label={q.status} tone={statusToneFor(q.status)} />
                    </td>
                    <td className="py-2">
                      {canManageContracts && (q.status === 'quoted' || q.status === 'draft') && (
                        <Button
                          size="xs"
                          variant="primary"
                          loading={acceptQuoteMutation.isPending}
                          onClick={() => acceptQuoteMutation.mutate(q.id)}
                        >
                          Accept &amp; Create Contract
                        </Button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* SECTION 3: SOLAR AMC CONTRACTS */}
      <Card
        title="Solar AMC Contracts"
        subtitle="Activate accepted contracts to issue solar visit entitlements and schedule visits."
      >
        {contracts.length === 0 ? (
          <p className="text-sm text-slate-500">No solar AMC contracts found.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                  <th className="py-2 pr-3">Contract #</th>
                  <th className="py-2 pr-3">Customer</th>
                  <th className="py-2 pr-3">Panels</th>
                  <th className="py-2 pr-3">Period</th>
                  <th className="py-2 pr-3">Visits (Done / Total)</th>
                  <th className="py-2 pr-3">Amount</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Action</th>
                </tr>
              </thead>
              <tbody>
                {contracts.map((c) => {
                  const totalV = Number(c.planned_visits || c.commercial_snapshot?.visitCount || 1);
                  const contractVisits = visits.filter((v) => String(v.contract_id) === String(c.id));
                  const completedV = contractVisits.filter((v) => v.work_status === 'completed').length;
                  const remainingV = Math.max(0, totalV - completedV);
                  const contractAmt = c.commercial_snapshot?.totalAmount ?? c.total_amount ?? null;
                  return (
                    <tr key={c.id} className="border-b border-slate-100">
                      <td className="py-2 pr-3 font-mono text-xs">{c.contract_number}</td>
                      <td className="py-2 pr-3 font-medium text-slate-800">{c.customer_name || c.customer_id}</td>
                      <td className="py-2 pr-3">{c.panel_count_snapshot || '—'}</td>
                      <td className="py-2 pr-3 text-xs">
                        {String(c.start_date || '').slice(0, 10)} → {String(c.end_date || '').slice(0, 10)}
                      </td>
                      <td className="py-2 pr-3 text-xs">
                        <div>{completedV} / {totalV} completed ({remainingV} remaining)</div>
                        <div className="text-slate-500">{formatPricingModelLabel(c.pricing_model)}</div>
                      </td>
                      <td className="py-2 pr-3 font-medium text-xs">
                        {contractAmt !== null ? formatCurrency(contractAmt) : '—'}
                      </td>
                      <td className="py-2 pr-3">
                        <StatusBadge label={c.status} tone={statusToneFor(c.status)} />
                      </td>
                      <td className="py-2">
                        {canManageContracts && (c.status === 'accepted' || c.status === 'quoted' || c.status === 'draft') && (
                          <Button
                            size="xs"
                            variant="primary"
                            loading={activateContractMutation.isPending}
                            onClick={() => activateContractMutation.mutate(c.id)}
                          >
                            Activate &amp; Schedule Visits
                          </Button>
                        )}
                        {canManageContracts && c.status === 'active' && (
                          <Button
                            size="xs"
                            variant="danger"
                            loading={expireContractMutation.isPending}
                            onClick={() => expireContractMutation.mutate(c.id)}
                          >
                            Expire
                          </Button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* SECTION 4: SOLAR OPERATIONS & VISIT SCHEDULE */}
      <Card
        title="Solar Operations & Visit Schedule"
        subtitle="Assign staff, reschedule, cancel, or record missed/unavailable outcomes."
      >
        {visits.length === 0 ? (
          <p className="text-sm text-slate-500">No solar visits scheduled.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-200 text-left text-xs text-slate-500">
                  <th className="py-2 pr-3">Visit</th>
                  <th className="py-2 pr-3">Customer / Site</th>
                  <th className="py-2 pr-3">Scheduled Date</th>
                  <th className="py-2 pr-3">Assigned Staff</th>
                  <th className="py-2 pr-3">Entitlement &amp; Evidence</th>
                  <th className="py-2 pr-3">Status</th>
                  <th className="py-2">Operations</th>
                </tr>
              </thead>
              <tbody>
                {visits.map((v) => (
                  <tr key={v.id} className="border-b border-slate-100">
                    <td className="py-2 pr-3 text-xs">
                      <div className="font-mono">{v.contract_number}</div>
                      <div className="text-slate-500">Visit #{v.contract_visit_number} · {v.panel_count_snapshot || v.current_panel_count} panels</div>
                    </td>
                    <td className="py-2 pr-3">
                      <div className="font-medium text-slate-800">{v.customer_name}</div>
                      <div className="text-xs text-slate-500">{v.site_label || v.address_text || 'Solar Site'}</div>
                    </td>
                    <td className="py-2 pr-3 text-xs">{String(v.scheduled_date || '').slice(0, 10)}</td>
                    <td className="py-2 pr-3 text-xs">{v.assigned_staff_name || 'Unassigned'}</td>
                    <td className="py-2 pr-3 text-xs">
                      <div>
                        {v.entitlement_status
                          ? `${v.entitlement_remaining_qty ?? '—'}/${v.entitlement_purchased_qty ?? '—'} credits (${v.entitlement_status})`
                          : 'Not issued'}
                      </div>
                      {v.inspection_id && (
                        <div className="text-emerald-700">
                          Inspected: {v.panel_count_checked} panels · Inverter {v.inverter_status || 'normal'}
                          {v.hotspot_detected ? ' · Hotspot!' : ''}
                        </div>
                      )}
                    </td>
                    <td className="py-2 pr-3">
                      <StatusBadge label={formatVisitStatusLabel(v.work_status)} tone={statusToneFor(v.work_status)} />
                    </td>
                    <td className="py-2">
                      {canManageContracts && !['completed', 'cancelled'].includes(v.work_status) && (
                        <div className="flex flex-wrap items-center gap-1.5">
                          <select
                            aria-label={`Assign staff for visit ${v.id}`}
                            value={selectedStaffByVisit[v.id] ?? v.assigned_staff_id ?? ''}
                            onChange={(e) => setSelectedStaffByVisit((m) => ({ ...m, [v.id]: e.target.value }))}
                            className="px-2 py-1 border border-slate-300 rounded text-xs bg-white"
                          >
                            <option value="">Select staff...</option>
                            {staffList.map((s) => (
                              <option key={s.id} value={s.id}>{s.name}</option>
                            ))}
                          </select>
                          <Button
                            size="xs"
                            variant="tonal"
                            disabled={!selectedStaffByVisit[v.id]}
                            onClick={() =>
                              visitActionMutation.mutate({
                                visitId: v.id,
                                action: 'assign',
                                body: { staffId: selectedStaffByVisit[v.id], reason: 'Admin assignment' },
                              })
                            }
                          >
                            Assign
                          </Button>
                          <input
                            type="date"
                            aria-label={`Reschedule date for visit ${v.id}`}
                            value={reschedDateByVisit[v.id] || ''}
                            onChange={(e) => setReschedDateByVisit((m) => ({ ...m, [v.id]: e.target.value }))}
                            className="px-2 py-1 border border-slate-300 rounded text-xs bg-white"
                          />
                          <Button
                            size="xs"
                            variant="outline"
                            disabled={!reschedDateByVisit[v.id]}
                            onClick={() =>
                              visitActionMutation.mutate({
                                visitId: v.id,
                                action: 'reschedule',
                                body: { newDate: reschedDateByVisit[v.id], reason: 'Admin reschedule' },
                              })
                            }
                          >
                            Reschedule
                          </Button>
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() =>
                              visitActionMutation.mutate({
                                visitId: v.id,
                                action: 'outcome',
                                body: { outcome: 'customer_unavailable', notes: 'Marked unavailable by admin' },
                              })
                            }
                          >
                            Cust Unavailable
                          </Button>
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() =>
                              visitActionMutation.mutate({
                                visitId: v.id,
                                action: 'outcome',
                                body: { outcome: 'company_missed', notes: 'Marked company missed by admin' },
                              })
                            }
                          >
                            Co. Missed
                          </Button>
                          <Button
                            size="xs"
                            variant="outline"
                            onClick={() =>
                              visitActionMutation.mutate({
                                visitId: v.id,
                                action: 'cancel',
                                body: { reason: 'Admin cancelled' },
                              })
                            }
                          >
                            Cancel
                          </Button>
                        </div>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {/* DIALOG: CREATE SITE VISIT REQUEST */}
      <Dialog
        open={createSvrOpen}
        onClose={() => setCreateSvrOpen(false)}
        title="New Site Visit Request (101+ Panels)"
        subtitle="Customer ke 101+ solar panels ka survey schedule karein."
        footer={
          <>
            <Button variant="ghost" onClick={() => setCreateSvrOpen(false)}>Cancel</Button>
            <Button
              variant="primary"
              loading={createSvrMutation.isPending}
              onClick={() => createSvrMutation.mutate()}
            >
              Create Request
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Customer *</label>
            <select
              aria-label="Site Visit Customer"
              value={newSvr.customerId}
              onChange={(e) => setNewSvr((f) => ({ ...f, customerId: e.target.value, solarInstallationId: '' }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
            >
              <option value="">Select customer…</option>
              {customerList.map((c) => (
                <option key={c.id} value={c.id}>{c.name}</option>
              ))}
            </select>
          </div>
          {newSvr.customerId && customerSites.length > 0 && (
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Solar Site</label>
              <select
                aria-label="Site Visit Solar Site"
                value={newSvr.solarInstallationId}
                onChange={(e) => {
                  const id = e.target.value;
                  const match = customerSites.find((s) => String(s.id) === String(id));
                  setNewSvr((f) => ({
                    ...f,
                    solarInstallationId: id,
                    requestedPanelCount: resolveSolarPanelInfo(match).panelCount ? String(resolveSolarPanelInfo(match).panelCount) : f.requestedPanelCount,
                  }));
                }}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                <option value="">Select solar site…</option>
                {customerSites.map((s) => (
                  <option key={s.id} value={s.id}>{s.site_label || s.location_label || 'Site'} ({formatSolarPanelsLabel(s)})</option>
                ))}
              </select>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Target Plan *</label>
              <select
                aria-label="Site Visit Plan"
                value={newSvr.targetKey || planOptions[0]?.key || ''}
                onChange={(e) => setNewSvr((f) => ({ ...f, targetKey: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                {planOptions.map((o) => (
                  <option key={o.key} value={o.key}>{o.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Approx Panel Count *</label>
              <input
                type="number"
                min="1"
                value={newSvr.requestedPanelCount}
                onChange={(e) => setNewSvr((f) => ({ ...f, requestedPanelCount: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Preferred Survey Date</label>
            <input
              type="date"
              value={newSvr.scheduledDate}
              onChange={(e) => setNewSvr((f) => ({ ...f, scheduledDate: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Notes</label>
            <input
              type="text"
              placeholder="Contact details, roof info…"
              value={newSvr.requestNotes}
              onChange={(e) => setNewSvr((f) => ({ ...f, requestNotes: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
            />
          </div>
        </div>
      </Dialog>

      {/* DIALOG: RECORD / EDIT SURVEY */}
      <Dialog
        open={Boolean(surveyTarget)}
        onClose={() => setSurveyTarget(null)}
        title={`Site Survey — ${surveyTarget?.customer_name || ''}`}
        subtitle={`Request ${surveyTarget?.request_number || ''}`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setSurveyTarget(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={submitAdminSurveyMutation.isPending}
              onClick={() => submitAdminSurveyMutation.mutate()}
            >
              Save Survey
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Verified Panel Count *</label>
              <input
                type="number"
                min="1"
                value={surveyForm.verifiedPanelCount}
                onChange={(e) => setSurveyForm((f) => ({ ...f, verifiedPanelCount: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Cleaning Difficulty</label>
              <select
                value={surveyForm.cleaningDifficulty}
                onChange={(e) => setSurveyForm((f) => ({ ...f, cleaningDifficulty: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                <option value="easy">Easy</option>
                <option value="moderate">Moderate</option>
                <option value="difficult">Difficult</option>
              </select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Roof Access</label>
              <select
                value={surveyForm.roofAccessType}
                onChange={(e) => setSurveyForm((f) => ({ ...f, roofAccessType: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                <option value="staircase">Staircase</option>
                <option value="ladder">Ladder Required</option>
                <option value="lift_and_stairs">Lift + Stairs</option>
                <option value="shed_roof">Shed / Tin Roof</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Inverter Condition</label>
              <select
                value={surveyForm.inverterCondition}
                onChange={(e) => setSurveyForm((f) => ({ ...f, inverterCondition: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              >
                <option value="normal">Normal</option>
                <option value="warning">Warning / Dust</option>
                <option value="fault">Fault</option>
                <option value="offline">Offline</option>
              </select>
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
            <input
              type="checkbox"
              checked={surveyForm.waterAvailable}
              onChange={(e) => setSurveyForm((f) => ({ ...f, waterAvailable: e.target.checked }))}
            />
            Water Connection Available on Site
          </label>
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Survey Notes</label>
            <input
              type="text"
              placeholder="Any height, safety, or dirt observations…"
              value={surveyForm.surveyNotes}
              onChange={(e) => setSurveyForm((f) => ({ ...f, surveyNotes: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
            />
          </div>
        </div>
      </Dialog>

      {/* DIALOG: APPROVE NEGOTIATED QUOTE */}
      <Dialog
        open={Boolean(approveTarget)}
        onClose={() => setApproveTarget(null)}
        title={`Approve Negotiated Quote — ${approveTarget?.customer_name || ''}`}
        subtitle={`${approveTarget?.target_plan_name || 'Solar Plan'} · Request ${approveTarget?.request_number || ''}`}
        footer={
          <>
            <Button variant="ghost" onClick={() => setApproveTarget(null)}>Cancel</Button>
            <Button
              variant="primary"
              loading={approveQuoteMutation.isPending}
              disabled={!approveForm.amount || !approveForm.reason.trim()}
              onClick={() => approveQuoteMutation.mutate()}
            >
              Approve &amp; Save Quote
            </Button>
          </>
        }
      >
        <div className="space-y-3">
          {approveTarget?.survey_submitted_at && (
            <div className="p-3 rounded-lg bg-sky-50 border border-sky-200 text-xs text-sky-900 space-y-0.5">
              <div className="font-semibold">Staff Survey Summary</div>
              <div>
                Verified Panels: <strong>{approveTarget.verified_panel_count}</strong> · Difficulty: <strong className="capitalize">{approveTarget.cleaning_difficulty || '—'}</strong> · Water: {approveTarget.water_available ? 'Yes' : 'No'} · Roof: {approveTarget.roof_access_type || '—'}
              </div>
              {approveTarget.survey_notes && <div className="italic">“{approveTarget.survey_notes}”</div>}
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Final Panel Count</label>
              <input
                type="number"
                min="1"
                value={approveForm.panelCount}
                onChange={(e) => setApproveForm((f) => ({ ...f, panelCount: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Visits (blank = plan default)</label>
              <input
                type="number"
                min="1"
                placeholder="Auto"
                value={approveForm.visitCount}
                onChange={(e) => setApproveForm((f) => ({ ...f, visitCount: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">Negotiated Base Amount (₹, excl. GST) *</label>
              <input
                type="number"
                min="1"
                placeholder="e.g. 6000"
                value={approveForm.amount}
                onChange={(e) => setApproveForm((f) => ({ ...f, amount: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-slate-700 mb-1">GST %</label>
              <input
                type="number"
                min="0"
                max="28"
                value={approveForm.taxRatePct}
                onChange={(e) => setApproveForm((f) => ({ ...f, taxRatePct: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
              />
            </div>
          </div>
          {Number(approveForm.amount) > 0 && (
            <div className="p-2.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
              Total Quote Preview: <strong>{formatCurrency(Number(approveForm.amount) * (1 + Number(approveForm.taxRatePct || 0) / 100))}</strong>{' '}
              (Base {formatCurrency(approveForm.amount)} + {approveForm.taxRatePct || 0}% GST)
            </div>
          )}
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1">Approval Reason *</label>
            <input
              type="text"
              placeholder="Site visit verified"
              value={approveForm.reason}
              onChange={(e) => setApproveForm((f) => ({ ...f, reason: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm bg-white"
            />
          </div>
        </div>
      </Dialog>
      <ConfirmDialog
        open={Boolean(cancelSvrTarget)}
        title="Cancel site visit request?"
        description={
          cancelSvrTarget
            ? `Cancel site visit ${cancelSvrTarget.request_number || ''}? This action cannot be undone.`
            : ''
        }
        confirmLabel="Cancel Visit"
        tone="danger"
        loading={cancelSvrMutation.isPending}
        onClose={() => setCancelSvrTarget(null)}
        onConfirm={() => {
          const id = cancelSvrTarget?.id;
          setCancelSvrTarget(null);
          if (id) cancelSvrMutation.mutate(id);
        }}
      />
    </div>
  );
}

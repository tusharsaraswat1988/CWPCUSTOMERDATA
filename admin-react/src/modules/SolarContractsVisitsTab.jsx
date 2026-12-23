import React, { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Button, Card, StatusBadge, statusToneFor, useToast } from '../components/ui';
import { formatCurrency, restRequest } from '../lib/apiClient';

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

export default function SolarContractsVisitsTab({ canManageContracts = false }) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const [selectedStaffByVisit, setSelectedStaffByVisit] = useState({});
  const [reschedDateByVisit, setReschedDateByVisit] = useState({});

  const quotesQuery = useQuery({
    queryKey: ['solarQuotes'],
    queryFn: () => restRequest('/api/v1/catalogue/quotes'),
  });
  const contractsQuery = useQuery({
    queryKey: ['solarContracts'],
    queryFn: () => restRequest('/api/v1/contracts?contractType=solar_amc'),
  });
  const visitsQuery = useQuery({
    queryKey: ['solarVisits'],
    queryFn: () => restRequest('/api/v1/contracts/solar/visits'),
  });
  const staffQuery = useQuery({
    queryKey: ['workforceStaffForSolar'],
    queryFn: () => restRequest('/api/v1/workforce/staff'),
  });

  const acceptQuoteMutation = useMutation({
    mutationFn: (quoteId) =>
      restRequest('/api/v1/contracts/solar/from-quote', {
        method: 'POST',
        body: { quoteId },
      }),
    onSuccess: async () => {
      await Promise.all([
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

  const quotes = quotesQuery.data?.quotes || [];
  const contracts = contractsQuery.data?.contracts || [];
  const visits = visitsQuery.data?.visits || [];
  const staffList = staffQuery.data?.staff || [];

  return (
    <div className="space-y-6">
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
                          Accept & Create Contract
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
                          Activate & Schedule Visits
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
    </div>
  );
}

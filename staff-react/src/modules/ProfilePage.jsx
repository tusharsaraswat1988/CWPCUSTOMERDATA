import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { restStaffRequest, formatIstTime, getTodayIst } from '../lib/apiClient';
import { formatIstDateDisplay, getCurrentIstMonthKey } from '../lib/dateTime';
import { DatePicker } from '../components/DateTimeControls';
import { useStaffAuth } from '../lib/staffAuthContext';
import { useSync } from '../lib/syncEngine';
import { Button, Card, Input, StatusBadge, useToast } from '../components/ui';

const HISTORY_FILTERS = [
  { id: 'all', label: 'All' },
  { id: 'dcc', label: 'DCC' },
  { id: 'car_wash', label: 'Car Wash' },
  { id: 'solar', label: 'Solar' },
  { id: 'detailing', label: 'Detailing' },
];

export default function ProfilePage() {
  const { staff, logout } = useStaffAuth();
  const { queue, recentConfirmed, retryItem, dismissFailedItem, flushQueue, isOnline, syncing } = useSync();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [historyCategory, setHistoryCategory] = useState('all');

  const [claimDate, setClaimDate] = useState(() => getTodayIst());
  const [distanceKm, setDistanceKm] = useState('');
  const [ratePerKm, setRatePerKm] = useState('5');
  const [claimNotes, setClaimNotes] = useState('');
  const [submittingFuel, setSubmittingFuel] = useState(false);

  const fuelClaimsQuery = useQuery({
    queryKey: ['staff-fuel-claims', staff?.staffId],
    queryFn: () => restStaffRequest('/api/v1/payroll/fuel-claims'),
    enabled: Boolean(staff?.staffId),
    staleTime: 30_000,
    retry: 1,
  });

  async function submitFuelClaim(payload) {
    setSubmittingFuel(true);
    try {
      await restStaffRequest('/api/v1/payroll/fuel-claims', {
        method: 'POST',
        body: payload,
      });
      toast.success('Fuel claim submitted for approval.');
      setDistanceKm('');
      setClaimNotes('');
      await queryClient.invalidateQueries({ queryKey: ['staff-fuel-claims'] });
    } catch (/** @type {any} */ err) {
      toast.error(err?.message || 'Unable to submit fuel claim.');
    } finally {
      setSubmittingFuel(false);
    }
  }

  const fuelClaims = fuelClaimsQuery.data?.claims || [];

  const historyQuery = useQuery({
    queryKey: ['staff-history', staff?.staffId, historyCategory],
    queryFn: () => {
      const qs = new URLSearchParams({
        dateFrom: `${getCurrentIstMonthKey()}-01`,
        limit: '500',
      });
      if (historyCategory !== 'all') qs.set('serviceCategory', historyCategory);
      return restStaffRequest(`/api/v1/workforce/me/history?${qs.toString()}`);
    },
    enabled: Boolean(staff?.staffId),
    staleTime: 60_000,
    retry: false,
  });

  const history = historyQuery.data?.history || [];

  /** @param {string} s */
  const syncTone = (s) => {
    if (s === 'server_confirmed') return 'success';
    if (s === 'sync_failed') return 'danger';
    if (s === 'waiting_sync') return 'info';
    return 'warning';
  };

  /** @param {string} s */
  const syncLabel = (s) => {
    if (s === 'server_confirmed') return 'Server confirmed';
    if (s === 'sync_failed') return 'Sync failed';
    if (s === 'waiting_sync') return 'Waiting for sync';
    return 'Saved locally';
  };

  return (
    <div className="space-y-4">
      {/* Staff Profile (Strictly zero payroll/salary or other staff info) */}
      <Card
        title={staff?.staffName || 'Staff Profile'}
        subtitle={`Code: ${staff?.staffId || '—'} · ${staff?.designationName || 'Field Crew'}`}
        actions={<StatusBadge label="Active" tone="success" />}
      >
        <dl className="grid grid-cols-2 gap-3 text-xs">
          <div>
            <dt className="text-slate-500">Registered Phone</dt>
            <dd className="font-semibold text-slate-900 mt-0.5">{staff?.staffPhone || '—'}</dd>
          </div>
          <div>
            <dt className="text-slate-500">Weekly Off</dt>
            <dd className="font-semibold text-slate-900 mt-0.5">{staff?.weeklyOff || 'As scheduled'}</dd>
          </div>
          <div className="col-span-2">
            <dt className="text-slate-500">Authorized Capabilities</dt>
            <dd className="flex flex-wrap gap-1.5 mt-1">
              {(staff?.serviceCapabilities || []).length > 0 ? (
                staff.serviceCapabilities.map((cap) => (
                  <StatusBadge key={cap} label={cap} tone="info" />
                ))
              ) : (
                <span className="text-slate-600">{staff?.isDccEligible ? 'Daily Car Cleaning' : 'Standard'}</span>
              )}
            </dd>
          </div>
        </dl>
      </Card>

      {/* Durable Offline Sync Queue Inspector */}
      <Card
        title="Offline Sync Queue"
        subtitle="Durable IndexedDB log — preserved across reloads & logout"
        actions={
          isOnline && queue.length > 0 ? (
            <Button size="sm" variant="action" loading={syncing} onClick={() => flushQueue()}>
              Sync All
            </Button>
          ) : null
        }
      >
        {queue.length === 0 && recentConfirmed.length === 0 ? (
          <p className="text-xs text-slate-500">All local actions are synchronized with the server.</p>
        ) : (
          <div className="space-y-2">
            {queue.map((item) => (
              <div key={item.clientMutationId} className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-slate-900 truncate">{item.label}</div>
                    <div className="text-[11px] text-slate-500">
                      {formatIstTime(item.createdAt)}{item.attempts ? ` · Attempts: ${item.attempts}` : ''}
                    </div>
                  </div>
                  <StatusBadge label={syncLabel(item.syncStatus)} tone={syncTone(item.syncStatus)} />
                </div>
                {item.lastError && (
                  <p className="text-xs text-rose-700 font-medium">{item.lastError}</p>
                )}
                {item.syncStatus === 'sync_failed' && (
                  <div className="flex gap-2">
                    <Button size="sm" variant="secondary" disabled={!isOnline} onClick={() => retryItem(item.clientMutationId)}>
                      Retry
                    </Button>
                    <Button size="sm" variant="danger" onClick={() => dismissFailedItem(item.clientMutationId)}>
                      Discard
                    </Button>
                  </div>
                )}
              </div>
            ))}

            {recentConfirmed.map((c) => (
              <div key={c.id} className="p-2.5 rounded-xl border border-emerald-200 bg-emerald-50/70 flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-emerald-900">{c.label}</span>
                <StatusBadge label="Server confirmed" tone="success" />
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Completed Service History */}
      <Card title="Recent Completed History" subtitle="Server-recorded jobs from 1st of month onward">
        <div className="flex flex-wrap gap-1.5 mb-3">
          {HISTORY_FILTERS.map((f) => (
            <button
              key={f.id}
              type="button"
              onClick={() => setHistoryCategory(f.id)}
              className={`min-h-11 px-3 py-1.5 rounded-xl text-xs font-semibold border cursor-pointer ${
                historyCategory === f.id
                  ? 'bg-[#0E141B] text-[#05EAF5] border-[#0E141B]'
                  : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
              }`}
            >
              {f.label}
            </button>
          ))}
        </div>

        {historyQuery.isLoading ? (
          <div className="h-16 rounded-xl bg-slate-100 animate-pulse" />
        ) : historyQuery.isError ? (
          <div role="alert" className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center justify-between gap-2">
            <span>Unable to load history ({historyQuery.error?.message || 'Network or DB error'}).</span>
            <Button size="sm" variant="secondary" onClick={() => historyQuery.refetch()}>
              Retry
            </Button>
          </div>
        ) : history.length === 0 ? (
          <p className="text-xs text-slate-500">No recent completed history found.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {history.slice(0, 15).map((h, i) => (
              <div key={h.id || i} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 truncate">
                    {h.customerName || 'Customer'}{h.registrationNo ? ` · ${h.registrationNo}` : ''}
                  </div>
                  <div className="text-slate-500">
                    {h.serviceName || h.serviceCategory} · {formatIstDateDisplay(h.serviceDate, { compact: true })}
                    {h.completedAt ? ` · ${formatIstTime(h.completedAt)}` : ''}
                  </div>
                </div>
                <StatusBadge label={h.status || 'completed'} tone="success" />
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Fuel Claims Self-Service */}
      <Card title="Fuel & Travel Claims" subtitle="Submit field travel distance for supervisor approval">
        <form
          className="space-y-2.5 mb-4"
          onSubmit={(e) => {
            e.preventDefault();
            const km = Number(distanceKm);
            const rate = Number(ratePerKm || 0);
            if (!Number.isFinite(km) || km <= 0) {
              toast.error('Please enter a valid distance in km.');
              return;
            }
            if (!staff?.businessUnitId) {
              toast.error('Business unit is not linked to your staff profile.');
              return;
            }
            submitFuelClaim({
              businessUnitId: staff.businessUnitId,
              claimDate,
              distanceKm: km,
              ratePerKm: Number.isFinite(rate) && rate >= 0 ? rate : 0,
              notes: claimNotes.trim() || null,
            });
          }}
        >
          <div className="grid grid-cols-2 gap-2">
            <DatePicker
              label="Claim Date"
              value={claimDate}
              maxDate={getTodayIst()}
              onChange={(val) => setClaimDate(val || getTodayIst())}
            />
            <Input
              label="Distance (km)"
              type="number"
              min="0.5"
              step="0.5"
              placeholder="e.g. 12"
              value={distanceKm}
              onChange={(e) => setDistanceKm(e.target.value)}
            />
          </div>
          <div className="grid grid-cols-2 gap-2">
            <Input
              label="Rate / km (INR)"
              type="number"
              min="0"
              step="0.5"
              value={ratePerKm}
              onChange={(e) => setRatePerKm(e.target.value)}
            />
            <Input
              label="Notes"
              placeholder="Route / site travel..."
              value={claimNotes}
              onChange={(e) => setClaimNotes(e.target.value)}
            />
          </div>
          <Button
            type="submit"
            size="sm"
            variant="primary"
            className="w-full"
            loading={submittingFuel}
            disabled={!isOnline}
          >
            Submit Fuel Claim
          </Button>
        </form>

        {fuelClaimsQuery.isLoading ? (
          <div className="h-12 rounded-xl bg-slate-100 animate-pulse" />
        ) : fuelClaimsQuery.isError ? (
          <div role="alert" className="p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center justify-between gap-2">
            <span>Unable to load fuel claims.</span>
            <Button size="sm" variant="secondary" onClick={() => fuelClaimsQuery.refetch()}>
              Retry
            </Button>
          </div>
        ) : fuelClaims.length === 0 ? (
          <p className="text-xs text-slate-500">No fuel claims submitted yet.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {fuelClaims.slice(0, 10).map((fc) => {
              const st = String(fc.status || 'pending').toLowerCase();
              const tone = st === 'approved' ? 'success' : st === 'rejected' ? 'danger' : 'warning';
              return (
                <div key={fc.id} className="py-2 flex items-center justify-between gap-2 text-xs">
                  <div className="min-w-0">
                    <div className="font-semibold text-slate-900">
                      {formatIstDateDisplay(fc.claim_date, { compact: true })} · {Number(fc.distance_km || 0)} km
                    </div>
                    {fc.notes && <div className="text-slate-500 truncate">{fc.notes}</div>}
                  </div>
                  <StatusBadge label={st} tone={tone} />
                </div>
              );
            })}
          </div>
        )}
      </Card>

      {/* Account Actions */}
      <Card title="App Controls">
        <div className="flex flex-col gap-2.5">
          <Button variant="danger" icon="logout" className="w-full" onClick={logout}>
            Sign Out
          </Button>
        </div>
      </Card>
    </div>
  );
}

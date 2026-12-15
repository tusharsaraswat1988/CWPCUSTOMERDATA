import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { postStaffAction } from '../lib/apiClient';
import { useStaffAuth } from '../lib/staffAuthContext';
import { useSync } from '../lib/syncEngine';
import { Button, Card, StatusBadge } from '../components/ui';

export default function ProfilePage() {
  const { staff, logout } = useStaffAuth();
  const { queue, recentConfirmed, retryItem, dismissFailedItem, flushQueue, isOnline, syncing } = useSync();

  const historyQuery = useQuery({
    queryKey: ['staff-history', staff?.staffId],
    queryFn: () => postStaffAction('getStaffServiceHistory', { staffId: staff.staffId, limit: 25 }),
    enabled: Boolean(staff?.staffId),
    staleTime: 60_000,
    retry: false,
  });

  const history = historyQuery.data?.history || [];

  const syncTone = (s) => {
    if (s === 'server_confirmed') return 'success';
    if (s === 'sync_failed') return 'danger';
    if (s === 'waiting_sync') return 'info';
    return 'warning';
  };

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
          isOnline && queue.length > 0 && (
            <Button size="sm" variant="action" loading={syncing} onClick={() => flushQueue()}>
              Sync All
            </Button>
          )
        }
      >
        {queue.length === 0 && recentConfirmed.length === 0 ? (
          <p className="text-xs text-slate-500">All local actions are synchronized with the server.</p>
        ) : (
          <div className="space-y-2">
            {queue.map((item) => (
              <div key={item.clientMutationId} className="p-3 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-900">{item.label}</span>
                  <StatusBadge label={syncLabel(item.syncStatus)} tone={syncTone(item.syncStatus)} />
                </div>
                {item.lastError && (
                  <p className="text-xs text-rose-700 font-medium">{item.lastError}</p>
                )}
                {item.syncStatus === 'sync_failed' && (
                  <div className="flex gap-2">
                    <Button size="sm" variant="secondary" onClick={() => retryItem(item.clientMutationId)}>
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
      <Card title="Recent Completed History" subtitle="Last 25 server-recorded jobs">
        {historyQuery.isLoading ? (
          <div className="h-16 rounded-xl bg-slate-100 animate-pulse" />
        ) : history.length === 0 ? (
          <p className="text-xs text-slate-500">No recent completed history found.</p>
        ) : (
          <div className="divide-y divide-slate-100">
            {history.slice(0, 10).map((h, i) => (
              <div key={h.id || i} className="py-2 flex items-center justify-between gap-2 text-xs">
                <div>
                  <div className="font-semibold text-slate-900">{h.customerName || 'Customer'}</div>
                  <div className="text-slate-500">{h.serviceName || h.serviceCategory} · {h.serviceDate || '—'}</div>
                </div>
                <StatusBadge label={h.status || 'completed'} tone="success" />
              </div>
            ))}
          </div>
        )}
      </Card>

      {/* Coexistence & Account Actions */}
      <Card title="App Controls">
        <div className="flex flex-col gap-2.5">
          <a href="/staff">
            <Button variant="secondary" icon="swap_horiz" className="w-full">
              Switch to Classic Staff App
            </Button>
          </a>
          <Button variant="danger" icon="logout" className="w-full" onClick={logout}>
            Sign Out
          </Button>
        </div>
      </Card>
    </div>
  );
}

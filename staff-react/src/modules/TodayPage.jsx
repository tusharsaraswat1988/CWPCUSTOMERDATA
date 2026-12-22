import React, { useState } from 'react';
import { Link } from 'wouter';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { restStaffRequest, formatIstTime } from '../lib/apiClient';
import { useStaffAuth } from '../lib/staffAuthContext';
import { useSync } from '../lib/syncEngine';
import { useStaffRoster } from '../hooks/useStaffRoster';
import { Button, Card, StatusBadge, useToast } from '../components/ui';

export default function TodayPage() {
  const { staff } = useStaffAuth();
  const { roster, isLoading, error, refetch, meToday } = useStaffRoster();
  const { queue, pendingCount, failedCount, recentConfirmed, lastSyncedAt, syncing, flushQueue, isOnline } = useSync();
  const queryClient = useQueryClient();
  const toast = useToast();

  const attQuery = useQuery({
    queryKey: ['staff-attendance', staff?.staffId],
    queryFn: () => restStaffRequest('/api/v1/workforce/me/attendance'),
    staleTime: 30_000,
    retry: false,
  });

  const assignmentsQuery = useQuery({
    queryKey: ['staff-assignments', staff?.staffId],
    queryFn: () => restStaffRequest('/api/v1/workforce/me/assignments'),
    staleTime: 30_000,
    retry: false,
  });

  const [acceptingId, setAcceptingId] = useState(null);

  async function acceptAssignment(assignmentId) {
    setAcceptingId(assignmentId);
    try {
      await restStaffRequest(`/api/v1/workforce/me/assignments/${encodeURIComponent(assignmentId)}/accept`, {
        method: 'POST',
        body: {},
      });
      toast.success('Assignment accepted.');
      await queryClient.invalidateQueries({ queryKey: ['staff-assignments'] });
    } catch (/** @type {any} */ err) {
      toast.error(err?.message || 'Unable to accept assignment.');
    } finally {
      setAcceptingId(null);
    }
  }

  const pendingAssignments = (assignmentsQuery.data?.assignments || []).filter(
    (a) => String(a.acceptance_status || a.acceptanceStatus || '').toLowerCase() === 'pending'
  );

  const dccJobs = roster?.dailyCarCleaning || [];
  const otherJobs = roster?.otherJobs || [];

  // Merge pending local queue status onto jobs so staff see "Saved locally / Waiting for sync"
  const queuedByVehicle = new Map();
  const queuedByJob = new Map();
  for (const item of queue) {
    if (item.payload?.vehicleId) queuedByVehicle.set(String(item.payload.vehicleId), item);
    if (item.payload?.jobId) queuedByJob.set(String(item.payload.jobId), item);
  }

  const isDccStopped = (j) => Boolean(j.isStopped || String(j.serviceStatus || '').toLowerCase() === 'stopped');
  const isDccCancelled = (j) => String(j.status || '').toLowerCase() === 'cancelled';

  const isDccHandled = (j) => {
    const st = String(j.status || '').toLowerCase();
    const qItem = queuedByVehicle.get(String(j.vehicleId));
    return (
      st === 'completed' ||
      st === 'verified' ||
      st === 'car_not_available' ||
      st === 'car_not_present' ||
      st === 'customer_skipped' ||
      st === 'missed' ||
      st === 'cancelled' ||
      Boolean(j.completedToday) ||
      Boolean(j.carNotAvailable) ||
      Boolean(qItem && qItem.syncStatus !== 'sync_failed')
    );
  };

  const activeDccJobs = dccJobs.filter((j) => !isDccStopped(j) && !isDccCancelled(j));
  const completedDcc = activeDccJobs.filter(isDccHandled).length;
  const totalDcc = activeDccJobs.length;
  const pct = totalDcc > 0 ? Math.round((completedDcc / totalDcc) * 100) : 0;

  const nextDccStop = activeDccJobs.find((j) => !isDccHandled(j));
  const nextSpecialJob = otherJobs.find((j) => {
    const st = String(j.status || '').toLowerCase();
    const qItem = queuedByJob.get(String(j.jobId || j.id));
    return st !== 'completed' && st !== 'verified' && st !== 'cancelled' && st !== 'failed' && !(qItem && qItem.syncStatus !== 'sync_failed');
  });

  const attRec = attQuery.data?.record || meToday?.attendance || null;
  const pendingCheckin = queue.some((q) => q.kind === 'attendance_checkin' && q.syncStatus !== 'sync_failed');
  const checkedIn = Boolean(attRec?.checkin_at || pendingCheckin);

  if (isLoading) {
    return (
      <div className="space-y-3" aria-busy="true">
        <div className="h-24 rounded-2xl bg-slate-200 animate-pulse" />
        <div className="h-36 rounded-2xl bg-slate-100 animate-pulse" />
      </div>
    );
  }

  if (error && !roster) {
    return (
      <Card title="Unable to load today's work">
        <p className="text-xs text-rose-700 mb-3">{error.message}</p>
        <Button size="sm" onClick={() => refetch()}>Retry</Button>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {/* Staff Identity & Attendance Status */}
      <Card
        title={staff?.staffName || 'Field Operations'}
        subtitle={`ID: ${staff?.staffId || '—'}${meToday?.profile?.zoneName ? ` · Zone: ${meToday.profile.zoneName}` : ''}`}
        actions={
          <StatusBadge
            label={checkedIn ? (pendingCheckin ? 'Checked In (Queued)' : 'Checked In') : 'Check-In Required'}
            tone={checkedIn ? 'success' : 'warning'}
          />
        }
      >
        <div className="flex items-center justify-between gap-3 text-xs text-slate-600">
          <span>
            {attRec?.checkin_at
              ? `Punched in at ${formatIstTime(attRec.checkin_at)}`
              : pendingCheckin
              ? 'Check-in saved locally, waiting for sync'
              : 'Tap Attendance to punch in before starting field stops.'}
          </span>
          <Link href="/attendance" className="inline-block shrink-0">
            <Button size="sm" variant={checkedIn ? 'secondary' : 'primary'}>
              {checkedIn ? 'Attendance' : 'Check In'}
            </Button>
          </Link>
        </div>
      </Card>

      {/* Pending Operational Assignments */}
      {pendingAssignments.length > 0 && (
        <Card title="New Shift / Route Assignments" subtitle="Tap accept to confirm receipt">
          <div className="space-y-2">
            {pendingAssignments.map((a) => (
              <div key={a.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2 text-xs">
                <div>
                  <div className="font-semibold text-slate-900">
                    {a.team_name || a.assignment_type || 'Operational Assignment'}
                  </div>
                  <div className="text-slate-500">
                    Date: {String(a.assignment_date || '').slice(0, 10)}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="primary"
                  loading={acceptingId === a.id}
                  onClick={() => acceptAssignment(a.id)}
                >
                  Accept
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Route Progress */}
      <Card
        title="Route Progress"
        subtitle={roster?.source === 'offline_cache' ? `Cached offline (${roster.cachedAt ? formatIstTime(roster.cachedAt, { compact: true }) : 'local'})` : "Today's authorized DCC & service roster"}
        actions={<span className="text-sm font-bold text-slate-900">{completedDcc} / {totalDcc} ({pct}%)</span>}
      >
        <div className="w-full h-3 rounded-full bg-slate-100 overflow-hidden">
          <div
            className="h-full rounded-full bg-[#0E141B] transition-all duration-300"
            style={{ width: `${pct}%`, borderRight: pct > 0 ? '3px solid #05EAF5' : undefined }}
          />
        </div>
        <div className="grid grid-cols-3 gap-2 mt-3 text-center">
          <div className="p-2 rounded-xl bg-slate-50">
            <div className="text-lg font-bold text-slate-900">{totalDcc - completedDcc}</div>
            <div className="text-[11px] text-slate-500">Pending DCC</div>
          </div>
          <div className="p-2 rounded-xl bg-emerald-50">
            <div className="text-lg font-bold text-emerald-700">{completedDcc}</div>
            <div className="text-[11px] text-emerald-700">Done Today</div>
          </div>
          <div className="p-2 rounded-xl bg-sky-50">
            <div className="text-lg font-bold text-sky-700">{otherJobs.length}</div>
            <div className="text-[11px] text-sky-700">Special Jobs</div>
          </div>
        </div>
      </Card>

      {/* Next Actionable Stop */}
      <Card
        title="Next Actionable Stop"
        subtitle={nextDccStop ? 'Daily Car Cleaning Route' : nextSpecialJob ? 'Assigned Service Job' : 'All assigned stops handled'}
        actions={
          <Link href="/jobs" className="inline-block shrink-0">
            <Button size="sm" variant="ghost">All Jobs</Button>
          </Link>
        }
      >
        {nextDccStop ? (
          <div className="space-y-3">
            <div>
              <div className="text-base font-bold text-slate-900">{nextDccStop.customerName}</div>
              <div className="text-xs font-semibold text-blue-700 mt-0.5">
                {nextDccStop.vehicle || 'Vehicle'} {nextDccStop.carMake ? `· ${nextDccStop.carMake}` : ''}
              </div>
              {nextDccStop.address && <p className="text-xs text-slate-600 mt-1">{nextDccStop.address}</p>}
            </div>
            <Link href="/jobs" className="block w-full">
              <Button variant="primary" size="lg" icon="photo_camera" className="w-full">
                Open Stop &amp; Capture Proof
              </Button>
            </Link>
          </div>
        ) : nextSpecialJob ? (
          <div className="space-y-3">
            <div>
              <div className="text-base font-bold text-slate-900">{nextSpecialJob.customerName}</div>
              <div className="text-xs font-semibold text-blue-700 mt-0.5">
                {nextSpecialJob.serviceType || 'Service Job'} · {nextSpecialJob.status}
              </div>
            </div>
            <Link href="/jobs?tab=special" className="block w-full">
              <Button variant="primary" size="lg" icon="play_arrow" className="w-full">
                Open Assigned Job
              </Button>
            </Link>
          </div>
        ) : (
          <p className="text-sm text-emerald-700 font-semibold py-2 text-center">
            All assigned stops for today are completed or queued.
          </p>
        )}
      </Card>

      {/* Sync Status Card */}
      <Card
        title="Sync & Queue Status"
        subtitle={isOnline ? 'Connected to CWP Server' : 'Offline Mode — IndexedDB Active'}
        actions={
          failedCount > 0 ? (
            <Link href="/jobs" className="inline-block shrink-0">
              <Button size="sm" variant="danger">
                Review Failed ({failedCount})
              </Button>
            </Link>
          ) : isOnline && pendingCount > 0 ? (
            <Button size="sm" variant="action" loading={syncing} onClick={() => flushQueue()}>
              Sync Now ({pendingCount})
            </Button>
          ) : null
        }
      >
        <div className="text-xs text-slate-600 space-y-1">
          <div>Waiting for sync: <strong>{pendingCount - failedCount}</strong> · Sync failed: <strong className={failedCount ? 'text-rose-600' : ''}>{failedCount}</strong></div>
          {lastSyncedAt && (
            <div className="text-slate-500">
              Last synced: <strong>{formatIstTime(lastSyncedAt)} IST</strong>
            </div>
          )}
          {recentConfirmed.length > 0 && (
            <div className="text-emerald-700">
              Latest server confirmed: <strong>{recentConfirmed[0].label}</strong>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}

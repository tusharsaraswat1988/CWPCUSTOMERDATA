import React, { useState } from 'react';
import { useLocation } from 'wouter';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { restStaffRequest, formatIstTime } from '../lib/apiClient';
import { useStaffAuth } from '../lib/staffAuthContext';
import { useI18n } from '../lib/i18n';
import { useSync } from '../lib/syncEngine';
import { useStaffRoster } from '../hooks/useStaffRoster';
import { Button, Card, StatusBadge, useToast } from '../components/ui';

export default function TodayPage() {
  const { staff } = useStaffAuth();
  const { t } = useI18n();
  const { roster, isLoading, error, refetch, meToday } = useStaffRoster();
  const { queue, pendingCount, failedCount, recentConfirmed, lastSyncedAt, syncing, flushQueue, isOnline } = useSync();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [, setLocation] = useLocation();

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
      toast.success(t('today.assignmentAccepted'));
      await queryClient.invalidateQueries({ queryKey: ['staff-assignments'] });
    } catch (/** @type {any} */ err) {
      toast.error(err?.message || t('today.assignmentAcceptError'));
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

  const isSpecialCancelled = (j) => String(j.status || '').toLowerCase() === 'cancelled';
  const isSpecialHandled = (j) => {
    const st = String(j.status || '').toLowerCase();
    const qItem = queuedByJob.get(String(j.jobId || j.id));
    return st === 'completed' || st === 'verified' || st === 'cancelled' || st === 'failed' || Boolean(qItem && qItem.syncStatus !== 'sync_failed');
  };
  const activeSpecialJobs = otherJobs.filter((j) => !isSpecialCancelled(j));
  const totalAssignedAll = dccJobs.length + otherJobs.length;
  const totalCancelledAll = dccJobs.filter(isDccCancelled).length + otherJobs.filter(isSpecialCancelled).length;
  const totalActiveAll = activeDccJobs.length + activeSpecialJobs.length;
  const remainingAll = (totalDcc - completedDcc) + activeSpecialJobs.filter((j) => !isSpecialHandled(j)).length;
  const hasPendingSync = pendingCount > 0;

  let dashboardState = 'active';
  if (totalAssignedAll === 0) {
    dashboardState = hasPendingSync ? 'pending_sync' : 'no_assignments';
  } else if (totalActiveAll === 0 && totalCancelledAll > 0) {
    dashboardState = 'all_cancelled';
  } else if (remainingAll === 0) {
    dashboardState = hasPendingSync ? 'pending_sync' : 'all_completed';
  }

  const nextDccStop = activeDccJobs.find((j) => !isDccHandled(j));
  const nextSpecialJob = activeSpecialJobs.find((j) => !isSpecialHandled(j));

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
      <Card title={t('today.unableToLoad')}>
        <p className="text-xs text-rose-700 mb-3">{error.message}</p>
        <Button size="sm" onClick={() => refetch()}>{t('today.retry')}</Button>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      {/* Staff Identity & Attendance Status */}
      <Card
        title={staff?.staffName || t('today.fieldOperations')}
        subtitle={`ID: ${staff?.staffId || '—'}${meToday?.profile?.zoneName ? ` · Zone: ${meToday.profile.zoneName}` : ''}`}
        actions={
          <StatusBadge
            label={checkedIn ? (pendingCheckin ? t('today.checkedInPending') : t('today.checkedIn')) : t('today.checkIn')}
            tone={checkedIn ? 'success' : 'warning'}
          />
        }
      >
        <div className="flex items-center justify-between gap-3 text-xs text-slate-600">
          <span>
            {attRec?.checkin_at
              ? t('today.checkedInAt', { time: formatIstTime(attRec.checkin_at) })
              : pendingCheckin
              ? t('today.checkinSavedLocal')
              : t('today.tapCheckIn')}
          </span>
          <Button size="sm" variant={checkedIn ? 'secondary' : 'primary'} className="shrink-0" onClick={() => setLocation('/attendance')}>
            {checkedIn ? t('today.attendance') : t('today.checkIn')}
          </Button>
        </div>
      </Card>

      {/* Pending Operational Assignments */}
      {pendingAssignments.length > 0 && (
        <Card title={t('today.newShiftAssignments')} subtitle={t('today.tapAccept')}>
          <div className="space-y-2">
            {pendingAssignments.map((a) => (
              <div key={a.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2 text-xs">
                <div>
                  <div className="font-semibold text-slate-900">
                    {a.team_name || a.assignment_type || 'Operational Assignment'}
                  </div>
                  <div className="text-slate-500">
                    {String(a.assignment_date || '').slice(0, 10)}
                  </div>
                </div>
                <Button
                  size="sm"
                  variant="primary"
                  loading={acceptingId === a.id}
                  onClick={() => acceptAssignment(a.id)}
                >
                  {t('today.accept')}
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}

      {/* Today's Progress */}
      <Card
        title={t('today.progress')}
        subtitle={roster?.source === 'offline_cache' ? t('today.savedOnPhone', { time: roster.cachedAt ? formatIstTime(roster.cachedAt, { compact: true }) : 'local' }) : t('today.assignedWork')}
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
            <div className="text-[11px] text-slate-500">{t('today.remaining')}</div>
          </div>
          <div className="p-2 rounded-xl bg-emerald-50">
            <div className="text-lg font-bold text-emerald-700">{completedDcc}</div>
            <div className="text-[11px] text-emerald-700">{t('today.completed')}</div>
          </div>
          <div className="p-2 rounded-xl bg-sky-50">
            <div className="text-lg font-bold text-sky-700">{otherJobs.length}</div>
            <div className="text-[11px] text-sky-700">{t('today.serviceJobs')}</div>
          </div>
        </div>
      </Card>

      {/* Next Job */}
      <Card
        title={t('today.nextJob')}
        subtitle={
          nextDccStop
            ? t('today.dcc')
            : nextSpecialJob
            ? t('today.assignedServiceJob')
            : dashboardState === 'no_assignments'
            ? t('today.stateNoAssignments')
            : dashboardState === 'all_cancelled'
            ? t('today.stateAllCancelled')
            : dashboardState === 'pending_sync'
            ? t('today.statePendingSync', { count: pendingCount })
            : t('today.stateAllCompleted')
        }
        actions={
          <Button size="sm" variant="ghost" className="shrink-0" onClick={() => setLocation('/jobs')}>
            {t('today.allJobs')}
          </Button>
        }
      >
        {nextDccStop ? (
          <div className="space-y-3">
            <div>
              <div className="text-base font-bold text-slate-900">{nextDccStop.customerName}</div>
              <div className="text-xs font-semibold text-blue-700 mt-0.5">
                {nextDccStop.vehicle || 'Vehicle'} {nextDccStop.carMake ? `· ${nextDccStop.carMake}` : ''}
              </div>
              {nextDccStop.houseUnitDetails ? (
                <div className="text-xs text-slate-600 mt-1 space-y-0.5">
                  <p className="font-semibold text-slate-700">
                    {[nextDccStop.locationLabel || 'Home', nextDccStop.addressTypeLabel].filter(Boolean).join(' · ')}
                  </p>
                  <p>{nextDccStop.houseUnitDetails}{nextDccStop.locality ? `, ${nextDccStop.locality}` : ''}</p>
                  {nextDccStop.landmark && <p className="text-[11px] text-slate-500">Landmark: {nextDccStop.landmark}</p>}
                  {nextDccStop.gateEntryInstructions && <p className="text-[11px] text-amber-800">Entry: {nextDccStop.gateEntryInstructions}</p>}
                  {nextDccStop.parkingDetails && <p className="text-[11px] text-sky-800">Parking: {nextDccStop.parkingDetails}</p>}
                </div>
              ) : (
                nextDccStop.address && <p className="text-xs text-slate-600 mt-1">{nextDccStop.address}</p>
              )}
            </div>
            <Button variant="primary" size="lg" icon="photo_camera" className="w-full" onClick={() => setLocation('/jobs')}>
              {t('today.openCompleteStop')}
            </Button>
          </div>
        ) : nextSpecialJob ? (
          <div className="space-y-3">
            <div>
              <div className="text-base font-bold text-slate-900">{nextSpecialJob.customerName}</div>
              <div className="text-xs font-semibold text-blue-700 mt-0.5">
                {nextSpecialJob.serviceType || 'Service Job'} · {String(nextSpecialJob.status || '').replace(/_/g, ' ')}
              </div>
              {nextSpecialJob.houseUnitDetails ? (
                <div className="text-xs text-slate-600 mt-1 space-y-0.5">
                  <p className="font-semibold text-slate-700">
                    {[nextSpecialJob.locationLabel || 'Home', nextSpecialJob.addressTypeLabel].filter(Boolean).join(' · ')}
                  </p>
                  <p>{nextSpecialJob.houseUnitDetails}{nextSpecialJob.locality ? `, ${nextSpecialJob.locality}` : ''}</p>
                  {nextSpecialJob.landmark && <p className="text-[11px] text-slate-500">Landmark: {nextSpecialJob.landmark}</p>}
                </div>
              ) : (
                nextSpecialJob.address && <p className="text-xs text-slate-600 mt-1">{nextSpecialJob.address}</p>
              )}
            </div>
            <Button variant="primary" size="lg" icon="play_arrow" className="w-full" onClick={() => setLocation('/jobs?tab=special')}>
              {t('today.openAssignedJob')}
            </Button>
          </div>
        ) : dashboardState === 'no_assignments' ? (
          <p className="text-sm text-slate-600 font-medium py-2 text-center">
            {t('today.stateNoAssignments')}
          </p>
        ) : dashboardState === 'all_cancelled' ? (
          <p className="text-sm text-amber-800 font-medium py-2 text-center">
            {t('today.stateAllCancelled')}
          </p>
        ) : dashboardState === 'pending_sync' ? (
          <p className="text-sm text-sky-800 font-medium py-2 text-center">
            {t('today.statePendingSync', { count: pendingCount })}
          </p>
        ) : (
          <p className="text-sm text-emerald-700 font-semibold py-2 text-center">
            {t('today.stateAllCompleted')}
          </p>
        )}
      </Card>

      {/* Updates & Connection Status */}
      <Card
        title={t('today.updatesConnection')}
        subtitle={isOnline ? t('shell.connected') : t('today.offlineSaved')}
        actions={
          failedCount > 0 ? (
            <Button size="sm" variant="danger" className="shrink-0" onClick={() => setLocation('/profile')}>
              {t('today.review', { count: failedCount })}
            </Button>
          ) : isOnline && pendingCount > 0 ? (
            <Button size="sm" variant="action" loading={syncing} onClick={() => flushQueue()}>
              {t('today.syncNowCount', { count: pendingCount })}
            </Button>
          ) : null
        }
      >
        <div className="text-xs text-slate-600 space-y-1">
          <div>{t('today.pendingUpdatesLabel')} <strong>{pendingCount - failedCount}</strong> · {t('today.needsAttentionLabel')} <strong className={failedCount ? 'text-rose-600' : ''}>{failedCount}</strong></div>
          {lastSyncedAt && (
            <div className="text-slate-500">
              {t('today.lastSynced')} <strong>{formatIstTime(lastSyncedAt)}</strong>
            </div>
          )}
          {recentConfirmed.length > 0 && (
            <div className="text-emerald-700">
              {t('today.lastSaved')} <strong>{recentConfirmed[0].label}</strong>
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}

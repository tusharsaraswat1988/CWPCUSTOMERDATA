import React, { useState } from 'react';
import { useLocation } from 'wouter';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { restStaffRequest, isNetworkOfflineError } from '../lib/apiClient';
import { formatStaffDateDisplay, formatStaffTimeDisplay } from '../lib/dateTime';
import { loadAuthorizedSolarVisits, saveAuthorizedSolarVisits } from '../lib/offlineStore';
import { useStaffAuth } from '../lib/staffAuthContext';
import { useI18n } from '../lib/i18n';
import { useSync } from '../lib/syncEngine';
import { useStaffRoster } from '../hooks/useStaffRoster';
import { Button, Card, StatusBadge, useToast } from '../components/ui';

export default function TodayPage() {
  const { staff, isAuthenticated } = useStaffAuth();
  const { lang, t } = useI18n();
  const { roster, isLoading, error, refetch, meToday } = useStaffRoster();
  const { queue, pendingCount, failedCount, syncing, flushQueue, isOnline } = useSync();
  const queryClient = useQueryClient();
  const toast = useToast();
  const [, setLocation] = useLocation();

  const attQuery = useQuery({
    queryKey: ['staff-attendance', staff?.staffId],
    enabled: Boolean(isAuthenticated && staff?.staffId),
    queryFn: () => restStaffRequest('/api/v1/workforce/me/attendance'),
    staleTime: 30_000,
    retry: false,
  });

  // Strict D-18 compliant operational reminder: pending customer cash to hand over to office (no salary/advance data).
  const pendingHandoversQuery = useQuery({
    queryKey: ['staff-pending-handovers', staff?.staffId],
    enabled: Boolean(isAuthenticated && staff?.staffId),
    queryFn: () => restStaffRequest('/api/v1/workforce/me/pending-handovers'),
    staleTime: 30_000,
    retry: false,
  });
  const pendingHandoverItems = pendingHandoversQuery.data?.items || [];
  const pendingHandoverTotal = Number(pendingHandoversQuery.data?.totalPendingAmount || 0);

  const effectiveCaps = Array.isArray(roster?.serviceCapabilities) && roster.serviceCapabilities.length > 0
    ? roster.serviceCapabilities
    : (staff?.serviceCapabilities || []);
  const canSolar = effectiveCaps.some((c) =>
    ['solar', 'solar_cleaning', 'solar_panel_cleaning'].includes(String(c).toLowerCase())
  );

  const solarVisitsQuery = useQuery({
    queryKey: ['staffSolarVisits', staff?.staffId],
    enabled: Boolean(isAuthenticated && staff?.staffId && canSolar),
    queryFn: async () => {
      try {
        const res = await restStaffRequest('/api/v1/workforce/me/solar-visits');
        const list = Array.isArray(res?.visits) ? res.visits : [];
        if (staff?.staffId) await saveAuthorizedSolarVisits(staff.staffId, list);
        return { visits: list, source: 'server' };
      } catch (err) {
        if (isNetworkOfflineError(err) && staff?.staffId) {
          const cached = await loadAuthorizedSolarVisits(staff.staffId);
          if (cached) return { visits: cached, source: 'offline_cache' };
        }
        throw err;
      }
    },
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
      await queryClient.invalidateQueries({ queryKey: ['staff-today-v1'] });
    } catch (/** @type {any} */ err) {
      toast.error(err?.message || t('today.assignmentAcceptError'));
    } finally {
      setAcceptingId(null);
    }
  }

  const pendingAssignments = (meToday?.assignments || []).filter(
    (a) => String(a.acceptance_status || a.acceptanceStatus || '').toLowerCase() === 'pending'
  );

  const dccJobs = roster?.dailyCarCleaning || [];
  const otherJobs = roster?.otherJobs || [];
  const solarVisits = solarVisitsQuery.data?.visits || [];

  const queuedByVehicle = new Map();
  const queuedByJob = new Map();
  const queuedBySolar = new Map();
  for (const item of queue) {
    if (item.payload?.vehicleId) queuedByVehicle.set(String(item.payload.vehicleId), item);
    if (item.payload?.jobId) queuedByJob.set(String(item.payload.jobId), item);
    if (item.payload?.visitId) queuedBySolar.set(String(item.payload.visitId), item);
  }

  const isDccStopped = (j) => Boolean(j.isStopped || String(j.serviceStatus || '').toLowerCase() === 'stopped');
  const isDccCancelled = (j) => String(j.status || '').toLowerCase() === 'cancelled';

  const classifyDccOutcome = (j) => {
    const st = String(j.status || '').toLowerCase();
    const qItem = queuedByVehicle.get(String(j.vehicleId));
    if (st === 'car_not_available' || st === 'car_not_present' || st === 'customer_skipped' || st === 'missed' || j.carNotAvailable) {
      return 'exception';
    }
    if (qItem && qItem.syncStatus !== 'sync_failed' && qItem.syncStatus !== 'sync_conflict') {
      return 'pending_sync';
    }
    if (st === 'completed' || st === 'verified' || Boolean(j.completedToday)) {
      return 'completed';
    }
    return 'remaining';
  };

  const classifySpecialOutcome = (j) => {
    const st = String(j.status || '').toLowerCase();
    const qItem = queuedByJob.get(String(j.jobId || j.id));
    if (st === 'failed') return 'exception';
    if (qItem && qItem.syncStatus !== 'sync_failed' && qItem.syncStatus !== 'sync_conflict') return 'pending_sync';
    if (st === 'completed' || st === 'verified') return 'completed';
    return 'remaining';
  };

  const classifySolarOutcome = (v) => {
    const st = String(v.work_status || '').toLowerCase();
    const qItem = queuedBySolar.get(String(v.id));
    if (st === 'customer_unavailable' || st === 'company_missed') return 'exception';
    if (qItem && qItem.syncStatus !== 'sync_failed' && qItem.syncStatus !== 'sync_conflict') return 'pending_sync';
    if (st === 'completed') return 'completed';
    return 'remaining';
  };

  const activeDccJobs = dccJobs.filter((j) => !isDccStopped(j) && !isDccCancelled(j));
  const activeSpecialJobs = otherJobs.filter((j) => String(j.status || '').toLowerCase() !== 'cancelled');
  const activeSolarVisits = solarVisits.filter((v) => String(v.work_status || '').toLowerCase() !== 'cancelled');

  let completedCount = 0;
  let pendingSyncJobsCount = 0;
  let exceptionCount = 0;
  let remainingCount = 0;

  for (const j of activeDccJobs) {
    const out = classifyDccOutcome(j);
    if (out === 'completed') completedCount++;
    else if (out === 'pending_sync') pendingSyncJobsCount++;
    else if (out === 'exception') exceptionCount++;
    else remainingCount++;
  }
  for (const j of activeSpecialJobs) {
    const out = classifySpecialOutcome(j);
    if (out === 'completed') completedCount++;
    else if (out === 'pending_sync') pendingSyncJobsCount++;
    else if (out === 'exception') exceptionCount++;
    else remainingCount++;
  }
  for (const v of activeSolarVisits) {
    const out = classifySolarOutcome(v);
    if (out === 'completed') completedCount++;
    else if (out === 'pending_sync') pendingSyncJobsCount++;
    else if (out === 'exception') exceptionCount++;
    else remainingCount++;
  }

  const totalEligible = activeDccJobs.length + activeSpecialJobs.length + activeSolarVisits.length;
  const handledCount = completedCount + exceptionCount;
  const pct = totalEligible > 0 ? Math.round((handledCount / totalEligible) * 100) : 0;

  const totalCancelledAll =
    dccJobs.filter(isDccCancelled).length +
    otherJobs.filter((j) => String(j.status || '').toLowerCase() === 'cancelled').length +
    solarVisits.filter((v) => String(v.work_status || '').toLowerCase() === 'cancelled').length;
  const totalAssignedAll = dccJobs.length + otherJobs.length + solarVisits.length;
  const hasPendingSync = pendingCount > 0;

  let dashboardState = 'active';
  if (totalAssignedAll === 0) {
    dashboardState = hasPendingSync ? 'pending_sync' : 'no_assignments';
  } else if (totalEligible === 0 && totalCancelledAll > 0) {
    dashboardState = 'all_cancelled';
  } else if (remainingCount === 0) {
    dashboardState = hasPendingSync ? 'pending_sync' : 'all_completed';
  }

  const nextDccStop = activeDccJobs.find((j) => classifyDccOutcome(j) === 'remaining');
  const nextSpecialJob = activeSpecialJobs.find((j) => classifySpecialOutcome(j) === 'remaining');
  const nextSolarVisit = activeSolarVisits.find((v) => classifySolarOutcome(v) === 'remaining');

  const attRec = attQuery.data?.record || meToday?.attendance || null;
  const pendingCheckin = queue.some((q) => q.kind === 'attendance_checkin' && q.syncStatus !== 'sync_failed');
  const pendingCheckout = queue.some((q) => q.kind === 'attendance_checkout' && q.syncStatus !== 'sync_failed');
  const checkedIn = Boolean(attRec?.checkin_at || pendingCheckin);
  const checkedOut = Boolean(attRec?.checkout_at || pendingCheckout);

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
        <p className="text-xs text-rose-700 mb-3">{t('today.loadHelp')}</p>
        <Button size="sm" onClick={() => refetch()}>{t('today.retry')}</Button>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <h1 className="sr-only">{t('nav.today')}</h1>
      {/* Compact Read-Only Attendance Status Strip (no duplicate Attendance CTA) */}
      <Card
        title={t('today.dutyTitle')}
        subtitle={`ID: ${staff?.staffId || '—'}${meToday?.profile?.zoneName ? ` · ${meToday.profile.zoneName}` : ''}`}
        actions={
          <StatusBadge
            label={
              checkedOut
                ? pendingCheckout
                  ? t('att.checkedOutPending')
                  : t('att.checkedOut')
                : checkedIn
                ? pendingCheckin
                  ? t('today.checkedInPending')
                  : t('today.checkedIn')
                : t('att.notCheckedIn')
            }
            tone={checkedOut ? 'info' : checkedIn ? 'success' : 'warning'}
          />
        }
      >
        <div className="text-xs text-slate-600 space-y-1">
          <div>
            {attRec?.checkin_at
              ? t('today.checkedInAt', { time: formatStaffTimeDisplay(attRec.checkin_at, lang) })
              : pendingCheckin
              ? t('today.checkinSavedLocal')
              : t('today.tapCheckIn')}
          </div>
          {attRec?.checkout_at && (
            <div>{t('today.checkoutAt', { time: formatStaffTimeDisplay(attRec.checkout_at, lang) })}</div>
          )}
          {(staff?.shiftStartTime && staff?.shiftEndTime) && (
            <div className="text-[11px] text-slate-500">
              {t('today.shiftWindow', { start: staff.shiftStartTime, end: staff.shiftEndTime })}
            </div>
          )}
        </div>
        {!checkedIn && !checkedOut && <Button variant="success" size="lg" icon="how_to_reg" className="w-full mt-3" onClick={() => setLocation('/attendance')}>{t('today.checkIn')}</Button>}
      </Card>


      {pendingHandoversQuery.isError && <Card title={t('today.cashUnavailable')}><Button size="sm" onClick={() => pendingHandoversQuery.refetch()}>{t('today.retry')}</Button></Card>}
      {pendingHandoverItems.length > 0 && (
        <Card
          title={lang === 'hi' ? 'ऑफिस में जमा करने वाला कैश' : 'Cash to Hand Over to Office'}
          subtitle={
            lang === 'hi'
              ? `${pendingHandoverItems.length} पेमेंट बाकी · कुल ₹${pendingHandoverTotal.toLocaleString('en-IN')}`
              : `${pendingHandoverItems.length} payment(s) pending · Total ₹${pendingHandoverTotal.toLocaleString('en-IN')}`
          }
          actions={<StatusBadge label={lang === 'hi' ? 'बाकी' : 'Pending'} tone="warning" />}
        >
          <div className="space-y-2">
            {pendingHandoverItems.map((item) => (
              <div
                key={item.id}
                className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs"
              >
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900 truncate">{item.customer_name || 'Customer'}</div>
                  <div className="text-[11px] text-slate-600">
                    {item.receipt_number} · {item.staff_collection_channel === 'staff_account'
                      ? (lang === 'hi' ? 'आपके अकाउंट में' : 'Staff UPI/Acct')
                      : (lang === 'hi' ? 'कैश' : 'Cash')}
                  </div>
                </div>
                <div className="font-bold text-amber-900 tabular-nums shrink-0">
                  ₹{Number(item.amount || 0).toLocaleString('en-IN')}
                </div>
              </div>
            ))}
          </div>
          <p className="mt-2 text-[11px] text-slate-500">
            {lang === 'hi'
              ? 'ऑफिस में पैसे जमा करने के बाद मैनेजर इसे कन्फर्म करेंगे।'
              : 'Your manager will confirm once this amount is handed over to the office.'}
          </p>
        </Card>
      )}

      {/* Pending Operational Assignments */}
      {pendingAssignments.length > 0 && (
        <Card title={t('today.newShiftAssignments')} subtitle={t('today.tapAccept')}>
          <div className="space-y-2">
            {pendingAssignments.map((a) => (
              <div key={a.id} className="p-3 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2 text-xs">
                <div>
                  <div className="font-semibold text-slate-900">
                    {a.team_name || a.assignment_type || t('today.newShiftAssignments')}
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

      {/* Unified Today's Progress */}
      <Card
        title={t('today.progress')}
        subtitle={roster?.source === 'offline_cache' ? t('today.savedOnPhone', { time: roster.cachedAt ? formatStaffTimeDisplay(roster.cachedAt, lang, { compact: true }) : 'local' }) : t('today.assignedWork')}
        actions={<span className="text-sm font-bold text-slate-900">{totalEligible > 0 ? `${handledCount} / ${totalEligible} (${pct}%)` : t('today.noWork')}</span>}
      >
        <div className="w-full h-3 rounded-full bg-slate-100 overflow-hidden">
          <div
            className="h-full rounded-full bg-[#0E141B] transition-all duration-300"
            style={{ width: `${pct}%`, borderRight: pct > 0 ? '3px solid #05EAF5' : undefined }}
          />
        </div>
        <div className="grid grid-cols-3 gap-2 mt-3 text-center">
          <div className="p-2 rounded-xl bg-slate-50">
            <div className="text-lg font-bold text-slate-900">{remainingCount}</div>
            <div className="text-[11px] text-slate-500">{t('today.remaining')}</div>
          </div>
          <div className="p-2 rounded-xl bg-emerald-50">
            <div className="text-lg font-bold text-emerald-700">{completedCount}</div>
            <div className="text-[11px] text-emerald-700">{t('today.completed')}</div>
          </div>
          <div className="p-2 rounded-xl bg-amber-50">
            <div className="text-lg font-bold text-amber-800">{exceptionCount}</div>
            <div className="text-[11px] text-amber-800">{t('today.exceptions')}</div>
          </div>
        </div>
        {pendingSyncJobsCount > 0 && (
          <div role="status" className="mt-2.5 rounded-xl bg-sky-50 border border-sky-200 px-3 py-2 text-xs text-sky-900 font-medium flex items-center justify-between gap-2">
            <span>{pendingSyncJobsCount} {lang === 'hi' ? 'कार्य फ़ोन में सहेजे गए — सिंक की प्रतीक्षा में' : 'job update(s) saved locally — waiting for server confirmation'}</span>
            <StatusBadge label={t('jobs.statusWaitingSync')} tone="warning" />
          </div>
        )}
      </Card>

      {nextSpecialJob && nextDccStop && (
        <Card
          title={t('today.assignedServiceJob')}
          subtitle={[
            nextSpecialJob.serviceType || nextSpecialJob.categoryName || t('today.assignedServiceJob'),
            nextSpecialJob.scheduledDate ? formatStaffDateDisplay(nextSpecialJob.scheduledDate, lang, { compact: true }) : '',
            nextSpecialJob.scheduledTime ? formatStaffTimeDisplay(nextSpecialJob.scheduledTime, lang, { includeSeconds: false }) : '',
          ].filter(Boolean).join(' · ')}
          actions={
            <StatusBadge
              label={`${activeSpecialJobs.filter((j) => classifySpecialOutcome(j) === 'remaining').length} ${t('today.remaining')}`}
              tone="info"
              className="whitespace-nowrap shrink-0"
            />
          }
        >
          <p className="text-sm font-bold text-slate-900">{nextSpecialJob.customerName}</p>
          {nextSpecialJob.vehicle && (
            <p className="text-xs font-semibold text-blue-700 mt-0.5">{nextSpecialJob.vehicle}</p>
          )}
          <Button
            variant="action"
            icon="local_car_wash"
            className="mt-2.5 w-full"
            onClick={() => setLocation(`/jobs?tab=special&jobId=${encodeURIComponent(String(nextSpecialJob.jobId || nextSpecialJob.id || ''))}`)}
          >
            {t('today.openAssignedJob')}
          </Button>
        </Card>
      )}

      {/* Next Actionable Job */}
      <Card
        title={t('today.nextJob')}
        subtitle={
          nextDccStop
            ? t('today.dcc')
            : nextSpecialJob
            ? t('today.assignedServiceJob')
            : nextSolarVisit
            ? t('solar.title')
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
                  {nextDccStop.landmark && <p className="text-[11px] text-slate-500">{t('today.landmark')}: {nextDccStop.landmark}</p>}
                  {nextDccStop.gateEntryInstructions && <p className="text-[11px] text-amber-800">{t('today.entry')}: {nextDccStop.gateEntryInstructions}</p>}
                  {nextDccStop.parkingDetails && <p className="text-[11px] text-sky-800">{t('today.parking')}: {nextDccStop.parkingDetails}</p>}
                </div>
              ) : (
                nextDccStop.address && <p className="text-xs text-slate-600 mt-1">{nextDccStop.address}</p>
              )}
            </div>
            <Button
              variant="primary"
              size="lg"
              icon="photo_camera"
              className="w-full"
              onClick={() => setLocation(`/jobs?tab=dcc&jobId=${encodeURIComponent(String(nextDccStop.vehicleId || nextDccStop.id || ''))}`)}
            >
              {t('today.openCompleteStop')}
            </Button>
          </div>
        ) : nextSpecialJob ? (
          <div className="space-y-3">
            <div>
              <div className="text-base font-bold text-slate-900">{nextSpecialJob.customerName}</div>
              <div className="text-xs font-semibold text-blue-700 mt-0.5">
                {[
                  nextSpecialJob.serviceType || t('today.assignedServiceJob'),
                  nextSpecialJob.vehicle || '',
                  nextSpecialJob.scheduledDate ? formatStaffDateDisplay(nextSpecialJob.scheduledDate, lang, { compact: true }) : '',
                  nextSpecialJob.scheduledTime ? formatStaffTimeDisplay(nextSpecialJob.scheduledTime, lang, { includeSeconds: false }) : '',
                ].filter(Boolean).join(' · ')}
              </div>
              {nextSpecialJob.houseUnitDetails ? (
                <div className="text-xs text-slate-600 mt-1 space-y-0.5">
                  <p className="font-semibold text-slate-700">
                    {[nextSpecialJob.locationLabel || 'Home', nextSpecialJob.addressTypeLabel].filter(Boolean).join(' · ')}
                  </p>
                  <p>{nextSpecialJob.houseUnitDetails}{nextSpecialJob.locality ? `, ${nextSpecialJob.locality}` : ''}</p>
                  {nextSpecialJob.landmark && <p className="text-[11px] text-slate-500">{t('today.landmark')}: {nextSpecialJob.landmark}</p>}
                </div>
              ) : (
                nextSpecialJob.address && <p className="text-xs text-slate-600 mt-1">{nextSpecialJob.address}</p>
              )}
            </div>
            <Button
              variant="primary"
              size="lg"
              icon="play_arrow"
              className="w-full"
              onClick={() => setLocation(`/jobs?tab=special&jobId=${encodeURIComponent(String(nextSpecialJob.jobId || nextSpecialJob.id || ''))}`)}
            >
              {t('today.openAssignedJob')}
            </Button>
          </div>
        ) : nextSolarVisit ? (
          <div className="space-y-3">
            <div>
              <div className="text-base font-bold text-slate-900">{nextSolarVisit.customer_name}</div>
              <div className="text-xs font-semibold text-blue-700 mt-0.5">
                {t('solar.visitNum', { num: nextSolarVisit.contract_visit_number || 1 })} · {nextSolarVisit.panel_count_snapshot || nextSolarVisit.current_panel_count || '—'}
              </div>
              {nextSolarVisit.address_text && <p className="text-xs text-slate-600 mt-1">{nextSolarVisit.address_text}</p>}
            </div>
            <Button
              variant="primary"
              size="lg"
              icon="solar_power"
              className="w-full"
              onClick={() => setLocation(`/jobs?tab=solar&jobId=${encodeURIComponent(String(nextSolarVisit.id || ''))}`)}
            >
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

      {/* Only show Sync Alert Card when offline or updates need attention */}
      {(!isOnline || pendingCount > 0 || failedCount > 0) && (
        <Card
          title={t('today.updatesConnection')}
          subtitle={isOnline ? t('shell.connected') : t('today.offlineSaved')}
          actions={
            isOnline && pendingCount > 0 ? (
              <Button size="sm" variant="action" loading={syncing} onClick={() => flushQueue()}>
                {t('today.syncNowCount', { count: pendingCount })}
              </Button>
            ) : null
          }
        >
          <div className="text-xs text-slate-600">
            {t('today.pendingUpdatesLabel')} <strong>{Math.max(0, pendingCount - failedCount)}</strong> · {t('today.needsAttentionLabel')}{' '}
            <strong className={failedCount ? 'text-rose-600' : ''}>{failedCount}</strong>
          </div>
        </Card>
      )}
    </div>
  );
}

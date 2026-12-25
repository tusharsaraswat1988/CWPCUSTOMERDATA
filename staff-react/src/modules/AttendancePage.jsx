import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { restStaffRequest, getOrCreateDeviceId, getTodayIst } from '../lib/apiClient';
import { createMutationId } from '../lib/offlineStore';
import { formatStaffDateDisplay, formatStaffTimeDisplay, localizeWeekday } from '../lib/dateTime';
import { DatePicker } from '../components/DateTimeControls';
import { captureSoftGps } from '../lib/geolocation';
import { useStaffAuth } from '../lib/staffAuthContext';
import { useI18n } from '../lib/i18n';
import { useSync } from '../lib/syncEngine';
import { useTracking } from '../lib/trackingEngine';
import { Button, Card, Dialog, Input, PhotoCaptureField, Select, StatusBadge, useToast } from '../components/ui';
import { MonthlyAttendanceCalendar } from '../components/MonthlyAttendanceCalendar';
import { AttendanceAssistantPanel } from '../components/AttendanceAssistantPanel';

export default function AttendancePage() {
  const { staff } = useStaffAuth();
  const { lang, t } = useI18n();
  const { executeOrQueue, queue, retryItem, confirmOutsidePunch, dismissFailedItem, syncing, isOnline } = useSync();
  const tracking = useTracking();
  const queryClient = useQueryClient();
  const toast = useToast();

  /** @type {[import('../components/ui').PreparedPhoto | null, Function]} */
  const [photo, setPhoto] = useState(null);
  const [photoProcessing, setPhotoProcessing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [gpsStatusMsg, setGpsStatusMsg] = useState('');
  const [formError, setFormError] = useState('');
  /** @type {{ current: { mode: string | null, mutationId: string | null } }} */
  const activeAttemptRef = useRef({ mode: null, mutationId: null });

  /** @type {[{ mode: 'checkin' | 'checkout', payload: any, geofence: any } | null, Function]} */
  const [outsidePrompt, setOutsidePrompt] = useState(null);

  // Staff Leave Request state (D-18: no salary/compensation exposure)
  const [leaveFormOpen, setLeaveFormOpen] = useState(false);
  useEffect(() => { const section = new URLSearchParams(window.location.search).get('section'); if (section !== 'calendar' && section !== 'leave') return; const id = section === 'calendar' ? 'staff-attendance-calendar' : 'staff-leave-section'; const el = document.getElementById(id); if (el) el.scrollIntoView({block:'start'}); }, []);
  const [leaveTypeCode, setLeaveTypeCode] = useState('CL');
  const [leaveStartDate, setLeaveStartDate] = useState(() => getTodayIst());
  const [leaveEndDate, setLeaveEndDate] = useState(() => getTodayIst());
  const [leaveReason, setLeaveReason] = useState('');
  const [leaveSubmitting, setLeaveSubmitting] = useState(false);
  const [leaveError, setLeaveError] = useState('');
  /** @type {[any[], Function]} */
  const [submittedLeaves, setSubmittedLeaves] = useState([]);

  const leaveQuery = useQuery({
    queryKey: ['staff-leave-requests', staff?.staffId],
    queryFn: () => restStaffRequest('/api/v1/workforce/leave-requests'),
    enabled: Boolean(staff?.staffId),
    staleTime: 30_000,
    retry: 1,
  });

  const allLeaves = useMemo(() => {
    const remote = Array.isArray(leaveQuery.data?.leaveRequests)
      ? leaveQuery.data.leaveRequests
      : Array.isArray(leaveQuery.data?.requests)
      ? leaveQuery.data.requests
      : [];
    const byId = new Map();
    for (const r of [...submittedLeaves, ...remote]) {
      if (r && r.id) byId.set(String(r.id), r);
    }
    return Array.from(byId.values());
  }, [leaveQuery.data, submittedLeaves]);

  const attQuery = useQuery({
    queryKey: ['staff-attendance', staff?.staffId],
    queryFn: () => restStaffRequest('/api/v1/workforce/me/attendance'),
    staleTime: 30_000,
    retry: 1,
  });

  const record = attQuery.data?.record || null;
  const geofenceStatus = attQuery.data?.geofenceStatus || null;
  const todayDate = attQuery.data?.todayDate || getTodayIst();
  const queuedCheckin = queue.find((q) => q.kind === 'attendance_checkin') || null;
  const queuedCheckout = queue.find((q) => q.kind === 'attendance_checkout') || null;
  const pendingCheckin = Boolean(queuedCheckin && queuedCheckin.syncStatus !== 'sync_failed');
  const pendingCheckout = Boolean(queuedCheckout && queuedCheckout.syncStatus !== 'sync_failed');
  const failedPunchItem =
    (queuedCheckin?.syncStatus === 'sync_failed' && queuedCheckin) ||
    (queuedCheckout?.syncStatus === 'sync_failed' && queuedCheckout) ||
    null;

  const isCheckedIn = Boolean(record?.checkin_at || pendingCheckin);
  const isCheckedOut = Boolean(record?.checkout_at || pendingCheckout);

  /**
   * @param {'checkin' | 'checkout'} mode
   * @param {{ confirmedOutsidePayload?: any }} [opts]
   */
  async function handlePunch(mode, opts = {}) {
    if (submitting) return;
    setFormError('');
    if (mode === 'checkin' && isCheckedIn) {
      setFormError(t('att.alreadyCheckedIn'));
      return;
    }
    if (mode === 'checkout' && isCheckedOut) {
      setFormError(t('att.alreadyCheckedOut'));
      return;
    }
    if (!opts.confirmedOutsidePayload) {
      if (photoProcessing) {
        setFormError(t('att.photoOptimizing'));
        return;
      }
      if (!photo?.base64) {
        setFormError(t('att.photoRequired'));
        return;
      }
    }

    setSubmitting(true);
    let currentPayload = opts.confirmedOutsidePayload || null;
    try {
      if (!currentPayload) {
        const gps = await captureSoftGps({ timeoutMs: 4000, maxAgeMs: 60_000 });
        if (gps.punchLocationStatus === 'gps_denied') {
          setGpsStatusMsg(t('att.gpsDenied'));
        } else if (gps.punchLocationStatus === 'gps_timeout' || gps.punchLocationStatus === 'gps_unavailable' || gps.punchLocationStatus === 'gps_unsupported') {
          setGpsStatusMsg(t('att.gpsUnavailable'));
        } else {
          setGpsStatusMsg('');
        }
        currentPayload = {
          photoBase64: photo.base64,
          mimeType: photo.mimeType || 'image/jpeg',
          latitude: gps.latitude,
          longitude: gps.longitude,
          accuracyMeters: gps.accuracyMeters,
          deviceId: getOrCreateDeviceId(),
          capturedAt: new Date().toISOString(),
        };
      }
      const endpoint = mode === 'checkin'
        ? '/api/v1/workforce/me/attendance/checkin'
        : '/api/v1/workforce/me/attendance/checkout';
      const kind = mode === 'checkin' ? 'attendance_checkin' : 'attendance_checkout';
      const payload = currentPayload;

      const stableMutationId =
        activeAttemptRef.current.mode === mode && activeAttemptRef.current.mutationId
          ? activeAttemptRef.current.mutationId
          : createMutationId();
      activeAttemptRef.current = { mode, mutationId: stableMutationId };

      const outcome = await executeOrQueue({
        kind,
        label: mode === 'checkin' ? 'Daily Check-In' : 'Daily Check-Out',
        payload,
        clientMutationId: stableMutationId,
        onlineExecutor: (mutId) =>
          restStaffRequest(endpoint, { method: 'POST', body: { ...payload, clientMutationId: mutId } }),
      });

      activeAttemptRef.current = { mode: null, mutationId: null };

      const previousFailed = mode === 'checkin' ? queuedCheckin : queuedCheckout;
      if (previousFailed?.syncStatus === 'sync_failed') {
        await dismissFailedItem(previousFailed.clientMutationId);
      }

      setOutsidePrompt(null);
      setPhoto(null);
      setFormError('');
      if (outcome.syncState === 'server_confirmed') {
        toast.success(mode === 'checkin' ? t('att.checkinSaved') : t('att.checkoutSaved'));
        queryClient.invalidateQueries({ queryKey: ['staff-attendance'] });
        queryClient.invalidateQueries({ queryKey: ['staff-attendance-month'] });
        queryClient.invalidateQueries({ queryKey: ['staff-today-v1'] });
      } else {
        toast.info(t('att.savedOffline'));
      }
    } catch (/** @type {any} */ err) {
      const errCode = err?.code || err?.data?.error?.code;
      if (errCode === 'OUTSIDE_GEOFENCE' && !currentPayload?.outsideConfirmed && currentPayload) {
        activeAttemptRef.current = { mode: null, mutationId: null };
        setOutsidePrompt({
          mode,
          payload: currentPayload,
          geofence: err?.data?.error?.details?.geofence || {},
        });
        return;
      }
      setFormError(err?.message || t('att.punchFailed'));
    } finally {
      setSubmitting(false);
    }
  }

  /** @param {React.FormEvent} e */
  async function handleLeaveSubmit(e) {
    e.preventDefault();
    if (leaveSubmitting) return;
    setLeaveError('');
    if (!leaveStartDate || !leaveEndDate || leaveEndDate < leaveStartDate) {
      setLeaveError(t('att.leaveDateError'));
      return;
    }
    if (!leaveReason.trim()) {
      setLeaveError(t('att.leaveReasonError'));
      return;
    }
    setLeaveSubmitting(true);
    try {
      const res = await restStaffRequest('/api/v1/workforce/leave-requests', {
        method: 'POST',
        body: {
          staffId: staff?.staffId || staff?.id,
          leaveTypeCode,
          startDate: leaveStartDate,
          endDate: leaveEndDate,
          reason: leaveReason.trim(),
        },
      });
      const lr = res?.leaveRequest || res;
      if (lr) {
        setSubmittedLeaves((prev) => [lr, ...prev]);
      }
      setLeaveReason('');
      setLeaveFormOpen(false);
      queryClient.invalidateQueries({ queryKey: ['staff-leave-requests'] });
      toast.success(t('att.leaveSubmitted'));
    } catch (/** @type {any} */ err) {
      setLeaveError(err?.message || t('att.leaveFailed'));
    } finally {
      setLeaveSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <Card
        title={t('att.title')}
        subtitle={t('att.dateLabel', { date: formatStaffDateDisplay(todayDate, lang) })}
        actions={
          <StatusBadge
            label={
              isCheckedOut
                ? pendingCheckout
                  ? t('att.checkedOutPending')
                  : t('att.checkedOut')
                : isCheckedIn
                ? pendingCheckin
                  ? t('att.checkedInPending')
                  : t('att.checkedIn')
                : t('att.notCheckedIn')
            }
            tone={isCheckedOut ? 'info' : isCheckedIn ? 'success' : 'warning'}
          />
        }
      >
        {attQuery.isError && (
          <div role="alert" className="mb-3 p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center justify-between gap-2">
            <span>{t('att.refreshError', { msg: attQuery.error?.message || t('shell.offline') })}</span>
            <Button size="sm" variant="secondary" onClick={() => attQuery.refetch()}>
              {t('att.tryAgain')}
            </Button>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
            <div className="text-slate-500">{t('att.checkinTime')}</div>
            <div className="text-sm font-bold text-slate-900 mt-1">
              {record?.checkin_at ? formatStaffTimeDisplay(record.checkin_at, lang) : pendingCheckin ? t('att.pendingSend') : '—'}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
            <div className="text-slate-500">{t('att.checkoutTime')}</div>
            <div className="text-sm font-bold text-slate-900 mt-1">
              {record?.checkout_at ? formatStaffTimeDisplay(record.checkout_at, lang) : pendingCheckout ? t('att.pendingSend') : '—'}
            </div>
          </div>
        </div>

        {staff?.weeklyOff && (
          <p className="text-xs text-slate-600 mt-3">
            {t('att.weeklyOff')} <strong className="text-slate-900">{localizeWeekday(staff.weeklyOff, lang)}</strong>
          </p>
        )}
        {isCheckedIn && isCheckedOut && (
          <p className="text-xs font-medium text-emerald-700 mt-2">{t('att.completedTodayMsg')}</p>
        )}
        {geofenceStatus && geofenceStatus.status !== 'configured' && (
          <div
            role="status"
            className={`mt-3 p-2.5 rounded-xl border text-xs ${
              geofenceStatus.status === 'config_conflict'
                ? 'bg-rose-50 border-rose-200 text-rose-900'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            <div className="font-semibold">
              {geofenceStatus.status === 'config_conflict'
                ? t('att.geofenceConflict')
                : t('att.geofenceNotConfigured')}
            </div>
            <div className="mt-0.5">
              {geofenceStatus.status === 'config_conflict'
                ? t('att.geofenceConflictMsg')
                : t('att.geofenceNotConfiguredMsg')}
            </div>
          </div>
        )}
        {gpsStatusMsg && (
          <p className="text-xs text-slate-600 mt-2" role="status">
            {gpsStatusMsg}
          </p>
        )}
        {failedPunchItem && (
          <div role="alert" className="mt-3 p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-800 space-y-2">
            <div className="font-semibold">
              {failedPunchItem.errorCode === 'OUTSIDE_GEOFENCE'
                ? t('att.offlineOutsideNeedsConfirm')
                : `${failedPunchItem.label}: ${failedPunchItem.lastError || t('att.punchFailed')}`}
            </div>
            <div className="flex flex-wrap gap-2">
              {failedPunchItem.errorCode === 'OUTSIDE_GEOFENCE' ? (
                <Button
                  size="sm"
                  variant="primary"
                  loading={syncing}
                  disabled={!isOnline}
                  onClick={() => confirmOutsidePunch(failedPunchItem.clientMutationId)}
                >
                  {t('att.confirmOutsideBtn')}
                </Button>
              ) : (
                <Button size="sm" variant="secondary" loading={syncing} disabled={!isOnline} onClick={() => retryItem(failedPunchItem.clientMutationId)}>
                  {t('att.tryAgain')}
                </Button>
              )}
              <Button size="sm" variant="ghost" onClick={() => dismissFailedItem(failedPunchItem.clientMutationId)}>
                {t('att.remove')}
              </Button>
            </div>
          </div>
        )}
      </Card>

      {(!isCheckedIn || !isCheckedOut) && (
        <Card
          title={!isCheckedIn ? t('att.dailyCheckin') : t('att.dailyCheckout')}
          subtitle={t('att.selfieSubtitle')}
        >
          <div className="space-y-3">
            {formError && (
              <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-800">
                <span className="material-symbols-outlined text-[18px] text-rose-600 shrink-0" aria-hidden="true">error</span>
                <span>{formError}</span>
              </div>
            )}

            <PhotoCaptureField
              label={!isCheckedIn ? t('att.checkinSelfie') : t('att.checkoutSelfie')}
              required
              captureMode="user"
              photo={photo}
              onChange={(next) => {
                setPhoto(next);
                if (next) setFormError('');
              }}
              onProcessingChange={setPhotoProcessing}
              emptyHint={t('att.selfieHint')}
            />

            <Button
              variant={!isCheckedIn ? 'success' : 'primary'}
              size="lg"
              className="w-full"
              loading={submitting}
              disabled={photoProcessing}
              onClick={() => handlePunch(!isCheckedIn ? 'checkin' : 'checkout')}
            >
              {!isCheckedIn
                ? isOnline
                  ? t('att.submitCheckin')
                  : t('att.saveCheckinOffline')
                : isOnline
                ? t('att.submitCheckout')
                : t('att.saveCheckoutOffline')}
            </Button>
          </div>
        </Card>
      )}

      <div id="staff-attendance-calendar" className="scroll-mt-24"><MonthlyAttendanceCalendar /></div>

      <details className="rounded-2xl border border-slate-200 bg-white p-3"><summary className="cursor-pointer min-h-12 flex items-center font-semibold text-sm">{lang === 'hi' ? "लोकेशन और मदद" : "Location & support"}</summary>      <Card
        title={lang === 'hi' ? "लोकेशन की जानकारी" : "Location status"}
        subtitle={tracking.backgroundNote}
        actions={
          <StatusBadge
            label={
              tracking.status === 'tracking' ? 'Foreground Active'
              : tracking.status === 'permission_denied' ? 'Permission Denied'
              : tracking.status === 'offline' ? 'Offline (Queued)'
              : tracking.status === 'outside_hours' ? 'Outside Work Hours'
              : tracking.status === 'unavailable' ? 'GPS Unavailable'
              : 'Idle'
            }
            tone={
              tracking.status === 'tracking' ? 'success'
              : tracking.status === 'permission_denied' ? 'danger'
              : tracking.status === 'offline' || tracking.status === 'unavailable' ? 'warning'
              : 'neutral'
            }
          />
        }
      >
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
          <div className="space-y-0.5">
            <div>
              Last sent: <strong>{tracking.lastSentAt ? formatStaffTimeDisplay(tracking.lastSentAt, lang) : 'Not sent yet'}</strong>
              {tracking.lastAccuracy != null ? ` · ±${Math.round(tracking.lastAccuracy)}m` : ''}
            </div>
            {tracking.queuedCount > 0 && (
              <div className="text-amber-700 font-medium">
                {tracking.queuedCount} location point(s) queued offline for sync
              </div>
            )}
          </div>
          <Button size="sm" variant="secondary" icon="my_location" onClick={() => tracking.sendHeartbeatNow()}>
            Share Location Now
          </Button>
        </div>
      </Card>

</details>

      <div id="staff-leave-section" className="scroll-mt-24">
      <Card
        title={t('att.leaveRequestsTitle')}
        subtitle={t('att.leaveRequestsSub')}
        actions={
          !leaveFormOpen ? (
            <Button
              size="sm"
              variant="secondary"
              icon="event_busy"
              onClick={() => {
                setLeaveError('');
                setLeaveFormOpen(true);
              }}
            >
              {t('att.requestLeave')}
            </Button>
          ) : (
            <Button
              size="sm"
              variant="ghost"
              icon="close"
              onClick={() => {
                setLeaveFormOpen(false);
                setLeaveError('');
              }}
            >
              {t('att.cancel')}
            </Button>
          )
        }
      >
        {leaveFormOpen && (
          <form onSubmit={handleLeaveSubmit} className="space-y-3 mb-4 pb-4 border-b border-slate-100">
            {leaveError && (
              <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-800">
                <span className="material-symbols-outlined text-[18px] text-rose-600 shrink-0" aria-hidden="true">error</span>
                <span>{leaveError}</span>
              </div>
            )}

            <Select
              label={t('att.leaveType')}
              value={leaveTypeCode}
              onChange={(/** @type {any} */ e) => setLeaveTypeCode(e.target.value)}
              options={[
                { value: 'CL', label: t('att.leaveCL') },
                { value: 'SL', label: t('att.leaveSL') },
                { value: 'LWP', label: t('att.leaveLWP') },
              ]}
            />

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <DatePicker
                label={t('att.startDate')}
                required
                compact
                value={leaveStartDate}
                onChange={(val) => setLeaveStartDate(val)}
              />
              <DatePicker
                label={t('att.endDate')}
                required
                compact
                minDate={leaveStartDate}
                value={leaveEndDate}
                onChange={(val) => setLeaveEndDate(val)}
              />
            </div>

            <Input
              label={t('att.reason')}
              required
              placeholder={t('att.reasonPlaceholder')}
              value={leaveReason}
              onChange={(/** @type {any} */ e) => setLeaveReason(e.target.value)}
            />

            <div className="flex gap-2">
              <Button
                type="button"
                variant="ghost"
                size="md"
                className="flex-1"
                onClick={() => {
                  setLeaveFormOpen(false);
                  setLeaveError('');
                }}
              >
                {t('att.cancel')}
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="md"
                icon="send"
                className="flex-1"
                loading={leaveSubmitting}
                disabled={!isOnline}
              >
                {isOnline ? t('att.submitRequest') : t('att.onlineRequired')}
              </Button>
            </div>
          </form>
        )}

        {allLeaves.length === 0 ? (
          <p className="text-xs text-slate-500">{t('att.noLeaves')}</p>
        ) : (
          <div className="space-y-2">
            {allLeaves.slice(0, 10).map((lr, idx) => (
              <div key={lr.id || idx} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="font-semibold text-slate-900">
                    {lr.leaveTypeCode || lr.leave_type_code || 'CL'} · {formatStaffDateDisplay(lr.startDate || lr.start_date, lang, { compact: true })} → {formatStaffDateDisplay(lr.endDate || lr.end_date, lang, { compact: true })}
                  </div>
                  <div className="text-slate-500 truncate">{lr.reason}</div>
                  {(lr.reviewNote || lr.review_note) && (
                    <div className="text-[11px] text-slate-600 mt-0.5">
                      {t('att.supervisorNote')} {lr.reviewNote || lr.review_note}
                    </div>
                  )}
                </div>
                <StatusBadge
                  label={lr.status || 'pending'}
                  tone={lr.status === 'approved' ? 'success' : lr.status === 'rejected' ? 'danger' : 'warning'}
                />
              </div>
            ))}
          </div>
        )}
      </Card>
      </div>

      <Dialog
        open={Boolean(outsidePrompt)}
        onClose={() => !submitting && setOutsidePrompt(null)}
        title={t('att.outsideTitle')}
        subtitle={
          outsidePrompt?.mode === 'checkin'
            ? t('att.outsideSubIn')
            : t('att.outsideSubOut')
        }
        footer={
          <div className="flex gap-2">
            <Button
              variant="secondary"
              size="md"
              className="flex-1"
              disabled={submitting}
              onClick={() => setOutsidePrompt(null)}
            >
              {t('att.cancel')}
            </Button>
            <Button
              variant="primary"
              size="md"
              className="flex-1"
              loading={submitting}
              onClick={() => {
                if (!outsidePrompt) return;
                handlePunch(outsidePrompt.mode, {
                  confirmedOutsidePayload: {
                    ...outsidePrompt.payload,
                    outsideConfirmed: true,
                  },
                });
              }}
            >
              {t('att.confirmSubmit')}
            </Button>
          </div>
        }
      >
        <div className="space-y-2.5 text-xs text-slate-700">
          <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-amber-950">
            <div className="font-bold">{t('att.outsideWarnTitle')}</div>
            <p className="mt-1">
              {outsidePrompt?.geofence?.locationName
                ? `${outsidePrompt.geofence.locationName}. `
                : ''}
              {outsidePrompt?.geofence?.distanceMeters != null
                ? `${Math.round(Number(outsidePrompt.geofence.distanceMeters))} m / ${Math.round(Number(outsidePrompt.geofence.radiusMeters || 0))} m. `
                : ''}
              {t('att.outsideWarnBody')}
            </p>
          </div>
          <p className="text-slate-600">
            {t('att.outsideConfirmQuestion', {
              mode: outsidePrompt?.mode === 'checkin' ? t('att.dailyCheckin') : t('att.dailyCheckout'),
            })}
          </p>
        </div>
      </Dialog>
    </div>
  );
}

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
import { Button, Card, Dialog, Input, PhotoCaptureField, Select, StatusBadge, useToast } from '../components/ui';
import { getPunchAction, inclusiveLeaveDays } from '../lib/attendancePresentation.mjs';
import { MonthlyAttendanceCalendar } from '../components/MonthlyAttendanceCalendar';
import { AttendanceAssistantPanel } from '../components/AttendanceAssistantPanel';

export default function AttendancePage() {
  const { staff, isAuthenticated } = useStaffAuth();
  const { lang, t } = useI18n();
  const { executeOrQueue, queue, retryItem, confirmOutsidePunch, dismissFailedItem, syncing, isOnline } = useSync();

  const queryClient = useQueryClient();
  const toast = useToast();

  /** @type {[import('../components/ui').PreparedPhoto | null, Function]} */
  const [photo, setPhoto] = useState(null);
  const [punchDialog, setPunchDialog] = useState(null);
  const leaveLock = useRef(false);
  const [photoProcessing, setPhotoProcessing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const punchLockRef = useRef(false);
  const [confirmedPunch, setConfirmedPunch] = useState(null);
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
  const leaveDays = inclusiveLeaveDays(leaveStartDate, leaveEndDate);
  const [leaveSubmitting, setLeaveSubmitting] = useState(false);
  const [leaveError, setLeaveError] = useState('');
  /** @type {[any[], Function]} */
  const [submittedLeaves, setSubmittedLeaves] = useState([]);

  const leaveQuery = useQuery({
    queryKey: ['staff-leave-requests', staff?.staffId],
    queryFn: () => restStaffRequest('/api/v1/workforce/leave-requests'),
    enabled: Boolean(isAuthenticated && staff?.staffId),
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
    enabled: Boolean(isAuthenticated && staff?.staffId),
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
  const awaitingConfirmation = Boolean(confirmedPunch && confirmedPunch.date === todayDate && !(confirmedPunch.mode === 'checkin' ? record?.checkin_at : record?.checkout_at));
  const known = Boolean(attQuery.isSuccess && attQuery.data?.todayDate === getTodayIst() && Object.prototype.hasOwnProperty.call(attQuery.data, 'record'));
  const punchAction = getPunchAction({known, checkedIn:isCheckedIn, checkedOut:isCheckedOut, pendingCheckin, pendingCheckout, failedPunch:Boolean(failedPunchItem), awaitingConfirmation});
  useEffect(() => { if (confirmedPunch && (confirmedPunch.date !== todayDate || (confirmedPunch.mode === 'checkin' ? record?.checkin_at : record?.checkout_at))) setConfirmedPunch(null); }, [confirmedPunch, todayDate, record?.checkin_at, record?.checkout_at]);

  /**
   * @param {'checkin' | 'checkout'} mode
   * @param {{ confirmedOutsidePayload?: any }} [opts]
   */
  async function handlePunch(mode, opts = {}) {
    if (punchLockRef.current || submitting) return;
    if (mode !== punchAction) { setFormError(t('att.punchStateChanged')); return; }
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

    punchLockRef.current = true;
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
      setPunchDialog(null);
      setPhoto(null);
      setFormError('');
      if (outcome.syncState === 'server_confirmed') {
        setConfirmedPunch({mode, date: todayDate});
        if(outcome.res?.record && outcome.res.todayDate===todayDate) queryClient.setQueryData(['staff-attendance',staff?.staffId],old=>({...old,...outcome.res}));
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
      setFormError(t('att.punchFailed'));
    } finally {
      punchLockRef.current = false;
      setSubmitting(false);
    }
  }

  /** @param {React.FormEvent} e */
  async function handleLeaveSubmit(e) {
    e.preventDefault();
    if (leaveLock.current || leaveSubmitting) return;
    setLeaveError('');
    if (!leaveDays) {
      setLeaveError(t('att.leaveDateError'));
      return;
    }
    if (!leaveReason.trim()) {
      setLeaveError(t('att.leaveReasonError'));
      return;
    }
    leaveLock.current = true;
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
      leaveLock.current = false;
      setLeaveSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <h1 className="sr-only">{t('nav.attendance')}</h1>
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
            tone={isCheckedOut || isCheckedIn ? 'success' : 'warning'}
          />
        }
      >
        {attQuery.isError && (
          <div role="alert" className="mb-3 p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center justify-between gap-2">
            <span>{t('att.refreshError', { msg: t('att.stateUnavailable') })}</span>
            <Button size="sm" variant="secondary" onClick={() => attQuery.refetch()}>
              {t('att.tryAgain')}
            </Button>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2.5 text-xs">
          <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
            <div className="text-slate-500">{t('att.checkinTime')}</div>
            <div className="text-sm font-bold text-slate-900 mt-0.5 tabular-nums">
              {record?.checkin_at ? formatStaffTimeDisplay(record.checkin_at, lang, { includeSeconds: false }) : pendingCheckin ? t('att.pendingSend') : '—'}
            </div>
          </div>
          <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
            <div className="text-slate-500">{t('att.checkoutTime')}</div>
            <div className="text-sm font-bold text-slate-900 mt-0.5 tabular-nums">
              {record?.checkout_at ? formatStaffTimeDisplay(record.checkout_at, lang, { includeSeconds: false }) : pendingCheckout ? t('att.pendingSend') : '—'}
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
        {punchAction && <div className="mt-3 space-y-2"><Button variant="success" size="lg" className="w-full" icon={punchAction==='checkin'?'login':'logout'} onClick={()=>{setPhoto(null);setFormError('');setPunchDialog(punchAction)}}>{t(punchAction==='checkin'?'att.dailyCheckin':'att.dailyCheckout')}</Button><p className="text-sm text-slate-600">{t(punchAction==='checkin'?'att.startDutyHint':'att.endDutyHint')}</p></div>}
        {!punchAction && !isCheckedOut && !failedPunchItem && <div className="mt-3"><p role="status" className="text-sm text-slate-700">{pendingCheckin || pendingCheckout || awaitingConfirmation ? t('att.waitConfirmation') : t('att.stateUnavailable')}</p>{isOnline && !pendingCheckin && !pendingCheckout && <Button size="sm" variant="secondary" onClick={()=>attQuery.refetch()}>{t('att.tryAgain')}</Button>}</div>}
      </Card>
      <Dialog open={Boolean(punchDialog && !outsidePrompt)} busy={submitting || photoProcessing} onClose={()=>{if(!submitting && !photoProcessing && !outsidePrompt){setPunchDialog(null);setPhoto(null);setFormError('')}}}
        title={t(punchDialog==='checkin'?'att.dailyCheckin':'att.dailyCheckout')} subtitle={t('att.selfieSubtitle')} error={formError}
        footer={<><Button variant="secondary" disabled={submitting||photoProcessing} onClick={()=>{setPunchDialog(null);setPhoto(null);setFormError('')}}>{t('att.cancel')}</Button><Button variant="success" loading={submitting} disabled={photoProcessing||!photo?.base64||punchDialog!==punchAction} onClick={()=>handlePunch(punchDialog)}>{t(punchDialog==='checkin'?(isOnline?'att.submitCheckin':'att.saveCheckinOffline'):(isOnline?'att.submitCheckout':'att.saveCheckoutOffline'))}</Button></>}>
        <PhotoCaptureField label={t('att.takeSelfie')} required captureMode="user" photo={photo} onChange={next=>{setPhoto(next);if(next)setFormError('')}} onProcessingChange={setPhotoProcessing} emptyHint={t('att.selfieHint')}/>
        <p className="mt-3 text-sm text-slate-600">{t('att.locationHint')}</p>
      </Dialog>

      <div id="staff-attendance-calendar" className="scroll-mt-24"><MonthlyAttendanceCalendar /></div>

      <div id="staff-leave-section" className="scroll-mt-24">
      <Card
        title={t('att.leaveRequestsTitle')}
        subtitle={t('att.leaveRequestsSub')}
        actions={<Button size="sm" variant="primary" icon="event_busy" onClick={()=>{setLeaveError('');setLeaveFormOpen(true)}}>{t('att.requestLeave')}</Button>}
      >
        <Dialog open={leaveFormOpen} busy={leaveSubmitting} onClose={()=>{if(!leaveSubmitting){setLeaveFormOpen(false);setLeaveError('')}}} title={t('att.requestLeave')} error={leaveError}
          footer={<><Button variant="secondary" disabled={leaveSubmitting} onClick={()=>{setLeaveFormOpen(false);setLeaveError('')}}>{t('att.cancel')}</Button><Button type="submit" form="staff-leave-form" variant="primary" loading={leaveSubmitting} disabled={!isOnline||!leaveReason.trim()||!leaveDays}>{isOnline?t('att.submitRequest'):t('att.onlineRequired')}</Button></>}>
          <form id="staff-leave-form" onSubmit={handleLeaveSubmit} className="space-y-3">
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
                onChange={(val) => {setLeaveStartDate(val);if(val>leaveEndDate)setLeaveEndDate(val)}}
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
              enterKeyHint="done"
              placeholder={t('att.reasonPlaceholder')}
              value={leaveReason}
              onChange={(/** @type {any} */ e) => setLeaveReason(e.target.value)}
            />

            <div className="rounded-xl bg-slate-50 border border-slate-200 p-3"><div className="flex items-center justify-between gap-2"><span className="text-sm font-medium">{t('att.leaveDuration')}</span><strong aria-live="polite">{leaveDays || '—'} {leaveDays===1?t('att.oneDay'):t('att.days')}</strong></div><p className="mt-1 text-xs text-slate-600">{t('att.leaveDurationNote')}</p></div>
            <p className="text-sm text-slate-600">{t('att.leaveRequestsSub')}</p>
          </form>
        </Dialog>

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
                  label={lr.status==='approved'?t('att.leaveApproved'):lr.status==='rejected'?t('att.leaveRejected'):lr.status==='pending'?t('att.leavePending'):t('att.leaveOtherStatus')}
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
        onClose={() => {if(!submitting){setOutsidePrompt(null);setPunchDialog(null);setPhoto(null)}}}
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
              onClick={() => {setOutsidePrompt(null);setPunchDialog(null);setPhoto(null)}}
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

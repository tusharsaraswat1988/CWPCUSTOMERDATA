import React, { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { restStaffRequest, formatIstTime, getOrCreateDeviceId, getTodayIst } from '../lib/apiClient';
import { createMutationId } from '../lib/offlineStore';
import { formatIstDateDisplay } from '../lib/dateTime';
import { DatePicker } from '../components/DateTimeControls';
import { captureSoftGps } from '../lib/geolocation';
import { useStaffAuth } from '../lib/staffAuthContext';
import { useSync } from '../lib/syncEngine';
import { Button, Card, Input, PhotoCaptureField, Select, StatusBadge, useToast } from '../components/ui';

export default function AttendancePage() {
  const { staff } = useStaffAuth();
  const { executeOrQueue, queue, retryItem, dismissFailedItem, syncing, isOnline } = useSync();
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

  // Staff Leave Request state (D-18: no salary/compensation exposure)
  const [leaveTypeCode, setLeaveTypeCode] = useState('casual');
  const [leaveStartDate, setLeaveStartDate] = useState(() => getTodayIst());
  const [leaveEndDate, setLeaveEndDate] = useState(() => getTodayIst());
  const [leaveReason, setLeaveReason] = useState('');
  const [leaveSubmitting, setLeaveSubmitting] = useState(false);
  const [leaveError, setLeaveError] = useState('');
  /** @type {[any[], Function]} */
  const [submittedLeaves, setSubmittedLeaves] = useState([]);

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

  /** @param {'checkin' | 'checkout'} mode */
  async function handlePunch(mode) {
    if (submitting) return;
    setFormError('');
    if (mode === 'checkin' && isCheckedIn) {
      setFormError('Check-in already recorded for today.');
      return;
    }
    if (mode === 'checkout' && isCheckedOut) {
      setFormError('Check-out already recorded for today.');
      return;
    }
    if (photoProcessing) {
      setFormError('Please wait while your selfie photo finishes optimizing.');
      return;
    }
    if (!photo?.base64) {
      setFormError('Please capture or select a live selfie photo before punching.');
      return;
    }

    setSubmitting(true);
    try {
      const gps = await captureSoftGps({ timeoutMs: 4000, maxAgeMs: 60_000 });
      if (gps.punchLocationStatus === 'gps_denied') {
        setGpsStatusMsg('Please enable your device location to mark attendance.');
      } else if (gps.punchLocationStatus === 'gps_timeout' || gps.punchLocationStatus === 'gps_unavailable' || gps.punchLocationStatus === 'gps_unsupported') {
        setGpsStatusMsg('We could not retrieve your current location. Check GPS permissions and try again.');
      } else {
        setGpsStatusMsg(gps.message);
      }
      const endpoint = mode === 'checkin'
        ? '/api/v1/workforce/me/attendance/checkin'
        : '/api/v1/workforce/me/attendance/checkout';
      const kind = mode === 'checkin' ? 'attendance_checkin' : 'attendance_checkout';
      const payload = {
        photoBase64: photo.base64,
        mimeType: photo.mimeType || 'image/jpeg',
        latitude: gps.latitude,
        longitude: gps.longitude,
        accuracyMeters: gps.accuracyMeters,
        deviceId: getOrCreateDeviceId(),
      };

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

      setPhoto(null);
      setFormError('');
      if (outcome.syncState === 'server_confirmed') {
        toast.success(mode === 'checkin' ? 'Check-in confirmed by server!' : 'Check-out confirmed by server!');
        queryClient.invalidateQueries({ queryKey: ['staff-attendance'] });
        queryClient.invalidateQueries({ queryKey: ['staff-today-v1'] });
      } else {
        toast.info('Offline: Attendance punch saved locally and queued for sync.');
      }
    } catch (/** @type {any} */ err) {
      setFormError(err?.message || 'Attendance punch failed. Photo or network error — please retry.');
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
      setLeaveError('End date must be on or after start date.');
      return;
    }
    if (!leaveReason.trim()) {
      setLeaveError('Please enter a brief reason for your leave request.');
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
      toast.success('Leave request submitted for supervisor approval.');
    } catch (/** @type {any} */ err) {
      setLeaveError(err?.message || 'Could not submit leave request.');
    } finally {
      setLeaveSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <Card
        title="Today's Attendance"
        subtitle={`IST Date: ${formatIstDateDisplay(todayDate)}`}
        actions={
          <StatusBadge
            label={
              isCheckedOut
                ? pendingCheckout
                  ? 'Checked Out (Queued)'
                  : 'Checked Out'
                : isCheckedIn
                ? pendingCheckin
                  ? 'Checked In (Queued)'
                  : 'Checked In'
                : 'Not Checked In'
            }
            tone={isCheckedOut ? 'info' : isCheckedIn ? 'success' : 'warning'}
          />
        }
      >
        {attQuery.isError && (
          <div role="alert" className="mb-3 p-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center justify-between gap-2">
            <span>Unable to verify attendance status with server ({attQuery.error?.message || 'Offline/DB unavailable'}).</span>
            <Button size="sm" variant="secondary" onClick={() => attQuery.refetch()}>
              Retry
            </Button>
          </div>
        )}

        <div className="grid grid-cols-2 gap-3 text-xs">
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
            <div className="text-slate-500">Check-In Time</div>
            <div className="text-sm font-bold text-slate-900 mt-1">
              {record?.checkin_at ? formatIstTime(record.checkin_at) : pendingCheckin ? 'Waiting for sync' : '—'}
            </div>
          </div>
          <div className="p-3 rounded-xl bg-slate-50 border border-slate-200">
            <div className="text-slate-500">Check-Out Time</div>
            <div className="text-sm font-bold text-slate-900 mt-1">
              {record?.checkout_at ? formatIstTime(record.checkout_at) : pendingCheckout ? 'Waiting for sync' : '—'}
            </div>
          </div>
        </div>

        {staff?.weeklyOff && (
          <p className="text-xs text-slate-600 mt-3">
            Weekly Off: <strong className="text-slate-900">{staff.weeklyOff}</strong>
          </p>
        )}
        {geofenceStatus && (
          <div
            role="status"
            className={`mt-3 p-2.5 rounded-xl border text-xs ${
              geofenceStatus.status === 'configured'
                ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                : geofenceStatus.status === 'config_conflict'
                ? 'bg-rose-50 border-rose-200 text-rose-900'
                : 'bg-amber-50 border-amber-200 text-amber-900'
            }`}
          >
            <div className="font-semibold">
              {geofenceStatus.status === 'configured'
                ? `Geofence Ready${geofenceStatus.locationLabel ? ` (${geofenceStatus.locationLabel})` : ''}`
                : geofenceStatus.status === 'config_conflict'
                ? 'Geofence Configuration Conflict'
                : 'Geofencing Not Configured'}
            </div>
            <div className="mt-0.5">{geofenceStatus.message}</div>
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
              Previous {failedPunchItem.label} failed to sync: {failedPunchItem.lastError || 'Rejected by server.'}
            </div>
            <div className="flex gap-2">
              <Button size="sm" variant="secondary" loading={syncing} disabled={!isOnline} onClick={() => retryItem(failedPunchItem.clientMutationId)}>
                Retry Sync
              </Button>
              <Button size="sm" variant="ghost" onClick={() => dismissFailedItem(failedPunchItem.clientMutationId)}>
                Dismiss
              </Button>
            </div>
          </div>
        )}
      </Card>

      {(!isCheckedIn || !isCheckedOut) && (
        <Card
          title={!isCheckedIn ? 'Check-In Gate' : 'Shift Check-Out'}
          subtitle="Attendance is independent of job completion. Selfie photo required."
        >
          <div className="space-y-3">
            {formError && (
              <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-800">
                <span className="material-symbols-outlined text-[18px] text-rose-600 shrink-0" aria-hidden="true">error</span>
                <span>{formError}</span>
              </div>
            )}

            <PhotoCaptureField
              label={!isCheckedIn ? 'Check-In Selfie Photo' : 'Check-Out Selfie Photo'}
              required
              captureMode="user"
              photo={photo}
              onChange={(next) => {
                setPhoto(next);
                if (next) setFormError('');
              }}
              onProcessingChange={setPhotoProcessing}
              emptyHint="Take a live selfie or select photo"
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
                  ? 'Submit Check-In'
                  : 'Save Check-In Offline'
                : isOnline
                ? 'Submit Check-Out'
                : 'Save Check-Out Offline'}
            </Button>
          </div>
        </Card>
      )}

      <Card
        title="Request Leave"
        subtitle="Submit time-off requests for supervisor review"
      >
        <form onSubmit={handleLeaveSubmit} className="space-y-3">
          {leaveError && (
            <div role="alert" className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2.5 text-xs font-medium text-rose-800">
              <span className="material-symbols-outlined text-[18px] text-rose-600 shrink-0" aria-hidden="true">error</span>
              <span>{leaveError}</span>
            </div>
          )}

          <Select
            label="Leave Type"
            value={leaveTypeCode}
            onChange={(/** @type {any} */ e) => setLeaveTypeCode(e.target.value)}
            options={[
              { value: 'casual', label: 'Casual Leave' },
              { value: 'sick', label: 'Sick Leave' },
              { value: 'earned', label: 'Earned Leave' },
              { value: 'unpaid', label: 'Unpaid Leave' },
            ]}
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <DatePicker
              label="Start Date (IST)"
              required
              compact
              value={leaveStartDate}
              onChange={(val) => setLeaveStartDate(val)}
            />
            <DatePicker
              label="End Date (IST)"
              required
              compact
              minDate={leaveStartDate}
              value={leaveEndDate}
              onChange={(val) => setLeaveEndDate(val)}
            />
          </div>

          <Input
            label="Reason"
            required
            placeholder="Brief reason for leave..."
            value={leaveReason}
            onChange={(/** @type {any} */ e) => setLeaveReason(e.target.value)}
          />

          <Button
            type="submit"
            variant="secondary"
            size="md"
            icon="event_busy"
            className="w-full"
            loading={leaveSubmitting}
            disabled={!isOnline}
          >
            {isOnline ? 'Submit Leave Request' : 'Online Connection Required'}
          </Button>
        </form>

        {submittedLeaves.length > 0 && (
          <div className="mt-4 pt-3 border-t border-slate-100 space-y-2">
            <div className="text-xs font-semibold text-slate-700">Submitted This Session</div>
            {submittedLeaves.map((lr, idx) => (
              <div key={lr.id || idx} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs flex items-center justify-between gap-2">
                <div>
                  <div className="font-semibold text-slate-900">
                    {lr.leaveTypeCode || 'leave'} · {formatIstDateDisplay(lr.startDate, { compact: true })} → {formatIstDateDisplay(lr.endDate, { compact: true })}
                  </div>
                  <div className="text-slate-500">{lr.reason}</div>
                </div>
                <StatusBadge label={lr.status || 'pending'} tone={lr.status === 'approved' ? 'success' : lr.status === 'rejected' ? 'danger' : 'warning'} />
              </div>
            ))}
          </div>
        )}
      </Card>
    </div>
  );
}

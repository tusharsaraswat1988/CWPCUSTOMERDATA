import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { postStaffAction, formatIstTime, getOrCreateDeviceId, getTodayIst } from '../lib/apiClient';
import { useStaffAuth } from '../lib/staffAuthContext';
import { useSync } from '../lib/syncEngine';
import { Button, Card, PhotoCaptureField, StatusBadge, useToast } from '../components/ui';

export default function AttendancePage() {
  const { staff } = useStaffAuth();
  const { executeOrQueue, queue, retryItem, dismissFailedItem, syncing, isOnline } = useSync();
  const queryClient = useQueryClient();
  const toast = useToast();

  const [photo, setPhoto] = useState(null);
  const [photoProcessing, setPhotoProcessing] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [gpsStatusMsg, setGpsStatusMsg] = useState('');
  const [formError, setFormError] = useState('');

  const attQuery = useQuery({
    queryKey: ['staff-attendance', staff?.staffId],
    queryFn: () => postStaffAction('getStaffAttendanceStatus', {}),
    staleTime: 30_000,
    retry: 1,
  });

  const record = attQuery.data?.record || null;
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

  async function captureGps() {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGpsStatusMsg('GPS unavailable on this browser — punch recorded without coordinates.');
      return { latitude: null, longitude: null, accuracyMeters: null };
    }
    return new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const acc = Math.round(pos.coords.accuracy || 0);
          setGpsStatusMsg(acc > 0 ? `GPS captured (±${acc}m)` : 'GPS captured');
          resolve({
            latitude: pos.coords.latitude,
            longitude: pos.coords.longitude,
            accuracyMeters: acc,
          });
        },
        (err) => {
          if (err && err.code === 1) {
            setGpsStatusMsg('Location permission denied — punch recorded without GPS coordinates.');
          } else {
            setGpsStatusMsg('GPS signal unavailable — punch recorded without coordinates.');
          }
          resolve({ latitude: null, longitude: null, accuracyMeters: null });
        },
        { enableHighAccuracy: true, timeout: 4000, maximumAge: 60000 }
      );
    });
  }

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
      const gps = await captureGps();
      const action = mode === 'checkin' ? 'submitStaffCheckIn' : 'submitStaffCheckOut';
      const kind = mode === 'checkin' ? 'attendance_checkin' : 'attendance_checkout';
      const payload = {
        photoBase64: photo.base64,
        mimeType: photo.mimeType || 'image/jpeg',
        ...gps,
        deviceId: getOrCreateDeviceId(),
        outsideConfirmed: mode === 'checkout' ? true : undefined,
      };

      const outcome = await executeOrQueue({
        kind,
        label: mode === 'checkin' ? 'Daily Check-In' : 'Daily Check-Out',
        payload,
        onlineExecutor: () => postStaffAction(action, payload),
      });

      const previousFailed = mode === 'checkin' ? queuedCheckin : queuedCheckout;
      if (previousFailed?.syncStatus === 'sync_failed') {
        await dismissFailedItem(previousFailed.clientMutationId);
      }

      setPhoto(null);
      setFormError('');
      if (outcome.syncState === 'server_confirmed') {
        toast.success(mode === 'checkin' ? 'Check-in confirmed by server!' : 'Check-out confirmed by server!');
        queryClient.invalidateQueries({ queryKey: ['staff-attendance'] });
      } else {
        toast.info('Offline: Attendance punch saved locally and queued for sync.');
      }
    } catch (err) {
      setFormError(err?.message || 'Attendance punch failed. Photo or network error — please retry.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-4">
      <Card
        title="Today's Attendance"
        subtitle={`IST Date: ${todayDate}`}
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
    </div>
  );
}

import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { postStaffAction, formatIstTime, getOrCreateDeviceId, getTodayIst } from '../lib/apiClient';
import { useStaffAuth } from '../lib/staffAuthContext';
import { useSync } from '../lib/syncEngine';
import { Button, Card, StatusBadge, useToast } from '../components/ui';

export default function AttendancePage() {
  const { staff } = useStaffAuth();
  const { executeOrQueue, queue, isOnline } = useSync();
  const queryClient = useQueryClient();
  const toast = useToast();

  const [photoBase64, setPhotoBase64] = useState('');
  const [mimeType, setMimeType] = useState('image/jpeg');
  const [submitting, setSubmitting] = useState(false);
  const [gpsStatusMsg, setGpsStatusMsg] = useState('');

  const attQuery = useQuery({
    queryKey: ['staff-attendance', staff?.staffId],
    queryFn: () => postStaffAction('getStaffAttendanceStatus', {}),
    staleTime: 30_000,
    retry: 1,
  });

  const record = attQuery.data?.record || null;
  const todayDate = attQuery.data?.todayDate || getTodayIst();
  const pendingCheckin = queue.some((q) => q.kind === 'attendance_checkin');
  const pendingCheckout = queue.some((q) => q.kind === 'attendance_checkout');

  const isCheckedIn = Boolean(record?.checkin_at || pendingCheckin);
  const isCheckedOut = Boolean(record?.checkout_at || pendingCheckout);

  function handlePhotoPick(e) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const b64 = dataUrl.split(',')[1] || '';
      setPhotoBase64(b64);
      setMimeType(file.type || 'image/jpeg');
    };
    reader.readAsDataURL(file);
  }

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
    if (mode === 'checkin' && isCheckedIn) {
      toast.warning('Check-in already recorded for today.');
      return;
    }
    if (mode === 'checkout' && isCheckedOut) {
      toast.warning('Check-out already recorded for today.');
      return;
    }
    if (!photoBase64) {
      toast.warning('Please capture or select a live selfie photo before punching.');
      return;
    }

    setSubmitting(true);
    try {
      const gps = await captureGps();
      const action = mode === 'checkin' ? 'submitStaffCheckIn' : 'submitStaffCheckOut';
      const kind = mode === 'checkin' ? 'attendance_checkin' : 'attendance_checkout';
      const payload = {
        photoBase64,
        mimeType,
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

      setPhotoBase64('');
      if (outcome.syncState === 'server_confirmed') {
        toast.success(mode === 'checkin' ? 'Check-in confirmed by server!' : 'Check-out confirmed by server!');
        queryClient.invalidateQueries({ queryKey: ['staff-attendance'] });
      } else {
        toast.info('Offline: Attendance punch saved locally and queued for sync.');
      }
    } catch (err) {
      toast.error(err.message || 'Attendance punch failed.');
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
      </Card>

      {(!isCheckedIn || !isCheckedOut) && (
        <Card
          title={!isCheckedIn ? 'Check-In Gate' : 'Shift Check-Out'}
          subtitle="Attendance is independent of job completion. Selfie photo required."
        >
          <div className="space-y-3">
            <label className="flex flex-col items-center justify-center p-4 rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 hover:bg-slate-100 cursor-pointer text-center">
              <span className="material-symbols-outlined text-3xl text-slate-500 mb-1">photo_camera</span>
              <span className="text-xs font-semibold text-slate-700">
                {photoBase64 ? 'Photo Ready — Tap to Retake' : 'Capture / Select Selfie Photo'}
              </span>
              <input
                type="file"
                accept="image/*"
                capture="user"
                onChange={handlePhotoPick}
                className="sr-only"
              />
            </label>

            {photoBase64 && (
              <img
                src={`data:${mimeType};base64,${photoBase64}`}
                alt="Attendance selfie preview"
                className="w-24 h-24 rounded-2xl object-cover border border-slate-200 mx-auto"
              />
            )}

            <Button
              variant={!isCheckedIn ? 'success' : 'primary'}
              size="lg"
              className="w-full"
              loading={submitting}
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

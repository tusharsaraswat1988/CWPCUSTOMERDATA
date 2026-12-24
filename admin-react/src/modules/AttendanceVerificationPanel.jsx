import React, { useMemo, useState } from 'react';
import {
  extractIstDate,
  formatIstDateTime,
} from '../lib/apiClient';
import { formatIstDateDisplay } from '../lib/dateTime';
import {
  AppIcon,
  Button,
  Card,
  DataTable,
  DateRangePicker,
  Dialog,
  Drawer,
  Input,
  Select,
  StatusBadge,
} from '../components/ui';

function attendanceTone(status) {
  const s = String(status || '').toLowerCase();
  if (s === 'present' || s === 'verified') return 'success';
  if (s === 'late' || s === 'half_day' || s === 'pending' || s === 'exception' || s === 'overridden') return 'warning';
  if (s === 'absent' || s === 'rejected') return 'danger';
  if (s === 'leave' || s === 'on_leave' || s === 'weekly_off') return 'info';
  return 'neutral';
}

function formatStatusLabel(status) {
  const raw = String(status || '').trim();
  if (!raw) return 'Unknown';
  return raw
    .split(/[_\s-]+/)
    .filter(Boolean)
    .map((p) => p.charAt(0).toUpperCase() + p.slice(1).toLowerCase())
    .join(' ');
}

function formatIstClock(value) {
  if (!value) return '';
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return '';
  return new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
  }).format(dt);
}

function formatDistance(meters) {
  const n = Number(meters);
  if (meters === null || meters === undefined || !Number.isFinite(n)) return null;
  if (n >= 1000) return `${(n / 1000).toFixed(1)} km`;
  return `${Math.round(n)}m`;
}

function formatDuration(hours) {
  const n = Number(hours);
  if (!Number.isFinite(n) || n <= 0) return null;
  const totalMins = Math.round(n * 60);
  const h = Math.floor(totalMins / 60);
  const m = totalMins % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${m}m`;
}

function getGeofenceMeta(status) {
  const s = String(status || '').toLowerCase().trim();
  if (s === 'inside') return { label: 'Inside', tone: 'success', icon: 'verified_user', isIssue: false };
  if (s === 'outside') return { label: 'Outside', tone: 'warning', icon: 'wrong_location', isIssue: true };
  if (s === 'location_unavailable') return { label: 'No GPS', tone: 'danger', icon: 'location_off', isIssue: true };
  if (s === 'location_inaccurate') return { label: 'Weak GPS', tone: 'warning', icon: 'gps_not_fixed', isIssue: true };
  if (s === 'invalid_location') return { label: 'Invalid GPS', tone: 'danger', icon: 'error', isIssue: true };
  if (s === 'config_conflict') return { label: 'Config Conflict', tone: 'danger', icon: 'warning', isIssue: true };
  return { label: 'Not set', tone: 'neutral', icon: 'location_searching', isIssue: false };
}

function normalizeRecord(row = {}) {
  const checkinAt = row.checkinAt || row.checkin_at || row.check_in_at || row.checkInAt || null;
  const checkoutAt = row.checkoutAt || row.checkout_at || row.check_out_at || row.checkOutAt || null;
  const checkinLat = row.checkinLat ?? row.checkin_lat ?? null;
  const checkinLng = row.checkinLng ?? row.checkin_lng ?? null;
  const checkoutLat = row.checkoutLat ?? row.checkout_lat ?? null;
  const checkoutLng = row.checkoutLng ?? row.checkout_lng ?? null;

  return {
    raw: row,
    id: row.id ?? `${row.staffId || row.staff_id}-${row.attendanceDate || row.attendance_date}`,
    attendanceDate: row.attendanceDate || row.attendance_date || row.date || '',
    staffId: row.staffId || row.staff_id || '',
    staffCode: row.staffCode || row.staff_code || '',
    staffName: row.staffName || row.staff_name || row.name || '',
    staffDesignation: row.staffDesignation || row.staff_designation || row.staff_designation_id || '',
    staffPhotoUrl: row.staffPhotoUrl || row.staff_photo_url || '',
    cityName: row.cityName || row.city_name || '',
    zoneName: row.zoneName || row.zone_name || '',
    shiftName: row.shiftName || row.shift_name || '',
    shiftStartTime: row.shiftStartTime || row.shift_start_time || '',
    shiftEndTime: row.shiftEndTime || row.shift_end_time || '',
    status: row.status || 'unknown',
    verificationStatus: row.verificationStatus || row.verification_status || 'pending',
    verifiedBy: row.verifiedBy || row.verified_by || null,
    verifiedAt: row.verifiedAt || row.verified_at || null,
    adminNote: row.adminNote || row.admin_note || null,
    workedHours: Number(row.workedHours ?? row.worked_hours ?? 0),
    overtimeMinutes: Number(row.overtimeMinutes ?? row.overtime_minutes ?? 0),
    lateMinutes: Number(row.lateMinutes ?? row.late_minutes ?? 0),
    earlyDepartureMinutes: Number(row.earlyDepartureMinutes ?? row.early_departure_minutes ?? 0),
    isLate: Boolean(row.isLate ?? row.is_late),
    isEarlyDeparture: Boolean(row.isEarlyDeparture ?? row.is_early_departure),
    checkin: {
      at: checkinAt,
      photoUrl: row.checkinPhotoUrl || row.checkin_photo_url || null,
      lat: checkinLat !== null && checkinLat !== '' ? Number(checkinLat) : null,
      lng: checkinLng !== null && checkinLng !== '' ? Number(checkinLng) : null,
      accuracyMeters: row.checkinAccuracyMeters ?? row.checkin_accuracy_m ?? null,
      locationName: row.checkinLocationName || row.checkin_location_name || null,
      distanceMeters: row.checkinDistanceMeters ?? row.checkin_distance_m ?? null,
      geofenceStatus: row.checkinGeofenceStatus || row.checkin_geofence_status || 'not_configured',
      deviceMismatch: Boolean(row.checkinDeviceMismatch ?? row.checkin_device_mismatch),
    },
    checkout: {
      at: checkoutAt,
      photoUrl: row.checkoutPhotoUrl || row.checkout_photo_url || null,
      lat: checkoutLat !== null && checkoutLat !== '' ? Number(checkoutLat) : null,
      lng: checkoutLng !== null && checkoutLng !== '' ? Number(checkoutLng) : null,
      accuracyMeters: row.checkoutAccuracyMeters ?? row.checkout_accuracy_m ?? null,
      locationName: row.checkoutLocationName || row.checkout_location_name || null,
      distanceMeters: row.checkoutDistanceMeters ?? row.checkout_distance_m ?? null,
      geofenceStatus: row.checkoutGeofenceStatus || row.checkout_geofence_status || 'not_configured',
      outsideConfirmed: Boolean(row.checkoutOutsideConfirmed ?? row.checkout_outside_confirmed),
      deviceMismatch: Boolean(row.checkoutDeviceMismatch ?? row.checkout_device_mismatch),
    },
  };
}

function mapsUrlFor(lat, lng) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return null;
  if (lat < -90 || lat > 90 || lng < -180 || lng > 180) return null;
  return `https://www.google.com/maps?q=${encodeURIComponent(`${lat},${lng}`)}`;
}

function PunchCell({ punch, type, record, onOpenPhoto, onInspect }) {
  const isCheckOut = type === 'checkout';
  if (!punch.at) {
    if (isCheckOut && record.checkin.at) {
      return (
        <div className="space-y-1">
          <StatusBadge label="Pending check-out" tone="warning" dot />
          <div className="text-[11px] text-slate-500">Checked in, awaiting out</div>
        </div>
      );
    }
    return <span className="text-xs text-slate-400 italic">{isCheckOut ? 'Not checked out' : 'Not checked in'}</span>;
  }

  const gf = getGeofenceMeta(punch.geofenceStatus);
  const distText = formatDistance(punch.distanceMeters);
  const mapUrl = mapsUrlFor(punch.lat, punch.lng);
  const clock = formatIstClock(punch.at);

  return (
    <div className="flex items-start gap-2.5 min-w-[200px]">
      {punch.photoUrl ? (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpenPhoto({ record, punch, type });
          }}
          className="group relative w-10 h-10 rounded-lg overflow-hidden border border-slate-200 bg-slate-100 shrink-0 focus:outline-none focus:ring-2 focus:ring-sky-500"
          title={`View ${isCheckOut ? 'Check-Out' : 'Check-In'} photo`}
        >
          <img
            src={punch.photoUrl}
            alt={`${record.staffName || 'Staff'} ${isCheckOut ? 'check-out' : 'check-in'}`}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform"
          />
          <span className="absolute inset-0 bg-slate-900/0 group-hover:bg-slate-900/35 flex items-center justify-center transition-colors">
            <AppIcon name="visibility" size={16} className="text-white opacity-0 group-hover:opacity-100 transition-opacity" />
          </span>
        </button>
      ) : (
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onInspect(record);
          }}
          className="w-10 h-10 rounded-lg border border-dashed border-slate-200 bg-slate-50 flex items-center justify-center text-slate-300 shrink-0 hover:border-slate-300"
          title="No photo captured"
        >
          <AppIcon name="visibility_off" size={16} />
        </button>
      )}

      <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-xs font-semibold text-slate-900 font-mono tabular-nums">
            {clock || formatIstDateTime(punch.at)}
          </span>
          {!isCheckOut && record.isLate ? (
            <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 text-[10px] font-medium whitespace-nowrap">
              +{record.lateMinutes}m late
            </span>
          ) : null}
          {isCheckOut && record.isEarlyDeparture ? (
            <span className="px-1.5 py-0.5 rounded bg-amber-50 text-amber-800 text-[10px] font-medium whitespace-nowrap">
              -{record.earlyDepartureMinutes}m early
            </span>
          ) : null}
          {isCheckOut && record.workedHours > 0 ? (
            <span className="text-[10px] font-medium text-slate-500 font-mono">
              {formatDuration(record.workedHours)}
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <StatusBadge label={gf.label} tone={gf.tone} />
          {distText ? (
            <span className="text-[11px] text-slate-600 font-mono" title="Distance from geofence center">
              {distText}
            </span>
          ) : null}
          {mapUrl ? (
            <a
              href={mapUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="inline-flex items-center gap-0.5 text-[11px] font-medium text-sky-700 hover:text-sky-900 hover:underline whitespace-nowrap"
              title={`Open ${isCheckOut ? 'check-out' : 'check-in'} GPS pin in Google Maps`}
            >
              <AppIcon name="location_on" size={13} />
              Map
            </a>
          ) : null}
        </div>

        {punch.locationName || punch.deviceMismatch || (isCheckOut && punch.outsideConfirmed) ? (
          <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
            {punch.locationName ? (
              <span className="truncate max-w-[160px]" title={punch.locationName}>
                {punch.locationName}
              </span>
            ) : null}
            {isCheckOut && punch.outsideConfirmed ? (
              <span className="px-1 py-0.5 rounded bg-amber-50 text-amber-800 text-[10px] font-medium">
                Confirmed outside
              </span>
            ) : null}
            {punch.deviceMismatch ? (
              <span className="px-1 py-0.5 rounded bg-rose-50 text-rose-700 text-[10px] font-medium">
                New device
              </span>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}

function PunchDetailCard({ title, icon, punch, type, record, onOpenPhoto }) {
  const isCheckOut = type === 'checkout';
  const gf = getGeofenceMeta(punch.geofenceStatus);
  const mapUrl = mapsUrlFor(punch.lat, punch.lng);
  const distText = formatDistance(punch.distanceMeters);

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-3.5 space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5">
          <AppIcon name={icon} size={15} className={isCheckOut ? 'text-indigo-600' : 'text-emerald-600'} />
          <span className="text-xs font-semibold text-slate-900 uppercase tracking-wide">{title}</span>
        </div>
        <StatusBadge label={punch.at ? gf.label : 'Pending'} tone={punch.at ? gf.tone : 'neutral'} dot />
      </div>

      {punch.photoUrl ? (
        <button
          type="button"
          onClick={() => onOpenPhoto({ record, punch, type })}
          className="group relative block w-full aspect-[4/3] rounded-lg overflow-hidden border border-slate-200 bg-slate-100"
        >
          <img
            src={punch.photoUrl}
            alt={`${title} photo`}
            className="w-full h-full object-cover"
          />
          <span className="absolute bottom-2 right-2 px-2 py-1 rounded-md bg-slate-900/75 text-white text-[11px] font-medium flex items-center gap-1 opacity-90 group-hover:opacity-100">
            <AppIcon name="open_in_new" size={13} />
            Enlarge
          </span>
        </button>
      ) : (
        <div className="w-full aspect-[4/3] rounded-lg border border-dashed border-slate-200 bg-slate-50 flex flex-col items-center justify-center text-slate-400 gap-1">
          <AppIcon name={punch.at ? 'visibility_off' : 'schedule'} size={22} />
          <span className="text-xs">{punch.at ? 'No photo attached' : isCheckOut ? 'No check-out yet' : 'No check-in yet'}</span>
        </div>
      )}

      {punch.at ? (
        <div className="space-y-2 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500">Time (IST)</span>
            <span className="font-mono font-semibold text-slate-900">{formatIstDateTime(punch.at)}</span>
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500">Location Match</span>
            <span className="text-slate-800 font-medium text-right">{punch.locationName || 'Not matched'}</span>
          </div>
          {distText ? (
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">Distance</span>
              <span className="font-mono text-slate-800">{distText}</span>
            </div>
          ) : null}
          {punch.accuracyMeters !== null && punch.accuracyMeters !== undefined && Number.isFinite(Number(punch.accuracyMeters)) ? (
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-500">GPS Accuracy</span>
              <span className="font-mono text-slate-800">±{Math.round(Number(punch.accuracyMeters))}m</span>
            </div>
          ) : null}
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500">Coordinates</span>
            {mapUrl ? (
              <a
                href={mapUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 font-mono text-sky-700 hover:text-sky-900 hover:underline"
              >
                {punch.lat.toFixed(5)}, {punch.lng.toFixed(5)}
                <AppIcon name="open_in_new" size={12} />
              </a>
            ) : (
              <span className="text-slate-400">Unavailable</span>
            )}
          </div>
          <div className="flex items-center justify-between gap-2">
            <span className="text-slate-500">Device Check</span>
            {punch.deviceMismatch ? (
              <StatusBadge label="Mismatch (New Device)" tone="danger" dot />
            ) : (
              <span className="text-emerald-700 font-medium">Primary / OK</span>
            )}
          </div>
          {isCheckOut && punch.outsideConfirmed ? (
            <div className="pt-1">
              <StatusBadge label="Staff confirmed outside geofence" tone="warning" dot />
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

export function AttendanceVerificationPanel({
  rows = [],
  staffRows = [],
  loading = false,
  error = null,
  onRetry,
  attStartDate,
  attEndDate,
  onDateRangeChange,
  attStaffId,
  onStaffIdChange,
  attGeofence,
  onGeofenceChange,
  canVerifyOnly = false,
  canOverrideAttendance = false,
  verifyMutation,
  overrideMutation,
  revertMutation,
  toast,
}) {
  const canVerifyAttendance = canVerifyOnly || canOverrideAttendance;
  const [inspectTarget, setInspectTarget] = useState(null);
  const [actionMode, setActionMode] = useState('verify');
  const [overrideStatus, setOverrideStatus] = useState('present');
  const [actionNote, setActionNote] = useState('');
  const [photoPreview, setPhotoPreview] = useState(null);

  const normalizedRows = useMemo(() => rows.map(normalizeRecord), [rows]);

  const stats = useMemo(() => {
    let checkedIn = 0;
    let checkedOut = 0;
    let missingOut = 0;
    let geofenceAlerts = 0;
    let pendingReview = 0;
    let deviceAlerts = 0;

    for (const r of normalizedRows) {
      if (r.checkin.at) checkedIn += 1;
      if (r.checkout.at) checkedOut += 1;
      if (r.checkin.at && !r.checkout.at) missingOut += 1;
      const inIssue = getGeofenceMeta(r.checkin.geofenceStatus).isIssue;
      const outIssue = getGeofenceMeta(r.checkout.geofenceStatus).isIssue;
      if (inIssue || outIssue) geofenceAlerts += 1;
      if (String(r.verificationStatus).toLowerCase() === 'pending') pendingReview += 1;
      if (r.checkin.deviceMismatch || r.checkout.deviceMismatch) deviceAlerts += 1;
    }

    return {
      total: normalizedRows.length,
      checkedIn,
      checkedOut,
      missingOut,
      geofenceAlerts,
      pendingReview,
      deviceAlerts,
    };
  }, [normalizedRows]);

  function openInspectDrawer(record, preferredMode = null) {
    setInspectTarget(record);
    const defaultMode = preferredMode || (canVerifyOnly ? 'verify' : 'override');
    setActionMode(defaultMode);
    setOverrideStatus(record.status || 'present');
    setActionNote('');
  }

  function closeInspectDrawer() {
    setInspectTarget(null);
    setActionNote('');
  }

  const columns = [
    {
      key: 'date',
      label: 'Date (IST)',
      sortValue: (r) => r.attendanceDate,
      render: (r) => (
        <div className="whitespace-nowrap">
          <div className="text-xs font-medium text-slate-900">
            {formatIstDateDisplay(r.attendanceDate, { compact: true })}
          </div>
          {r.shiftName || r.shiftStartTime ? (
            <div className="text-[11px] text-slate-500 font-mono">
              {r.shiftName || `${r.shiftStartTime}–${r.shiftEndTime}`}
            </div>
          ) : null}
        </div>
      ),
    },
    {
      key: 'staff',
      label: 'Staff',
      sortValue: (r) => r.staffName || r.staffCode || r.staffId,
      render: (r) => {
        const displayName = r.staffName || (r.staffCode ? r.staffCode : 'Unnamed Staff');
        const subMeta = [r.staffCode || (r.staffId ? `${String(r.staffId).slice(0, 8)}…` : ''), r.staffDesignation]
          .filter(Boolean)
          .join(' · ');
        const initials = String(displayName || 'S').trim().slice(0, 2).toUpperCase();
        return (
          <div className="flex items-center gap-2.5 min-w-[160px]">
            {r.staffPhotoUrl ? (
              <img
                src={r.staffPhotoUrl}
                alt={displayName}
                className="w-8 h-8 rounded-full object-cover border border-slate-200 shrink-0"
              />
            ) : (
              <div className="w-8 h-8 rounded-full bg-slate-100 border border-slate-200 flex items-center justify-center text-[11px] font-bold text-slate-600 shrink-0">
                {initials}
              </div>
            )}
            <div className="min-w-0">
              <div className="text-xs font-semibold text-slate-900 truncate">{displayName}</div>
              <div className="text-[11px] text-slate-500 font-mono truncate">{subMeta || '—'}</div>
              {r.zoneName || r.cityName ? (
                <div className="text-[10px] text-slate-400 truncate">
                  {[r.zoneName, r.cityName].filter(Boolean).join(', ')}
                </div>
              ) : null}
            </div>
          </div>
        );
      },
    },
    {
      key: 'checkin',
      label: 'Check-In',
      sortValue: (r) => r.checkin.at || '',
      render: (r) => (
        <PunchCell
          punch={r.checkin}
          type="checkin"
          record={r}
          onOpenPhoto={setPhotoPreview}
          onInspect={openInspectDrawer}
        />
      ),
    },
    {
      key: 'checkout',
      label: 'Check-Out',
      sortValue: (r) => r.checkout.at || '',
      render: (r) => (
        <PunchCell
          punch={r.checkout}
          type="checkout"
          record={r}
          onOpenPhoto={setPhotoPreview}
          onInspect={openInspectDrawer}
        />
      ),
    },
    {
      key: 'status',
      label: 'Status',
      sortValue: (r) => `${r.status}-${r.verificationStatus}`,
      render: (r) => {
        const ver = String(r.verificationStatus || '').toLowerCase();
        const isConfigException = String(r.adminNote || '').toLowerCase().includes('configuration exception');
        return (
          <div className="space-y-1 min-w-[140px]">
            <div className="flex flex-wrap items-center gap-1">
              <StatusBadge label={formatStatusLabel(r.status)} tone={attendanceTone(r.status)} dot />
              <StatusBadge label={formatStatusLabel(ver || 'pending')} tone={attendanceTone(ver)} />
            </div>
            {ver === 'rejected' && (r.adminNote || r.verifiedBy) ? (
              <div className="text-[11px] text-rose-700 leading-snug">
                {r.verifiedBy ? <span className="font-semibold">By {r.verifiedBy}: </span> : null}
                <span>{r.adminNote || 'Rejected'}</span>
              </div>
            ) : r.adminNote ? (
              <div
                className={`text-[11px] leading-snug flex items-start gap-1 ${
                  isConfigException ? 'text-amber-700' : 'text-slate-500'
                }`}
              >
                {isConfigException ? <AppIcon name="info" size={13} className="shrink-0 mt-0.5" /> : null}
                <span>{r.adminNote}</span>
              </div>
            ) : null}
          </div>
        );
      },
    },
    {
      key: 'actions',
      label: 'Actions',
      render: (r) => (
        <div className="flex flex-wrap items-center gap-1.5 whitespace-nowrap">
          <Button
            size="sm"
            variant="ghost"
            icon="visibility"
            onClick={(e) => {
              e.stopPropagation();
              openInspectDrawer(r);
            }}
          >
            Inspect
          </Button>
          {canVerifyAttendance && canVerifyOnly && String(r.verificationStatus || '').toLowerCase() !== 'verified' ? (
            <Button
              size="sm"
              variant="primary"
              disabled={verifyMutation?.isPending}
              onClick={(e) => {
                e.stopPropagation();
                verifyMutation.mutate({
                  staffId: r.staffId || r.staffCode,
                  attendanceDate: extractIstDate(r.attendanceDate || attStartDate),
                  decision: 'verified',
                  reason: 'Verified via Attendance & Exceptions',
                });
              }}
            >
              Verify
            </Button>
          ) : null}
          {canOverrideAttendance ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={(e) => {
                e.stopPropagation();
                openInspectDrawer(r, 'override');
              }}
            >
              Override
            </Button>
          ) : null}
        </div>
      ),
    },
  ];

  const activeInspect = useMemo(() => {
    if (!inspectTarget) return null;
    return normalizedRows.find((r) => String(r.id) === String(inspectTarget.id)) || inspectTarget;
  }, [inspectTarget, normalizedRows]);

  return (
    <div className="space-y-4">
      <Card
        title="Attendance Records & Verification"
        subtitle="Separate Check-In and Check-Out punches in IST with photo evidence, geofence matching, and verification controls."
      >
        {/* Summary strip */}
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2.5 mb-4">
          <div className="rounded-lg border border-slate-200 bg-slate-50/70 px-3 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-500">Total Logs</div>
            <div className="text-base font-bold text-slate-900 font-mono">{stats.total}</div>
          </div>
          <div className="rounded-lg border border-emerald-200/70 bg-emerald-50/50 px-3 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-emerald-700">Checked In</div>
            <div className="text-base font-bold text-emerald-900 font-mono">{stats.checkedIn}</div>
          </div>
          <div className="rounded-lg border border-sky-200/70 bg-sky-50/50 px-3 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-sky-700">Checked Out</div>
            <div className="text-base font-bold text-sky-900 font-mono">{stats.checkedOut}</div>
          </div>
          <div className="rounded-lg border border-amber-200/70 bg-amber-50/50 px-3 py-2">
            <div className="text-[10px] font-semibold uppercase tracking-wide text-amber-700">Pending Out</div>
            <div className="text-base font-bold text-amber-900 font-mono">{stats.missingOut}</div>
          </div>
          <div className={`rounded-lg border px-3 py-2 ${stats.geofenceAlerts > 0 ? 'border-rose-200 bg-rose-50/60' : 'border-slate-200 bg-slate-50/70'}`}>
            <div className={`text-[10px] font-semibold uppercase tracking-wide ${stats.geofenceAlerts > 0 ? 'text-rose-700' : 'text-slate-500'}`}>
              Location Alerts
            </div>
            <div className={`text-base font-bold font-mono ${stats.geofenceAlerts > 0 ? 'text-rose-900' : 'text-slate-900'}`}>
              {stats.geofenceAlerts}
            </div>
          </div>
          <div className={`rounded-lg border px-3 py-2 ${stats.pendingReview > 0 ? 'border-amber-200 bg-amber-50/50' : 'border-slate-200 bg-slate-50/70'}`}>
            <div className={`text-[10px] font-semibold uppercase tracking-wide ${stats.pendingReview > 0 ? 'text-amber-700' : 'text-slate-500'}`}>
              Pending Review
            </div>
            <div className={`text-base font-bold font-mono ${stats.pendingReview > 0 ? 'text-amber-900' : 'text-slate-900'}`}>
              {stats.pendingReview}
            </div>
          </div>
        </div>

        {/* Filters */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 mb-4">
          <DateRangePicker
            label="Date Range (IST)"
            startDate={attStartDate}
            endDate={attEndDate}
            clearable={false}
            onChange={({ startDate, endDate }) => onDateRangeChange({ startDate, endDate })}
          />
          <Select
            label="Staff"
            value={attStaffId}
            onChange={(e) => onStaffIdChange(e.target.value)}
            options={[
              { value: 'all', label: 'All staff' },
              ...staffRows.map((s) => ({
                value: s.staffCode || s.id,
                label: `${s.name} (${s.staffCode || s.id})`,
              })),
            ]}
          />
          <Select
            label="Location / Exception"
            value={attGeofence}
            onChange={(e) => onGeofenceChange(e.target.value)}
            options={[
              { value: 'all', label: 'All records' },
              { value: 'inside', label: 'Inside geofence' },
              { value: 'outside', label: 'Outside geofence' },
              { value: 'issue', label: 'All location alerts' },
              { value: 'not_configured', label: 'Geofence not configured' },
              { value: 'missing_checkout', label: 'Pending check-out' },
              { value: 'device_mismatch', label: 'Device mismatch' },
            ]}
          />
        </div>

        <DataTable
          columns={columns}
          rows={normalizedRows}
          loading={loading}
          error={error}
          onRetry={onRetry}
          emptyTitle="No attendance records found for this date window"
          emptyDescription="Adjust the date range, staff filter, or location filter to inspect records."
          keyField="id"
          onRowClick={(r) => openInspectDrawer(r)}
          ariaLabel="Attendance records table"
        />
      </Card>

      {/* Side-by-side Attendance Evidence & Action Drawer */}
      <Drawer
        open={Boolean(activeInspect)}
        onClose={closeInspectDrawer}
        width="max-w-3xl"
        title={activeInspect ? `${activeInspect.staffName || activeInspect.staffCode || 'Staff'} — Attendance Evidence` : 'Attendance Evidence'}
        subtitle={
          activeInspect
            ? `${formatIstDateDisplay(activeInspect.attendanceDate)}${activeInspect.staffCode ? ` · ${activeInspect.staffCode}` : ''}${activeInspect.staffDesignation ? ` · ${activeInspect.staffDesignation}` : ''}`
            : ''
        }
      >
        {activeInspect ? (
          <div className="space-y-5">
            {/* Status overview bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-slate-50 px-4 py-3">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge label={formatStatusLabel(activeInspect.status)} tone={attendanceTone(activeInspect.status)} dot />
                <StatusBadge label={formatStatusLabel(activeInspect.verificationStatus)} tone={attendanceTone(activeInspect.verificationStatus)} />
                {activeInspect.isLate ? (
                  <StatusBadge label={`Late +${activeInspect.lateMinutes}m`} tone="warning" />
                ) : null}
                {activeInspect.isEarlyDeparture ? (
                  <StatusBadge label={`Early -${activeInspect.earlyDepartureMinutes}m`} tone="warning" />
                ) : null}
              </div>
              <div className="text-xs text-slate-600 font-mono">
                {activeInspect.workedHours > 0 ? (
                  <span>Worked: <strong>{formatDuration(activeInspect.workedHours)}</strong></span>
                ) : (
                  <span>Shift: {activeInspect.shiftName || (activeInspect.shiftStartTime ? `${activeInspect.shiftStartTime}–${activeInspect.shiftEndTime}` : 'Not configured')}</span>
                )}
                {activeInspect.overtimeMinutes > 0 ? (
                  <span className="ml-3 text-emerald-700">OT: +{activeInspect.overtimeMinutes}m</span>
                ) : null}
              </div>
            </div>

            {activeInspect.adminNote ? (
              <div className="rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-900 flex items-start gap-2">
                <AppIcon name="info" size={15} className="text-amber-700 shrink-0 mt-0.5" />
                <div>
                  <span className="font-semibold">Note / Exception: </span>
                  {activeInspect.adminNote}
                </div>
              </div>
            ) : null}

            {/* Separate Check-In & Check-Out Cards */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <PunchDetailCard
                title="Check-In Evidence"
                icon="check_circle"
                punch={activeInspect.checkin}
                type="checkin"
                record={activeInspect}
                onOpenPhoto={setPhotoPreview}
              />
              <PunchDetailCard
                title="Check-Out Evidence"
                icon="logout"
                punch={activeInspect.checkout}
                type="checkout"
                record={activeInspect}
                onOpenPhoto={setPhotoPreview}
              />
            </div>

            {activeInspect.verifiedBy || activeInspect.verifiedAt ? (
              <div className="text-xs text-slate-500 flex flex-wrap items-center gap-x-4 gap-y-1">
                {activeInspect.verifiedBy ? <span>Last reviewed by: <strong className="text-slate-700">{activeInspect.verifiedBy}</strong></span> : null}
                {activeInspect.verifiedAt ? <span>At: <span className="font-mono">{formatIstDateTime(activeInspect.verifiedAt)}</span></span> : null}
              </div>
            ) : null}

            {/* Verify / Reject / Override controls */}
            {canVerifyAttendance ? (
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900 uppercase tracking-wide">
                    Review &amp; Action
                  </span>
                  <div className="flex flex-wrap gap-1.5">
                    {canVerifyOnly ? (
                      <Button
                        size="sm"
                        variant={actionMode === 'verify' ? 'primary' : 'secondary'}
                        onClick={() => setActionMode('verify')}
                      >
                        Verify / Reject
                      </Button>
                    ) : null}
                    {canOverrideAttendance ? (
                      <Button
                        size="sm"
                        variant={actionMode === 'override' ? 'primary' : 'secondary'}
                        onClick={() => setActionMode('override')}
                      >
                        Admin Override
                      </Button>
                    ) : null}
                  </div>
                </div>

                {actionMode === 'verify' && canVerifyOnly ? (
                  <div className="space-y-3">
                    <Input
                      label="Verification Note (optional)"
                      placeholder="Reason for verification or rejection..."
                      value={actionNote}
                      onChange={(e) => setActionNote(e.target.value)}
                    />
                    <div className="flex flex-wrap gap-2">
                      <Button
                        disabled={verifyMutation?.isPending}
                        loading={verifyMutation?.isPending}
                        onClick={() => {
                          verifyMutation.mutate(
                            {
                              staffId: activeInspect.staffId || activeInspect.staffCode,
                              attendanceDate: extractIstDate(activeInspect.attendanceDate || attStartDate),
                              decision: 'verified',
                              reason: actionNote,
                            },
                            { onSuccess: () => closeInspectDrawer() }
                          );
                        }}
                      >
                        Approve &amp; Verify
                      </Button>
                      <Button
                        variant="danger"
                        disabled={verifyMutation?.isPending}
                        onClick={() => {
                          verifyMutation.mutate(
                            {
                              staffId: activeInspect.staffId || activeInspect.staffCode,
                              attendanceDate: extractIstDate(activeInspect.attendanceDate || attStartDate),
                              decision: 'rejected',
                              reason: actionNote || 'Rejected by supervisor',
                            },
                            { onSuccess: () => closeInspectDrawer() }
                          );
                        }}
                      >
                        Reject
                      </Button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <Select
                        label="Override Status"
                        value={overrideStatus}
                        onChange={(e) => setOverrideStatus(e.target.value)}
                        options={[
                          { value: 'present', label: 'Present' },
                          { value: 'half_day', label: 'Half Day' },
                          { value: 'late', label: 'Late' },
                          { value: 'absent', label: 'Absent' },
                          { value: 'on_leave', label: 'On Leave' },
                          { value: 'weekly_off', label: 'Weekly Off' },
                        ]}
                      />
                      <Input
                        label="Override Reason (Required)"
                        required
                        placeholder="Reason for attendance override..."
                        value={actionNote}
                        onChange={(e) => setActionNote(e.target.value)}
                      />
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        disabled={overrideMutation?.isPending || revertMutation?.isPending}
                        loading={overrideMutation?.isPending}
                        onClick={() => {
                          if (!actionNote.trim()) {
                            toast?.error('Reason is required for attendance override.');
                            return;
                          }
                          overrideMutation.mutate(
                            {
                              staffId: activeInspect.staffId || activeInspect.staffCode,
                              attendanceDate: extractIstDate(activeInspect.attendanceDate || attStartDate),
                              status: overrideStatus,
                              adminNote: actionNote.trim(),
                            },
                            { onSuccess: () => closeInspectDrawer() }
                          );
                        }}
                      >
                        Save Attendance Override
                      </Button>
                      {String(activeInspect.verificationStatus || '').toLowerCase() === 'overridden' ? (
                        <Button
                          variant="danger"
                          disabled={revertMutation?.isPending || overrideMutation?.isPending}
                          loading={revertMutation?.isPending}
                          onClick={() => {
                            if (!actionNote.trim()) {
                              toast?.error('Reason is required to revert an attendance override.');
                              return;
                            }
                            revertMutation.mutate(
                              {
                                attendanceId: activeInspect.id,
                                staffId: activeInspect.staffId || activeInspect.staffCode,
                                attendanceDate: extractIstDate(activeInspect.attendanceDate || attStartDate),
                                reason: actionNote.trim(),
                              },
                              { onSuccess: () => closeInspectDrawer() }
                            );
                          }}
                        >
                          Revert Override to Pending
                        </Button>
                      ) : null}
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="text-xs text-slate-500 italic">You have read-only access to attendance records.</div>
            )}
          </div>
        ) : null}
      </Drawer>

      {/* Photo Lightbox Dialog */}
      <Dialog
        open={Boolean(photoPreview)}
        onClose={() => setPhotoPreview(null)}
        maxWidth="max-w-xl"
        title={
          photoPreview
            ? `${photoPreview.type === 'checkout' ? 'Check-Out' : 'Check-In'} Photo — ${photoPreview.record.staffName || photoPreview.record.staffCode || 'Staff'}`
            : 'Attendance Photo'
        }
        subtitle={
          photoPreview?.punch?.at ? formatIstDateTime(photoPreview.punch.at) : ''
        }
      >
        {photoPreview ? (
          <div className="space-y-3">
            <div className="rounded-xl overflow-hidden border border-slate-200 bg-slate-900 flex items-center justify-center max-h-[65vh]">
              <img
                src={photoPreview.punch.photoUrl}
                alt="Attendance evidence"
                className="max-h-[65vh] w-auto object-contain"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-2">
                <StatusBadge
                  label={getGeofenceMeta(photoPreview.punch.geofenceStatus).label}
                  tone={getGeofenceMeta(photoPreview.punch.geofenceStatus).tone}
                />
                {photoPreview.punch.locationName ? (
                  <span className="text-slate-700 font-medium">{photoPreview.punch.locationName}</span>
                ) : null}
                {formatDistance(photoPreview.punch.distanceMeters) ? (
                  <span className="font-mono text-slate-500">{formatDistance(photoPreview.punch.distanceMeters)} away</span>
                ) : null}
              </div>
              {mapsUrlFor(photoPreview.punch.lat, photoPreview.punch.lng) ? (
                <a
                  href={mapsUrlFor(photoPreview.punch.lat, photoPreview.punch.lng)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-medium text-sky-700 hover:text-sky-900 hover:underline"
                >
                  <AppIcon name="location_on" size={13} />
                  Open in Google Maps
                </a>
              ) : null}
            </div>
          </div>
        ) : null}
      </Dialog>
    </div>
  );
}

export default AttendanceVerificationPanel;

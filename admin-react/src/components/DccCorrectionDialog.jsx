import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { AppIcon, Button, Dialog, Select, StatusBadge, Textarea, useToast } from './ui';
import { restRequest } from '../lib/apiClient';
import { formatIstDateDisplay } from '../lib/dateTime';

export const CANONICAL_DCC_STATUS_OPTIONS = [
  { value: 'completed', label: 'Completed' },
  { value: 'auto_generated', label: 'Pending Cleaning' },
  { value: 'car_not_available', label: 'Customer Unavailable (Car Not Present)' },
  { value: 'customer_skipped', label: 'Customer Skipped' },
  { value: 'missed', label: 'Company Missed' },
  { value: 'cancelled', label: 'Cancelled' },
];

export const CORRECTION_REASON_OPTIONS = [
  { value: '', label: 'Select a correction reason…' },
  { value: 'missed_registration', label: 'Cleaning performed, staff forgot to register' },
  { value: 'marked_completed_incorrectly', label: 'Vehicle not cleaned — marked completed incorrectly' },
  { value: 'wrong_image_uploaded', label: 'Incorrect vehicle/spot image uploaded' },
  { value: 'wrong_status_unavailable', label: 'Incorrectly marked unavailable or skipped' },
  { value: 'wrong_staff_attribution', label: 'Incorrect actual executing staff' },
  { value: 'missing_historical_entry', label: 'Missing historical cleaning entry' },
  { value: 'incorrect_remarks', label: 'Incorrect remarks or notes' },
  { value: 'sync_issue', label: 'Network or offline synchronization issue' },
  { value: 'admin_reversal', label: 'Correction of a previous admin entry' },
  { value: 'other', label: 'Other (remarks mandatory)' },
];

function getStatusBadgeMeta(code) {
  const s = String(code || '').toLowerCase().trim();
  if (s === 'completed') return { label: 'Completed', tone: 'success' };
  if (s === 'missed') return { label: 'Company Missed', tone: 'danger' };
  if (s === 'car_not_available' || s === 'car_not_present') return { label: 'Unavailable', tone: 'warning' };
  if (s === 'customer_skipped' || s === 'skipped') return { label: 'Skipped', tone: 'warning' };
  if (s === 'cancelled') return { label: 'Cancelled', tone: 'neutral' };
  return { label: 'Pending Cleaning', tone: 'info' };
}

function makeIdempotencyKey() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `dcc-corr-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

const MAX_FILE_BYTES = 5 * 1024 * 1024;
const ALLOWED_MIME = ['image/jpeg', 'image/png', 'image/webp'];

/**
 * Unified compact enterprise dialog for:
 *  - mode="correct": Correcting an existing DCC job (status, staff, reason, remarks, image upload/remove/replace)
 *  - mode="historical": Recording a genuinely missing historical DCC job
 */
export function DccCorrectionDialog({
  open,
  onClose,
  mode = 'correct',
  job = null,
  historicalContext = null,
  onSuccess,
}) {
  const toast = useToast();
  const fileInputRef = useRef(null);

  const isHistorical = mode === 'historical';
  const currentStatus = isHistorical ? 'none' : String(job?.status || 'auto_generated').toLowerCase().trim();
  const existingPhotoUrl = isHistorical ? null : (job?.photo_url || null);

  const [status, setStatus] = useState('completed');
  const [actualStaffId, setActualStaffId] = useState('');
  const [reasonCode, setReasonCode] = useState('');
  const [remarks, setRemarks] = useState('');
  const [photoAction, setPhotoAction] = useState('keep'); // keep | upload | replace | remove
  const [selectedFileData, setSelectedFileData] = useState(null); // { base64, mimeType, fileName, previewUrl }
  const [previewExpanded, setPreviewExpanded] = useState(null);
  const [confirmStep, setConfirmStep] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [idempotencyKey, setIdempotencyKey] = useState('');

  // Reset cleanly whenever dialog opens or target changes
  useEffect(() => {
    if (!open) return;
    setStatus(isHistorical ? 'completed' : String(job?.status || 'auto_generated').toLowerCase().trim());
    setActualStaffId(isHistorical ? '' : (job?.actual_staff_id ? String(job.actual_staff_id) : ''));
    setReasonCode(isHistorical ? 'missing_historical_entry' : '');
    setRemarks('');
    setPhotoAction('keep');
    setSelectedFileData(null);
    setPreviewExpanded(null);
    setConfirmStep(false);
    setSubmitting(false);
    setErrorMsg('');
    setIdempotencyKey(makeIdempotencyKey());
  }, [open, mode, job?.id, historicalContext?.jobDate, historicalContext?.vehicleId]);

  const staffQuery = useQuery({
    queryKey: ['dcc-correction-staff-list'],
    queryFn: () => restRequest('/api/v1/workforce/staff?status=active'),
    enabled: Boolean(open),
    staleTime: 60_000,
  });

  const staffOptions = useMemo(() => {
    const raw = Array.isArray(staffQuery.data?.staff)
      ? staffQuery.data.staff
      : (Array.isArray(staffQuery.data?.records) ? staffQuery.data.records : []);
    return [
      { value: '', label: 'Keep / Use default assigned staff' },
      ...raw.map((s) => ({
        value: String(s.id),
        label: `${s.name || s.staff_code}${s.staff_code ? ` (${s.staff_code})` : ''}`,
      })),
    ];
  }, [staffQuery.data]);

  const isReversingCompletion = !isHistorical && currentStatus === 'completed' && status !== 'completed';
  const willInvalidateExistingProof = isReversingCompletion && Boolean(existingPhotoUrl || job?.gps_lat != null);
  const needsConfirmation = isReversingCompletion || (photoAction === 'remove' && Boolean(existingPhotoUrl));

  const customerName = isHistorical ? (historicalContext?.customerName || '—') : (job?.customer_name || '—');
  const regNo = isHistorical ? (historicalContext?.registrationNo || '—') : (job?.registration_no || '—');
  const serviceDate = isHistorical ? historicalContext?.jobDate : job?.job_date;
  const assignedStaffName = isHistorical
    ? (historicalContext?.assignedStaffName || 'Assigned from route')
    : (job?.staff_name || job?.assigned_staff_code || 'Unassigned');

  const gpsSummary = useMemo(() => {
    if (isHistorical || !job) return 'No GPS data (historical entry)';
    if (job.gps_verified === true && job.photo_source !== 'admin_uploaded') {
      const dist = job.gps_distance_meters != null ? ` (${Math.round(Number(job.gps_distance_meters))}m)` : '';
      return `Verified inside geofence${dist}`;
    }
    if (job.gps_lat != null && job.gps_lng != null) {
      return `Recorded (${Number(job.gps_lat).toFixed(4)}, ${Number(job.gps_lng).toFixed(4)}) · Unverified`;
    }
    return 'Not recorded';
  }, [isHistorical, job]);

  const handleFileChange = (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setErrorMsg('');
    if (!ALLOWED_MIME.includes(file.type)) {
      setErrorMsg('Only JPEG, PNG, or WebP images are allowed.');
      e.target.value = '';
      return;
    }
    if (file.size > MAX_FILE_BYTES) {
      setErrorMsg('Image size must be 5 MB or less.');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      setSelectedFileData({
        base64: dataUrl,
        mimeType: file.type,
        fileName: file.name,
        previewUrl: dataUrl,
      });
      setPhotoAction(existingPhotoUrl ? 'replace' : 'upload');
    };
    reader.onerror = () => setErrorMsg('Could not read the selected image file.');
    reader.readAsDataURL(file);
  };

  const handleRemoveImage = () => {
    setSelectedFileData(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    setPhotoAction(existingPhotoUrl ? 'remove' : 'keep');
  };

  const validate = () => {
    if (!reasonCode) {
      setErrorMsg('Please select a correction reason.');
      return false;
    }
    if (reasonCode === 'other' && !remarks.trim()) {
      setErrorMsg('Additional remarks are mandatory when reason is "Other".');
      return false;
    }
    if (status === 'cancelled' && !remarks.trim()) {
      setErrorMsg('Please provide remarks explaining why this cleaning job is cancelled.');
      return false;
    }
    if ((photoAction === 'upload' || photoAction === 'replace') && !selectedFileData?.base64) {
      setErrorMsg('Please choose an image file or cancel the upload.');
      return false;
    }
    return true;
  };

  const submitCorrection = async () => {
    setErrorMsg('');
    if (!validate()) return;
    setSubmitting(true);
    try {
      let res;
      if (isHistorical) {
        res = await restRequest('/api/v1/ops/dcc/reports/historical', {
          method: 'POST',
          body: {
            vehicleId: historicalContext?.vehicleId,
            jobDate: historicalContext?.jobDate,
            status,
            actualStaffId: actualStaffId || null,
            reasonCode,
            remarks: remarks.trim(),
            photoData: status === 'completed' && selectedFileData
              ? { base64: selectedFileData.base64, mimeType: selectedFileData.mimeType }
              : null,
            idempotencyKey,
          },
        });
      } else {
        const effectivePhotoAction = isReversingCompletion
          ? 'remove'
          : (status === 'completed' ? photoAction : 'keep');
        res = await restRequest(`/api/v1/ops/dcc/reports/${encodeURIComponent(job.id)}/correct`, {
          method: 'POST',
          body: {
            expectedVersion: job?.version ?? 1,
            idempotencyKey,
            status,
            actualStaffId: actualStaffId === '' ? undefined : actualStaffId,
            reasonCode,
            remarks: remarks.trim(),
            photoAction: effectivePhotoAction,
            photoData: (effectivePhotoAction === 'upload' || effectivePhotoAction === 'replace') && selectedFileData
              ? { base64: selectedFileData.base64, mimeType: selectedFileData.mimeType }
              : null,
          },
        });
      }
      toast.success(
        isHistorical
          ? 'Historical cleaning entry recorded.'
          : (res?.idempotent ? 'Correction was already applied.' : 'DCC entry corrected successfully.')
      );
      onSuccess?.(res?.job || null, res);
      onClose?.();
    } catch (err) {
      const msg = err?.message || 'Failed to save correction.';
      setErrorMsg(msg);
      toast.error(msg);
    } finally {
      setSubmitting(false);
    }
  };

  const handlePrimaryClick = () => {
    setErrorMsg('');
    if (!validate()) return;
    if (needsConfirmation && !confirmStep) {
      setConfirmStep(true);
      return;
    }
    submitCorrection();
  };

  const beforeMeta = getStatusBadgeMeta(currentStatus);
  const afterMeta = getStatusBadgeMeta(status);

  return (
    <>
      <Dialog
        open={open}
        onClose={submitting ? () => {} : onClose}
        title={isHistorical ? 'Record Historical Cleaning Entry' : 'Correct DCC Entry'}
        subtitle={
          isHistorical
            ? `Log a genuinely missed entry for ${formatIstDateDisplay(serviceDate, { compact: true })}`
            : `${regNo} · ${formatIstDateDisplay(serviceDate, { compact: true })}`
        }
        maxWidthClass="max-w-2xl"
        footer={
          confirmStep ? (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <span className="text-[11px] font-medium text-amber-800">
                Please confirm this consequential correction.
              </span>
              <div className="flex items-center gap-2">
                <Button size="sm" variant="secondary" onClick={() => setConfirmStep(false)} disabled={submitting}>
                  Back
                </Button>
                <Button size="sm" variant="danger" loading={submitting} onClick={submitCorrection}>
                  Confirm & Save Correction
                </Button>
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-end gap-2">
              <Button size="sm" variant="secondary" onClick={onClose} disabled={submitting}>
                Cancel
              </Button>
              <Button size="sm" variant="primary" loading={submitting} onClick={handlePrimaryClick}>
                {needsConfirmation ? 'Review & Save Correction' : 'Save Correction'}
              </Button>
            </div>
          )
        }
      >
        <div className="space-y-3 text-xs">
          {/* Read-only Context Bar */}
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 rounded-md border border-slate-200 bg-slate-50 px-3 py-2">
            <div className="min-w-0">
              <p className="text-[10px] uppercase tracking-wide text-slate-500">Customer</p>
              <p className="font-medium text-slate-900 truncate">{customerName}</p>
            </div>
            <div className="min-w-0">
              <p className="text-[10px] uppercase tracking-wide text-slate-500">Vehicle</p>
              <p className="font-semibold text-slate-900 tabular-nums truncate">{regNo}</p>
            </div>
            <div className="min-w-0">
              <p className="text-[10px] uppercase tracking-wide text-slate-500">Service Date</p>
              <p className="font-medium text-slate-900 tabular-nums truncate">
                {serviceDate ? formatIstDateDisplay(serviceDate, { compact: true }) : '—'}
              </p>
            </div>
            <div className="min-w-0">
              <p className="text-[10px] uppercase tracking-wide text-slate-500">Assigned Staff</p>
              <p className="font-medium text-slate-900 truncate">{assignedStaffName}</p>
            </div>
          </div>

          {/* Before / After Status Bar */}
          {!isHistorical ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-3 py-2">
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-slate-500">Status change:</span>
                <StatusBadge label={beforeMeta.label} tone={beforeMeta.tone} dot />
                <AppIcon name="arrow_forward" size={14} className="text-slate-400" />
                <StatusBadge label={afterMeta.label} tone={afterMeta.tone} dot />
              </div>
              <span className="text-[10px] text-slate-400 tabular-nums">Rev v{job?.version ?? 1}</span>
            </div>
          ) : null}

          {/* Main Editable Form */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <Select
              label={isHistorical ? 'Historical Status' : 'Corrected Status'}
              value={status}
              options={CANONICAL_DCC_STATUS_OPTIONS}
              onChange={(e) => {
                setStatus(e.target.value);
                setConfirmStep(false);
                setErrorMsg('');
              }}
              disabled={submitting}
            />
            <Select
              label="Actual Executing Staff"
              value={actualStaffId}
              options={staffOptions}
              onChange={(e) => setActualStaffId(e.target.value)}
              disabled={submitting || staffQuery.isLoading}
            />
          </div>

          <Select
            label="Correction Reason"
            required
            value={reasonCode}
            options={CORRECTION_REASON_OPTIONS}
            onChange={(e) => {
              setReasonCode(e.target.value);
              setErrorMsg('');
            }}
            disabled={submitting}
          />

          <Textarea
            label={reasonCode === 'other' || status === 'cancelled' ? 'Additional Remarks (Mandatory)' : 'Additional Remarks'}
            required={reasonCode === 'other' || status === 'cancelled'}
            rows={2}
            placeholder="Add concise audit context for this correction…"
            value={remarks}
            onChange={(e) => {
              setRemarks(e.target.value);
              setErrorMsg('');
            }}
            disabled={submitting}
          />

          {/* Automatic Proof Removal Warning when Reversing Completion */}
          {isReversingCompletion ? (
            <div className="rounded-md border border-amber-300 bg-amber-50 px-3 py-2 text-[11px] text-amber-900 flex items-start gap-2" role="alert">
              <AppIcon name="warning" size={16} className="shrink-0 mt-0.5 text-amber-700" />
              <div>
                <p className="font-semibold">Automatic Evidence Invalidation</p>
                <p className="mt-0.5">
                  Changing status from <strong>Completed</strong> to <strong>{afterMeta.label}</strong> will automatically remove any active completion photo and GPS-verified indication from this service record.
                  {willInvalidateExistingProof ? ' The invalidated evidence will be preserved securely in restricted audit history only.' : ''}
                </p>
              </div>
            </div>
          ) : (
            /* Optional Supporting Image Management (only when keeping/setting completed) */
            status === 'completed' ? (
              <div className="rounded-md border border-slate-200 bg-slate-50 p-2.5 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-[11px] font-semibold text-slate-800">
                      Supporting Image <span className="font-normal text-slate-500">(Optional for Admin)</span>
                    </p>
                    <p className="text-[10px] text-slate-500">
                      Admin-uploaded images are labeled as supporting evidence — never GPS or live-camera verified.
                    </p>
                  </div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="hidden"
                    onChange={handleFileChange}
                  />
                  <div className="flex items-center gap-1.5">
                    <Button
                      size="xs"
                      variant="secondary"
                      icon="upload"
                      disabled={submitting}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      {existingPhotoUrl && photoAction !== 'remove' ? 'Replace' : 'Upload Photo'}
                    </Button>
                    {(selectedFileData || (existingPhotoUrl && photoAction !== 'remove')) ? (
                      <Button
                        size="xs"
                        variant="ghost"
                        icon="delete"
                        disabled={submitting}
                        onClick={handleRemoveImage}
                      >
                        Remove
                      </Button>
                    ) : null}
                  </div>
                </div>

                {/* Image preview state */}
                {selectedFileData ? (
                  <div className="flex items-center gap-3 rounded border border-blue-200 bg-blue-50/60 p-2">
                    <button
                      type="button"
                      onClick={() => setPreviewExpanded(selectedFileData.previewUrl)}
                      className="shrink-0 rounded overflow-hidden border border-blue-200 cursor-pointer"
                    >
                      <img src={selectedFileData.previewUrl} alt="New upload preview" className="w-16 h-12 object-cover" />
                    </button>
                    <div className="min-w-0 text-[11px]">
                      <p className="font-medium text-blue-900 truncate">{selectedFileData.fileName}</p>
                      <p className="text-blue-700">
                        {existingPhotoUrl ? 'Will replace active image (old image archived)' : 'Will be saved as Admin Uploaded Evidence'}
                      </p>
                    </div>
                  </div>
                ) : existingPhotoUrl && photoAction !== 'remove' ? (
                  <div className="flex items-center gap-3 rounded border border-slate-200 bg-white p-2">
                    <button
                      type="button"
                      onClick={() => setPreviewExpanded(existingPhotoUrl)}
                      className="shrink-0 rounded overflow-hidden border border-slate-200 cursor-pointer"
                    >
                      <img src={existingPhotoUrl} alt="Existing cleaning proof" className="w-16 h-12 object-cover" />
                    </button>
                    <div className="min-w-0 text-[11px]">
                      <p className="font-medium text-slate-900">
                        {job?.photo_source === 'admin_uploaded' ? 'Admin Uploaded Evidence' : 'Current Active Proof'}
                      </p>
                      <p className="text-slate-500">Click thumbnail to preview, or use Replace / Remove.</p>
                    </div>
                  </div>
                ) : photoAction === 'remove' ? (
                  <div className="rounded border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] text-rose-800">
                    Active image will be removed and archived in restricted audit history.
                  </div>
                ) : (
                  <p className="text-[11px] text-slate-500 italic">
                    No photo attached. You can still mark this cleaning Completed without an image.
                  </p>
                )}
              </div>
            ) : null
          )}

          {/* Read-only GPS Summary */}
          <div className="flex items-center justify-between gap-2 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-[11px]">
            <span className="text-slate-500">Existing GPS Evidence</span>
            <span className="font-medium text-slate-800 text-right">{gpsSummary}</span>
          </div>

          {/* Inline Error */}
          {errorMsg ? (
            <div className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] text-rose-800" role="alert">
              {errorMsg}
            </div>
          ) : null}

          {/* Explicit Confirmation Banner */}
          {confirmStep ? (
            <div className="rounded-md border border-rose-300 bg-rose-50 px-3 py-2 text-[11px] text-rose-900">
              <p className="font-semibold">Confirm Evidence Removal & Status Change</p>
              <p className="mt-0.5">
                {isReversingCompletion
                  ? `You are changing this job from Completed to ${afterMeta.label}. Active completion proof and GPS-verified indication will be removed from the active record and archived for audit.`
                  : 'You are removing the active supporting image from this record. It will remain archived in restricted audit history.'}
              </p>
            </div>
          ) : null}
        </div>
      </Dialog>

      {previewExpanded ? (
        <div
          role="dialog"
          aria-label="Expanded image preview"
          className="fixed inset-0 z-[120] bg-slate-950/80 flex items-center justify-center p-4"
          onClick={() => setPreviewExpanded(null)}
        >
          <div className="relative max-w-2xl w-full bg-white rounded-md p-2" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between pb-2 px-1">
              <span className="text-xs font-semibold text-slate-900">Image Preview · {regNo}</span>
              <button
                type="button"
                onClick={() => setPreviewExpanded(null)}
                aria-label="Close preview"
                className="p-1 rounded hover:bg-slate-100 text-slate-600 cursor-pointer"
              >
                <AppIcon name="close" size={18} />
              </button>
            </div>
            <img src={previewExpanded} alt="Expanded evidence preview" className="w-full max-h-[75vh] object-contain rounded bg-slate-100" />
          </div>
        </div>
      ) : null}
    </>
  );
}

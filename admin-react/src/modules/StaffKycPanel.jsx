import React, { useRef, useState } from 'react';
import { Button, Input, StatusBadge } from '../components/ui';

export const ALLOWED_KYC_MIME = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);
export const MAX_KYC_BYTES = 5 * 1024 * 1024;

export function formatFileSize(bytes) {
  const n = Number(bytes || 0);
  if (!n) return '';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

export function readKycFileAsPayload(file) {
  return new Promise((resolve, reject) => {
    if (!file) return resolve(null);
    if (!ALLOWED_KYC_MIME.has(file.type)) {
      return reject(new Error('Unsupported file type. Allowed: JPEG, PNG, WEBP, PDF.'));
    }
    if (file.size > MAX_KYC_BYTES) {
      return reject(new Error('File size exceeds 5 MB limit.'));
    }
    const reader = new FileReader();
    reader.onload = () => {
      resolve({
        name: file.name,
        type: file.type,
        size: file.size,
        dataUrl: reader.result,
      });
    };
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });
}

export function KycFileDropBox({
  label,
  accept = '.jpg,.jpeg,.png,.webp,.pdf',
  value,
  existingMeta = null,
  onSelectFile,
  onError,
  disabled = false,
}) {
  const inputRef = useRef(null);
  const [dragging, setDragging] = useState(false);

  async function processFile(file) {
    if (!file || disabled) return;
    try {
      const payload = await readKycFileAsPayload(file);
      onSelectFile?.(payload);
    } catch (err) {
      onError?.(err?.message || 'Failed to read selected file.');
    }
  }

  return (
    <div
      onDragOver={(e) => {
        if (disabled) return;
        e.preventDefault();
        setDragging(true);
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDragging(false);
        if (disabled) return;
        const file = e.dataTransfer?.files?.[0] || null;
        if (file) processFile(file);
      }}
      className={`rounded-xl border border-dashed p-3 transition-colors ${
        dragging
          ? 'border-blue-500 bg-blue-50/70'
          : value
          ? 'border-emerald-300 bg-emerald-50/50'
          : 'border-slate-300 bg-white hover:border-slate-400'
      }`}
    >
      <input
        ref={inputRef}
        type="file"
        accept={accept}
        aria-label={label}
        disabled={disabled}
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0] || null;
          if (file) processFile(file);
          e.target.value = '';
        }}
      />

      {value ? (
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="min-w-0">
            <div className="font-medium text-slate-900 truncate">{value.name}</div>
            <div className="text-[11px] text-emerald-700">
              Ready to upload · {formatFileSize(value.size)}
            </div>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              disabled={disabled}
              onClick={() => inputRef.current?.click()}
              className="px-2 py-1 rounded-lg border border-slate-300 bg-white text-[11px] font-medium text-slate-700 hover:bg-slate-50"
            >
              Change
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => onSelectFile?.(null)}
              className="px-2 py-1 rounded-lg border border-rose-200 bg-white text-[11px] font-medium text-rose-700 hover:bg-rose-50"
            >
              Remove
            </button>
          </div>
        </div>
      ) : (
        <div className="flex items-center justify-between gap-2 text-xs">
          <div className="min-w-0">
            <div className="text-slate-700 font-medium">
              {existingMeta?.uploaded ? 'Document uploaded on file' : 'Drop file here or browse'}
            </div>
            <div className="text-[11px] text-slate-500">
              {existingMeta?.uploaded
                ? `${String(existingMeta.format || 'file').toUpperCase()}${
                    existingMeta.byteSize ? ` · ${formatFileSize(existingMeta.byteSize)}` : ''
                  } · Choose a new file to replace`
                : 'JPEG, PNG, WEBP, or PDF (max 5 MB)'}
            </div>
          </div>
          <button
            type="button"
            disabled={disabled}
            onClick={() => inputRef.current?.click()}
            className="shrink-0 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-[11px] font-medium hover:bg-slate-800 disabled:opacity-50"
          >
            {existingMeta?.uploaded ? 'Replace File' : 'Choose File'}
          </button>
        </div>
      )}
    </div>
  );
}

const KYC_DOCUMENT_SLOTS = [
  {
    key: 'aadhaarFront',
    label: 'Aadhaar Card (Front)',
    numberField: 'aadharMasked',
    numberLabel: 'Aadhaar Number (optional)',
    numberPlaceholder: '12-digit Aadhaar (stored masked)',
  },
  {
    key: 'aadhaarBack',
    label: 'Aadhaar Card (Back)',
    numberField: null,
  },
  {
    key: 'panCard',
    label: 'PAN Card',
    numberField: 'panMasked',
    numberLabel: 'PAN Number (optional)',
    numberPlaceholder: '10-character PAN (stored masked)',
    uppercase: true,
  },
  {
    key: 'drivingLicense',
    label: 'Driving License',
    numberField: 'drivingLicenseMasked',
    numberLabel: 'DL Number (optional)',
    numberPlaceholder: 'Driving License number (stored masked)',
    uppercase: true,
  },
  {
    key: 'bankPassbook',
    label: 'Bank Passbook / Cancelled Cheque',
    numberField: null,
  },
];

export function StaffKycDocumentsTab({
  staff,
  canViewKyc,
  canManageStaff,
  kycQuery,
  uploadingDocKey,
  onUploadDocument,
  onError,
}) {
  const [activeSlotKey, setActiveSlotKey] = useState(null);
  const [stagedFile, setStagedFile] = useState(null);
  const [docNumberInput, setDocNumberInput] = useState('');

  if (!canViewKyc) {
    return (
      <div className="p-3 rounded-xl border border-rose-200 bg-rose-50 text-xs text-rose-800">
        Your role does not have permission (<code>workforce.staff.kyc.read</code>) to inspect staff KYC documents.
      </div>
    );
  }

  const staffRef = staff.dbId || staff.staffCode || staff.id;
  const kycFiles = staff.kycFiles && typeof staff.kycFiles === 'object' ? staff.kycFiles : {};
  const extraRecords = Array.isArray(kycQuery?.data?.documents) ? kycQuery.data.documents : [];

  function openUploadFor(slotKey) {
    if (activeSlotKey === slotKey) {
      setActiveSlotKey(null);
      setStagedFile(null);
      setDocNumberInput('');
      return;
    }
    setActiveSlotKey(slotKey);
    setStagedFile(null);
    setDocNumberInput('');
  }

  async function handleSubmitUpload(slot) {
    if (!stagedFile) {
      onError?.('Please select a JPEG, PNG, WEBP, or PDF file to upload.');
      return;
    }
    const ok = await onUploadDocument({
      staffId: staffRef,
      docType: slot.key,
      docNumber: docNumberInput.trim() || null,
      file: stagedFile,
    });
    if (ok) {
      setActiveSlotKey(null);
      setStagedFile(null);
      setDocNumberInput('');
    }
  }

  return (
    <div className="space-y-3">
      <div className="p-3 rounded-xl border border-slate-200 bg-slate-50/80 text-[11px] text-slate-600">
        Files are encrypted at rest in private storage and streamed only to authorized admins. Raw ID numbers are masked automatically.
      </div>

      <div className="space-y-2.5">
        {KYC_DOCUMENT_SLOTS.map((slot) => {
          const fileMeta = kycFiles[slot.key] || null;
          const hasFile = Boolean(fileMeta && fileMeta.uploaded);
          const maskedNum = slot.numberField ? staff[slot.numberField] : '';
          const isEditing = activeSlotKey === slot.key;
          const isUploading = uploadingDocKey === slot.key;

          return (
            <div key={slot.key} className="p-3 rounded-xl border border-slate-200 bg-white space-y-2.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-semibold text-slate-900">{slot.label}</span>
                    <StatusBadge
                      label={hasFile ? 'Uploaded' : 'Missing'}
                      tone={hasFile ? 'success' : 'neutral'}
                    />
                  </div>
                  {slot.numberField ? (
                    <div className="text-slate-500">Number: {maskedNum || 'Not provided'}</div>
                  ) : null}
                  {hasFile ? (
                    <div className="text-[11px] text-slate-500">
                      {String(fileMeta.format || 'file').toUpperCase()}
                      {fileMeta.byteSize ? ` · ${formatFileSize(fileMeta.byteSize)}` : ''}
                    </div>
                  ) : null}
                </div>

                <div className="flex items-center gap-1.5 flex-wrap">
                  {hasFile ? (
                    <>
                      <a
                        href={`/api/admin/staff-kyc/${encodeURIComponent(staffRef)}/${slot.key}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 font-medium hover:bg-slate-100"
                      >
                        View
                      </a>
                      <a
                        href={`/api/admin/staff-kyc/${encodeURIComponent(staffRef)}/${slot.key}?download=1`}
                        className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 font-medium hover:bg-slate-100"
                      >
                        Download
                      </a>
                      <button
                        type="button"
                        onClick={() => {
                          const w = window.open(
                            `/api/admin/staff-kyc/${encodeURIComponent(staffRef)}/${slot.key}`,
                            '_blank',
                            'noopener,noreferrer'
                          );
                          if (w) w.addEventListener('load', () => w.print(), { once: true });
                        }}
                        className="px-2.5 py-1.5 rounded-lg bg-white border border-slate-300 text-slate-700 font-medium hover:bg-slate-100 cursor-pointer"
                      >
                        Print
                      </button>
                    </>
                  ) : null}
                  {canManageStaff ? (
                    <Button
                      size="sm"
                      variant={isEditing ? 'ghost' : hasFile ? 'tonal' : 'primary'}
                      onClick={() => openUploadFor(slot.key)}
                    >
                      {isEditing ? 'Cancel' : hasFile ? 'Replace' : 'Upload Document'}
                    </Button>
                  ) : null}
                </div>
              </div>

              {isEditing && canManageStaff ? (
                <div className="pt-2.5 border-t border-slate-100 space-y-2.5">
                  {slot.numberField ? (
                    <Input
                      label={slot.numberLabel}
                      placeholder={slot.numberPlaceholder}
                      value={docNumberInput}
                      onChange={(e) =>
                        setDocNumberInput(
                          slot.uppercase ? e.target.value.toUpperCase() : e.target.value
                        )
                      }
                    />
                  ) : null}
                  <KycFileDropBox
                    label={`Upload ${slot.label}`}
                    value={stagedFile}
                    existingMeta={fileMeta}
                    onSelectFile={setStagedFile}
                    onError={onError}
                    disabled={isUploading}
                  />
                  <div className="flex justify-end">
                    <Button
                      size="sm"
                      variant="primary"
                      loading={isUploading}
                      disabled={!stagedFile || isUploading}
                      onClick={() => handleSubmitUpload(slot)}
                    >
                      Upload Securely
                    </Button>
                  </div>
                </div>
              ) : null}
            </div>
          );
        })}
      </div>

      {extraRecords.length > 0 ? (
        <div className="pt-3 border-t border-slate-200 space-y-2">
          <div className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            Additional KYC Verification Records
          </div>
          <div className="space-y-2">
            {extraRecords.map((doc) => (
              <div
                key={doc.id}
                className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 flex items-center justify-between gap-2 text-xs"
              >
                <div>
                  <div className="font-semibold text-slate-900 uppercase">
                    {String(doc.doc_type || '').replace(/_/g, ' ')}
                  </div>
                  <div className="text-slate-500">
                    Number: {doc.doc_number_masked || 'Masked'}
                  </div>
                </div>
                <StatusBadge
                  label={doc.verification_status || 'pending'}
                  tone={doc.verification_status === 'verified' ? 'success' : 'warning'}
                />
              </div>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

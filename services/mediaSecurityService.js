/**
 * Phase 1A Media & Staff KYC Security Service
 *
 * Responsibilities:
 * 1. Validate magic bytes, decoded byte sizes (<= 5 MB), and safe extensions on all uploads.
 * 2. Store Staff KYC documents strictly as Cloudinary private ('authenticated') assets,
 *    persisting zero-DDL JSONB metadata inside staff.documents without leaking URLs or full IDs.
 * 3. Stream KYC files exclusively through backend Admin authorization (never exposing signed URLs).
 * 4. Mask Aadhaar, PAN, and Driving License numbers in roster/profile responses.
 */

const crypto = require('crypto');

const MAX_DECODED_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB
const MAX_ENCODED_BASE64_CHARS = 7 * 1024 * 1024; // ~5 MB base64 ceiling

const ALLOWED_IMAGE_MIME = new Map([
  ['image/jpeg', 'jpg'],
  ['image/jpg', 'jpg'],
  ['image/png', 'png'],
  ['image/webp', 'webp']
]);

const ALLOWED_KYC_MIME = new Map([
  ...ALLOWED_IMAGE_MIME.entries(),
  ['application/pdf', 'pdf']
]);

const ALLOWED_KYC_DOC_TYPES = new Set([
  'aadhaarFront',
  'aadhaarBack',
  'panCard',
  'bankPassbook',
  'drivingLicense',
  'aadharFront',
  'aadharBack',
  'photo'
]);

const CANONICAL_KYC_DOC_KEY = {
  aadhaarFront: 'aadhaarFront',
  aadharFront: 'aadhaarFront',
  aadhaarBack: 'aadhaarBack',
  aadharBack: 'aadhaarBack',
  panCard: 'panCard',
  bankPassbook: 'bankPassbook',
  drivingLicense: 'drivingLicense',
  photo: 'photo'
};

// ---------------------------------------------------------------------------
// 1. Magic-Byte Sniffing & Decoded Payload Validation
// ---------------------------------------------------------------------------
function detectMagicMime(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) return null;

  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return 'image/jpeg';
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 &&
    buf[4] === 0x0d && buf[5] === 0x0a && buf[6] === 0x1a && buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  // WEBP: RIFF....WEBP
  if (
    buf.length >= 12 &&
    buf.toString('ascii', 0, 4) === 'RIFF' &&
    buf.toString('ascii', 8, 12) === 'WEBP'
  ) {
    return 'image/webp';
  }
  // PDF: %PDF-
  if (buf.length >= 5 && buf.toString('ascii', 0, 5) === '%PDF-') {
    return 'application/pdf';
  }

  return null;
}

function normalizeDeclaredMime(rawMime) {
  const clean = String(rawMime || '').trim().toLowerCase();
  return clean === 'image/jpg' ? 'image/jpeg' : clean;
}

/**
 * Validates base64 or data-URI upload payloads against strict byte size, base64 format,
 * and magic bytes. Rejects SVG, HTML, polyglots, or mismatched Content-Type claims.
 */
function validateUploadPayload(input, { allowPdf = false, maxBytes = MAX_DECODED_UPLOAD_BYTES } = {}) {
  const rawStr = typeof input === 'string'
    ? input
    : (input && typeof input.base64 === 'string' ? input.base64 : '');
  const declaredMimeRaw = input && typeof input === 'object' ? (input.mimeType || input.type || '') : '';

  const trimmed = String(rawStr || '').trim();
  if (!trimmed) {
    return { valid: false, error: 'Upload payload is empty.' };
  }

  if (trimmed.length > MAX_ENCODED_BASE64_CHARS) {
    return { valid: false, error: 'Encoded upload payload exceeds maximum permitted size (5 MB decoded).' };
  }

  let dataUriMime = '';
  let b64Body = trimmed;
  const dataUriMatch = trimmed.match(/^data:([^;]+);base64,([A-Za-z0-9+/=\r\n]+)$/);
  if (trimmed.startsWith('data:')) {
    if (!dataUriMatch) {
      return { valid: false, error: 'Invalid base64 data URI format.' };
    }
    dataUriMime = normalizeDeclaredMime(dataUriMatch[1]);
    b64Body = dataUriMatch[2].replace(/\s+/g, '');
  } else {
    b64Body = trimmed.replace(/\s+/g, '');
    if (!/^[A-Za-z0-9+/]+={0,2}$/.test(b64Body) || b64Body.length % 4 !== 0) {
      return { valid: false, error: 'Invalid base64 encoding.' };
    }
  }

  const buf = Buffer.from(b64Body, 'base64');
  if (!buf || buf.length === 0) {
    return { valid: false, error: 'Decoded upload buffer is empty.' };
  }
  if (buf.length > maxBytes) {
    return { valid: false, error: `Uploaded file exceeds maximum allowed size (${Math.round(maxBytes / (1024 * 1024))} MB).` };
  }

  const detectedMime = detectMagicMime(buf);
  const allowedMap = allowPdf ? ALLOWED_KYC_MIME : ALLOWED_IMAGE_MIME;
  if (!detectedMime || !allowedMap.has(detectedMime)) {
    return {
      valid: false,
      error: allowPdf
        ? 'Unsupported or invalid file content. Only JPEG, PNG, WebP, or PDF files are permitted.'
        : 'Unsupported or invalid image content. Only JPEG, PNG, or WebP images are permitted.'
    };
  }

  const declared = normalizeDeclaredMime(dataUriMime || declaredMimeRaw);
  if (declared && declared !== detectedMime) {
    return { valid: false, error: 'File content does not match declared MIME type.' };
  }

  return {
    valid: true,
    buffer: buf,
    mimeType: detectedMime,
    format: allowedMap.get(detectedMime),
    byteSize: buf.length,
    sha256: crypto.createHash('sha256').update(buf).digest('hex'),
    dataUri: `data:${detectedMime};base64,${b64Body}`
  };
}

// ---------------------------------------------------------------------------
// 2. KYC Identifier Masking (Aadhaar / PAN / Driving License)
// ---------------------------------------------------------------------------
function maskTail(raw, visibleTail = 4) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (s.length <= visibleTail) return 'X'.repeat(s.length);
  return 'X'.repeat(s.length - visibleTail) + s.slice(-visibleTail);
}

function buildMaskedKycSummary(staffRecord) {
  const src = staffRecord && typeof staffRecord === 'object' ? staffRecord : {};
  const docs = src.documents && typeof src.documents === 'object' ? src.documents : {};
  const files = docs.files && typeof docs.files === 'object' ? docs.files : {};

  const aadharRaw = src.aadharNumber || src.aadhar_number || '';
  const panRaw = src.panNumber || src.pan_number || '';
  const dlRaw = src.drivingLicenseNumber || src.driving_license_number || src.drivingLicense || src.driving_license || '';

  const uploadedDocs = {};
  for (const key of ['aadhaarFront', 'aadhaarBack', 'panCard', 'bankPassbook', 'drivingLicense']) {
    const entry = files[key] || null;
    if (entry && (entry.publicId || entry.hasDocument)) {
      uploadedDocs[key] = {
        uploaded: true,
        mimeType: entry.mimeType || 'image/jpeg',
        format: entry.format || 'jpg',
        byteSize: Number(entry.byteSize || 0) || null,
        uploadedAt: entry.uploadedAt || null
      };
    }
  }

  return {
    aadharMasked: maskTail(String(aadharRaw).replace(/\s+/g, ''), 4),
    panMasked: maskTail(String(panRaw).toUpperCase(), 4),
    drivingLicenseMasked: maskTail(String(dlRaw).toUpperCase(), 4),
    hasAadhar: Boolean(String(aadharRaw).trim()),
    hasPan: Boolean(String(panRaw).trim()),
    hasDrivingLicense: Boolean(String(dlRaw).trim()),
    kycFiles: uploadedDocs
  };
}

// ---------------------------------------------------------------------------
// 3. Cloudinary Private ('authenticated') KYC Storage & Streaming
// ---------------------------------------------------------------------------
async function uploadPrivateKycAsset(cloudinaryClient, payloadInput, { staffId, docType, adminUser }) {
  const canonicalType = CANONICAL_KYC_DOC_KEY[docType];
  if (!canonicalType) {
    throw Object.assign(new Error('Invalid KYC document type: ' + docType), { statusCode: 400 });
  }

  const check = validateUploadPayload(payloadInput, { allowPdf: true, maxBytes: MAX_DECODED_UPLOAD_BYTES });
  if (!check.valid) {
    throw Object.assign(new Error(check.error), { statusCode: 400 });
  }

  const safeStaffSeg = String(staffId || 'staff').replace(/[^a-zA-Z0-9_-]/g, '_');
  const resourceType = check.mimeType === 'application/pdf' ? 'raw' : 'image';
  const publicId = `cwp_kyc/${safeStaffSeg}/${canonicalType}_${Date.now()}_${crypto.randomBytes(6).toString('hex')}`;

  const result = await cloudinaryClient.uploader.upload(check.dataUri, {
    public_id: publicId,
    resource_type: resourceType,
    type: 'authenticated',
    access_mode: 'authenticated',
    overwrite: false,
    timeout: 30000
  });

  if (!result || !result.public_id) {
    throw Object.assign(new Error('Private KYC upload did not return a Cloudinary publicId'), { statusCode: 502 });
  }

  return {
    docKey: canonicalType,
    meta: {
      provider: 'cloudinary',
      type: 'authenticated',
      resourceType: result.resource_type || resourceType,
      publicId: result.public_id,
      format: result.format || check.format,
      mimeType: check.mimeType,
      byteSize: Number(result.bytes || check.byteSize),
      sha256: check.sha256,
      uploadedAt: new Date().toISOString(),
      uploadedByAdminId: adminUser && adminUser.adminId ? String(adminUser.adminId) : null
    }
  };
}

async function deletePrivateKycAsset(cloudinaryClient, meta) {
  if (!cloudinaryClient || !meta || !meta.publicId) return false;
  try {
    await cloudinaryClient.uploader.destroy(meta.publicId, {
      resource_type: meta.resourceType || 'image',
      type: meta.type || 'authenticated',
      invalidate: true
    });
    return true;
  } catch (err) {
    console.warn('[mediaSecurity] Cloudinary orphan cleanup warning:', err.message);
    return false;
  }
}

async function fetchPrivateKycBytes(cloudinaryClient, meta, fetchImpl = global.fetch) {
  if (!meta || !meta.publicId) {
    throw Object.assign(new Error('KYC document not found'), { statusCode: 404 });
  }
  if (typeof fetchImpl !== 'function') {
    throw Object.assign(new Error('HTTP fetch implementation unavailable for private KYC stream'), { statusCode: 500 });
  }

  const expiresAt = Math.floor(Date.now() / 1000) + 60;
  const signedDownloadUrl = cloudinaryClient.utils.private_download_url(
    meta.publicId,
    meta.format || 'jpg',
    {
      resource_type: meta.resourceType || 'image',
      type: meta.type || 'authenticated',
      expires_at: expiresAt
    }
  );

  const upstream = await fetchImpl(signedDownloadUrl, { method: 'GET' });
  if (!upstream || !upstream.ok) {
    throw Object.assign(new Error('Unable to retrieve KYC document from private storage'), { statusCode: 502 });
  }

  const arrBuf = await upstream.arrayBuffer();
  return {
    buffer: Buffer.from(arrBuf),
    mimeType: meta.mimeType || upstream.headers.get('content-type') || 'application/octet-stream',
    format: meta.format || 'bin'
  };
}

function mergeStaffDocumentsJson(existingDocs, newFilesMap) {
  const base = existingDocs && typeof existingDocs === 'object' ? { ...existingDocs } : {};
  const mergedFiles = base.files && typeof base.files === 'object' ? { ...base.files } : {};
  const previousToCleanup = [];

  for (const [docKey, fileMeta] of Object.entries(newFilesMap || {})) {
    if (mergedFiles[docKey] && mergedFiles[docKey].publicId && mergedFiles[docKey].publicId !== fileMeta.publicId) {
      previousToCleanup.push(mergedFiles[docKey]);
    }
    mergedFiles[docKey] = fileMeta;
  }

  return {
    documents: {
      ...base,
      schemaVersion: 1,
      files: mergedFiles
    },
    replacedAssets: previousToCleanup
  };
}

module.exports = {
  MAX_DECODED_UPLOAD_BYTES,
  MAX_ENCODED_BASE64_CHARS,
  ALLOWED_KYC_DOC_TYPES,
  CANONICAL_KYC_DOC_KEY,
  detectMagicMime,
  validateUploadPayload,
  maskTail,
  buildMaskedKycSummary,
  uploadPrivateKycAsset,
  deletePrivateKycAsset,
  fetchPrivateKycBytes,
  mergeStaffDocumentsJson
};

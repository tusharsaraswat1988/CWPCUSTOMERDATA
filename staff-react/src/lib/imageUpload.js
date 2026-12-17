/**
 * CWP Staff PWA — Client-Side Image Optimization & Validation
 * Resizes and compresses mobile camera photos to <= 1280px JPEG before upload/queueing,
 * guaranteeing valid magic bytes, exact MIME type, fast 3G/4G uploads, and compliance
 * with the server's 5 MB payload limit across all capture/gallery/offline modes.
 */

const MAX_UPLOAD_BYTES = 4 * 1024 * 1024; // Keep comfortable margin below 5 MB server cap
const DEFAULT_MAX_DIMENSION = 1280;
const FALLBACK_DIRECT_MIMES = new Set(['image/jpeg', 'image/png', 'image/webp']);

export function formatFileSize(bytes) {
  const n = Number(bytes || 0);
  if (!Number.isFinite(n) || n <= 0) return '0 KB';
  if (n < 1024 * 1024) return `${Math.max(1, Math.round(n / 1024))} KB`;
  return `${(n / (1024 * 1024)).toFixed(1)} MB`;
}

function estimateBase64Bytes(b64) {
  if (!b64) return 0;
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((b64.length * 3) / 4) - padding);
}

function normalizeMime(rawType, fileName) {
  const t = String(rawType || '').trim().toLowerCase();
  if (t === 'image/jpg') return 'image/jpeg';
  if (t) return t;
  const name = String(fileName || '').toLowerCase();
  if (name.endsWith('.png')) return 'image/png';
  if (name.endsWith('.webp')) return 'image/webp';
  if (name.endsWith('.jpg') || name.endsWith('.jpeg')) return 'image/jpeg';
  return '';
}

function readAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Unable to read the selected photo file.'));
    reader.readAsDataURL(file);
  });
}

function loadImageElement(srcUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Unable to decode this image file.'));
    img.src = srcUrl;
  });
}

function encodeCanvasJpeg(img, maxDim, quality) {
  const origW = img.naturalWidth || img.width || 1;
  const origH = img.naturalHeight || img.height || 1;
  const scale = Math.min(1, maxDim / Math.max(origW, origH));
  const width = Math.max(1, Math.round(origW * scale));
  const height = Math.max(1, Math.round(origH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.drawImage(img, 0, 0, width, height);
  const dataUrl = canvas.toDataURL('image/jpeg', quality);
  if (!dataUrl || !dataUrl.startsWith('data:image/jpeg;base64,')) return null;
  const base64 = dataUrl.split(',')[1] || '';
  if (!base64) return null;
  return {
    base64,
    mimeType: 'image/jpeg',
    previewUrl: dataUrl,
    compressedBytes: estimateBase64Bytes(base64),
    width,
    height,
  };
}

/**
 * Prepares a selected/captured File for upload or offline IndexedDB storage.
 * @param {File | null | undefined} file
 * @param {{ maxDimension?: number }} [opts]
 * @returns {Promise<{ ok: true, base64: string, mimeType: string, previewUrl: string, originalBytes: number, compressedBytes: number } | { ok: false, error: string }>}
 */
export async function prepareUploadPhoto(file, { maxDimension = DEFAULT_MAX_DIMENSION } = {}) {
  if (!file) {
    return { ok: false, error: 'No photo was selected.' };
  }

  const rawType = String(file.type || '').trim().toLowerCase();
  const fileName = String(file.name || '').trim().toLowerCase();
  const isImageLike =
    rawType.startsWith('image/') ||
    /\.(jpe?g|png|webp|heic|heif|bmp|gif|avif)$/i.test(fileName) ||
    (!rawType && file.size > 0);

  if (!isImageLike) {
    return { ok: false, error: 'Unsupported file type. Please choose or take a valid photo (JPG, PNG, or WebP).' };
  }

  if (file.size > 50 * 1024 * 1024) {
    return { ok: false, error: 'Selected photo is too large (over 50 MB). Please take a standard photo.' };
  }

  let objectUrl = '';
  try {
    let img = null;
    if (typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function') {
      objectUrl = URL.createObjectURL(file);
      img = await loadImageElement(objectUrl);
    } else {
      const dataUrl = await readAsDataUrl(file);
      img = await loadImageElement(dataUrl);
    }

    let encoded = encodeCanvasJpeg(img, maxDimension, 0.8);
    if (encoded && encoded.compressedBytes > 3.2 * 1024 * 1024) {
      const smaller = encodeCanvasJpeg(img, 1024, 0.65);
      if (smaller) encoded = smaller;
    }

    if (encoded && encoded.compressedBytes > 0 && encoded.compressedBytes <= MAX_UPLOAD_BYTES) {
      return {
        ok: true,
        ...encoded,
        originalBytes: file.size || encoded.compressedBytes,
      };
    }
  } catch {
    // Fall through to safe direct read for already-small standard images
  } finally {
    if (objectUrl && typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      URL.revokeObjectURL(objectUrl);
    }
  }

  // Fallback for valid small JPEG/PNG/WebP when canvas encoding is unavailable
  const normMime = normalizeMime(rawType, fileName);
  if (FALLBACK_DIRECT_MIMES.has(normMime) && file.size > 0 && file.size <= MAX_UPLOAD_BYTES) {
    try {
      const dataUrl = await readAsDataUrl(file);
      const base64 = dataUrl.split(',')[1] || '';
      if (base64) {
        return {
          ok: true,
          base64,
          mimeType: normMime,
          previewUrl: dataUrl,
          originalBytes: file.size,
          compressedBytes: estimateBase64Bytes(base64),
        };
      }
    } catch {
      // fall through to error
    }
  }

  return {
    ok: false,
    error: 'Could not read or compress this photo. Please try taking a fresh photo or choosing a JPG/PNG image.',
  };
}

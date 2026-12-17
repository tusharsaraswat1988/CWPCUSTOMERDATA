/**
 * CWP Staff PWA — WhatsApp Proof Image Share Utility
 * Supports direct Web Share API Level 2 file sharing (mobile Android/iOS)
 * with clipboard + download + WhatsApp Web/App fallback modal.
 */

/**
 * @param {{
 *   isNotPresent?: boolean,
 *   completedAt?: string | null,
 *   vehicle?: string,
 *   customerName?: string
 * }} opts
 * @returns {string}
 */
export function buildDccShareCaption({ isNotPresent = false, completedAt = null, vehicle = '', customerName = '' } = {}) {
  const statusLabel = isNotPresent ? 'Car Not Available' : 'Car Cleaned';
  const parsed = completedAt ? new Date(completedAt) : new Date();
  const effective = Number.isNaN(parsed.getTime()) ? new Date() : parsed;
  let timeStr = '';
  try {
    timeStr = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(effective);
  } catch {
    timeStr = effective.toTimeString().slice(0, 5);
  }

  const lines = [`Status : ${statusLabel} (${timeStr})`];
  const veh = String(vehicle || '').trim();
  const cust = String(customerName || '').trim();
  if (veh || cust) {
    lines.push([veh, cust].filter(Boolean).join(' · '));
  }
  return lines.join('\n');
}

export function isMobileShareEnvironment() {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  return (
    /Android|webOS|iPhone|iPad|iPod|BlackBerry|IEMobile|Opera Mini/i.test(ua) ||
    (typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(pointer: coarse)').matches &&
      window.innerWidth <= 900)
  );
}

/**
 * @param {string} base64Data
 * @param {string} [mimeType]
 * @param {string} [vehicle]
 * @returns {{ blob: Blob, file: File } | null}
 */
export function buildPhotoFileFromBase64(base64Data, mimeType = 'image/jpeg', vehicle = 'Car') {
  if (!base64Data) return null;
  try {
    const cleanBase64 = String(base64Data).includes(',') ? String(base64Data).split(',')[1] : String(base64Data);
    const binary = atob(cleanBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) {
      bytes[i] = binary.charCodeAt(i);
    }
    const mime = mimeType && String(mimeType).startsWith('image/') ? mimeType : 'image/jpeg';
    const blob = new Blob([bytes], { type: mime });
    const safeVehicle = String(vehicle || 'Car').replace(/[^a-z0-9_-]/gi, '_');
    const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
    const filename = `CWP_Clean_${safeVehicle}_${Date.now()}.${ext}`;
    const file = typeof File === 'function' ? new File([blob], filename, { type: mime }) : /** @type {any} */ (blob);
    return { blob, file };
  } catch {
    return null;
  }
}

/**
 * @param {string} photoUrl
 * @param {string} [vehicle]
 * @returns {Promise<{ blob: Blob, file: File }>}
 */
export async function fetchPhotoFile(photoUrl, vehicle = 'Car') {
  if (!photoUrl) {
    throw new Error('Cleaning proof photo is not available.');
  }
  if (String(photoUrl).startsWith('data:')) {
    const parsed = buildPhotoFileFromBase64(photoUrl, 'image/jpeg', vehicle);
    if (parsed) return parsed;
  }
  const response = await fetch(photoUrl, { credentials: 'same-origin' });
  if (!response.ok) {
    throw new Error('Could not load the saved photo for WhatsApp sharing.');
  }
  const blob = await response.blob();
  const mime = blob.type && blob.type.startsWith('image/') ? blob.type : 'image/jpeg';
  const safeVehicle = String(vehicle || 'Car').replace(/[^a-z0-9_-]/gi, '_');
  const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
  const filename = `CWP_Clean_${safeVehicle}_${Date.now()}.${ext}`;
  const file = typeof File === 'function' ? new File([blob], filename, { type: mime }) : /** @type {any} */ (blob);
  return { blob, file };
}

/**
 * @param {File | null | undefined} file
 * @returns {boolean}
 */
export function canNativeShareFile(file) {
  if (!file || typeof navigator === 'undefined') return false;
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return false;
  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

/**
 * @param {{ file: File | null, caption: string, requireMobile?: boolean }} opts
 * @returns {Promise<{ status: 'shared' | 'cancelled' | 'fallback', reason?: string }>}
 */
export async function tryNativeFileShare({ file, caption, requireMobile = false }) {
  if (requireMobile && !isMobileShareEnvironment()) {
    return { status: 'fallback', reason: 'desktop_prefer_dialog' };
  }
  if (!file || !canNativeShareFile(file)) {
    return { status: 'fallback', reason: 'unsupported' };
  }
  try {
    await navigator.share({
      files: [file],
      text: caption || '',
    });
    return { status: 'shared' };
  } catch (/** @type {any} */ err) {
    if (err && err.name === 'AbortError') {
      return { status: 'cancelled' };
    }
    return { status: 'fallback', reason: err?.name || err?.message || 'share_failed' };
  }
}

/**
 * @param {Blob | null | undefined} blob
 * @returns {Promise<boolean>}
 */
export async function copyImageBlobToClipboard(blob) {
  if (
    !blob ||
    typeof navigator === 'undefined' ||
    !navigator.clipboard ||
    typeof navigator.clipboard.write !== 'function' ||
    typeof ClipboardItem === 'undefined'
  ) {
    return false;
  }
  try {
    let pngBlob = blob;
    if (blob.type !== 'image/png' && typeof createImageBitmap === 'function') {
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      canvas.width = bitmap.width || 1;
      canvas.height = bitmap.height || 1;
      const ctx = canvas.getContext('2d');
      if (ctx) ctx.drawImage(bitmap, 0, 0);
      if (typeof bitmap.close === 'function') bitmap.close();
      /** @type {Blob | null} */
      const converted = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
      if (converted) pngBlob = converted;
    }
    if (!pngBlob) return false;
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
    return true;
  } catch {
    return false;
  }
}

/**
 * @param {string} text
 * @returns {Promise<boolean>}
 */
export async function copyTextToClipboard(text) {
  if (!text || typeof navigator === 'undefined' || !navigator.clipboard || typeof navigator.clipboard.writeText !== 'function') {
    return false;
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}

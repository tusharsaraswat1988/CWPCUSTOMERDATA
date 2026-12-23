/**
 * Canonical Media Upload Service (B7-B1)
 *
 * Extracted from server.js: validates upload payloads via mediaSecurityService
 * (magic bytes & size cap), uploads to Cloudinary CDN when configured, and
 * falls back to local /uploads storage when Cloudinary is not configured.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const cloudinary = require('cloudinary').v2;
const mediaSecurityService = require('./mediaSecurityService');

const UPLOADS_DIR = path.resolve(__dirname, '..', 'uploads');

function isCloudinaryConfigured() {
  if (process.env.CLOUDINARY_URL) return true;
  const cName = process.env.CLOUDINARY_CLOUD_NAME || process.env.CLOUD_NAME;
  const apiKey = process.env.CLOUDINARY_API_KEY || process.env.API_KEY;
  const apiSecret = process.env.CLOUDINARY_API_SECRET || process.env.API_SECRET;
  return !!(cName && apiKey && apiSecret);
}

if (process.env.CLOUDINARY_URL) {
  cloudinary.config();
} else if (isCloudinaryConfigured()) {
  cloudinary.config({
    cloud_name: String(process.env.CLOUDINARY_CLOUD_NAME || process.env.CLOUD_NAME || '').trim(),
    api_key: String(process.env.CLOUDINARY_API_KEY || process.env.API_KEY || '').trim(),
    api_secret: String(process.env.CLOUDINARY_API_SECRET || process.env.API_SECRET || '').trim(),
    secure: true
  });
}

function saveLocalUpload(photoObj, validatedCheck = null) {
  if (!fs.existsSync(UPLOADS_DIR)) {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
  }
  const mimeType = (validatedCheck && validatedCheck.mimeType) || photoObj.mimeType || 'image/jpeg';
  const ext = validatedCheck && validatedCheck.format
    ? `.${validatedCheck.format}`
    : (mimeType === 'image/png' ? '.png' : (mimeType === 'image/webp' ? '.webp' : '.jpg'));
  const filename = 'cwp_' + Date.now() + '_' + Math.random().toString(36).substring(2, 8) + ext;
  const filepath = path.join(UPLOADS_DIR, filename);
  const buffer = validatedCheck && validatedCheck.buffer
    ? validatedCheck.buffer
    : Buffer.from(photoObj.base64.replace(/^data:[^;]+;base64,/, ''), 'base64');
  fs.writeFileSync(filepath, buffer);
  return `/uploads/${filename}`;
}

async function uploadToCloudinary(photoObj) {
  if (!photoObj || !photoObj.base64) return '';

  const check = mediaSecurityService.validateUploadPayload(photoObj, { allowPdf: false });
  if (!check.valid) {
    throw Object.assign(new Error(check.error), { statusCode: 400 });
  }
  const dataUri = check.dataUri;

  if (isCloudinaryConfigured()) {
    try {
      const uploadResult = await cloudinary.uploader.upload(dataUri, {
        folder: 'cwp_customer_photos',
        resource_type: 'image',
        timeout: 30000,
        transformation: [{ quality: 'auto', fetch_format: 'auto' }]
      });
      if (uploadResult && uploadResult.secure_url) {
        return uploadResult.secure_url;
      }
      throw new Error('Cloudinary upload returned empty URL');
    } catch (err) {
      console.error('Cloudinary primary upload error:', err.message);
      try {
        const retryResult = await cloudinary.uploader.upload(dataUri, {
          folder: 'cwp_customer_photos',
          resource_type: 'image',
          timeout: 30000
        });
        if (retryResult && retryResult.secure_url) {
          return retryResult.secure_url;
        }
        throw new Error('Cloudinary retry upload returned empty URL');
      } catch (retryErr) {
        console.error('Cloudinary retry upload error:', retryErr.message);
        return saveLocalUpload(photoObj, check);
      }
    }
  }

  return saveLocalUpload(photoObj, check);
}

async function uploadJobProofPhotoList(payload, existingUrls = [], maxPhotos = 2) {
  const urls = Array.isArray(existingUrls)
    ? existingUrls.filter((u) => typeof u === 'string' && (u.startsWith('http') || u.startsWith('/uploads/'))).slice(0, maxPhotos)
    : [];
  const rawPhotos = Array.isArray(payload.photos)
    ? payload.photos
    : (payload.photoBase64
        ? [{ base64: payload.photoBase64, mimeType: payload.mimeType || 'image/jpeg' }]
        : (payload.photoFile ? [payload.photoFile] : []));

  for (let i = 0; i < Math.min(rawPhotos.length, maxPhotos); i++) {
    const pObj = rawPhotos[i];
    if (pObj && typeof pObj === 'object' && pObj.base64) {
      const uUrl = await uploadToCloudinary(pObj);
      if (!uUrl) {
        throw Object.assign(new Error('Photo upload failed: empty storage response.'), { statusCode: 502 });
      }
      urls.push(uUrl);
    } else if (typeof pObj === 'string' && pObj.trim()) {
      if (pObj.startsWith('http') || pObj.startsWith('/uploads/')) {
        urls.push(pObj);
      } else {
        const uUrl = await uploadToCloudinary({ base64: pObj });
        if (!uUrl) {
          throw Object.assign(new Error('Photo upload failed: empty storage response.'), { statusCode: 502 });
        }
        urls.push(uUrl);
      }
    }
  }
  return urls.slice(0, maxPhotos);
}

module.exports = {
  UPLOADS_DIR,
  cloudinary,
  isCloudinaryConfigured,
  saveLocalUpload,
  uploadToCloudinary,
  uploadJobProofPhotoList
};

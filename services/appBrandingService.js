'use strict';
const settings = require('../db/repositories/settingsRepo');
const media = require('./mediaUploadService');
const security = require('./mediaSecurityService');
const logger = require('../lib/logger');
const crypto = require('node:crypto');

const KEY = 'app_branding_v1';
const slots = ['appIcon', 'headerLogo', 'loginLogo', 'darkLogo', 'compactMark'];
const defaults = { version: 0, appIcon: '/cwp-logo.png', headerLogo: '/cwp-logo.png', loginLogo: '/cwp-logo.png' };
const CLOUDINARY_IMAGE_RE = /^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\//;
const SVG_RE = /\.svg(?:[/?#]|$)|(?:^|[\/,])f_svg(?:[\/,?#]|$)|image\/svg\+xml/i;

function decodeHexTokens(str) {
  return str.replace(/%([0-9a-f]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function hasSvgPattern(url) {
  if (typeof url !== 'string') return false;
  if (SVG_RE.test(url)) return true;

  let decoded = url;
  for (let i = 0; i < 3; i++) {
    let next;
    try {
      next = decodeURIComponent(decoded);
    } catch {
      break;
    }
    if (next === decoded) break;
    decoded = next;
    if (SVG_RE.test(decoded)) return true;
  }

  let hexDecoded = url;
  for (let i = 0; i < 3; i++) {
    const next = decodeHexTokens(hexDecoded);
    if (next === hexDecoded) break;
    hexDecoded = next;
    if (SVG_RE.test(hexDecoded)) return true;
  }

  return false;
}

function isApprovedCloudinaryImageUrl(u) {
  if (typeof u !== 'string') return false;
  const trimmed = u.trim();
  return Boolean(trimmed && CLOUDINARY_IMAGE_RE.test(trimmed) && !hasSvgPattern(trimmed));
}

function safe(u) {
  if (typeof u !== 'string') return null;
  const trimmed = u.trim();
  if (!trimmed || hasSvgPattern(trimmed)) return null;
  if (trimmed === '/cwp-logo.png') return trimmed;
  if (CLOUDINARY_IMAGE_RE.test(trimmed)) return trimmed;
  return null;
}

function publicConfig(value) {
  const v = value && typeof value === 'object' ? value : {};
  const headerLogo = safe(v.headerLogo) || defaults.headerLogo;
  return {
    version: Number(v.version) || 0,
    appIcon: safe(v.appIcon) || defaults.appIcon,
    headerLogo,
    loginLogo: safe(v.loginLogo) || headerLogo,
    darkLogo: safe(v.darkLogo) || headerLogo,
    compactMark: safe(v.compactMark) || safe(v.appIcon) || defaults.appIcon,
    customSlots: slots.filter((k) => isApprovedCloudinaryImageUrl(v[k]))
  };
}

async function get(repo = settings) {
  return publicConfig(await repo.getAppSetting(KEY, null));
}

async function getPublic(repo = settings) {
  try {
    return await get(repo);
  } catch (err) {
    logger.warn('branding_public_fallback', { error: err && err.message ? err.message : 'unavailable' });
    return publicConfig(null);
  }
}

async function update({ slot, image, reset, actor, expectedVersion, restoreVersion }, repo = settings, storage = media) {
  const old = (await repo.getAppSetting(KEY, {})) || {};
  const version = Number(old.version) || 0;
  if (!Number.isSafeInteger(expectedVersion) || expectedVersion < 0 || expectedVersion !== version) {
    throw Object.assign(new Error('Branding changed. Reload and retry.'), { statusCode: 409 });
  }
  if (restoreVersion !== undefined) {
    const prior = (old.history || []).find((x) => x.version === restoreVersion);
    if (!prior) throw Object.assign(new Error('Version not found'), { statusCode: 404 });
    return persist(
      { ...old, ...Object.fromEntries(slots.map((k) => [k, prior.assets?.[k] || null])) },
      old,
      actor,
      repo
    );
  }
  if (!slots.includes(slot)) {
    throw Object.assign(new Error('Invalid branding slot'), { statusCode: 400 });
  }

  let url = null;
  let uploadedId = null;
  if (reset !== true) {
    const check = security.validateUploadPayload(image, { allowPdf: false, maxBytes: 2 * 1024 * 1024 });
    if (!check.valid) throw Object.assign(new Error(check.error), { statusCode: 400 });
    if (!storage.isCloudinaryConfigured()) {
      throw Object.assign(new Error('Persistent image storage unavailable'), { statusCode: 503 });
    }
    const publicId = crypto.randomUUID();
    let result;
    try {
      result = await storage.cloudinary.uploader.upload(check.dataUri, {
        folder: 'cwp_app_branding',
        public_id: publicId,
        resource_type: 'image',
        overwrite: false,
        timeout: 30000
      });
    } catch (error) {
      await storage.cloudinary.uploader.destroy('cwp_app_branding/' + publicId).catch(() => {});
      throw Object.assign(new Error('Image storage is temporarily unavailable. Please retry.'), { statusCode: 503 });
    }
    uploadedId = result?.public_id || 'cwp_app_branding/' + publicId;
    if (!isApprovedCloudinaryImageUrl(result?.secure_url)) {
      if (uploadedId) await storage.cloudinary.uploader.destroy(uploadedId).catch(() => {});
      throw Object.assign(new Error('Invalid persistent storage response'), { statusCode: 502 });
    }
    if (slot === 'appIcon' && (!result.width || result.width !== result.height || result.width < 512)) {
      await storage.cloudinary.uploader.destroy(result.public_id).catch(() => {});
      throw Object.assign(new Error('App icon must be square and at least 512 x 512 pixels'), { statusCode: 400 });
    }
    if (!result.width || !result.height || result.width > 8192 || result.height > 8192 || (slot === 'compactMark' && result.width !== result.height)) {
      await storage.cloudinary.uploader.destroy(uploadedId).catch(() => {});
      throw Object.assign(new Error('Invalid image dimensions for this branding asset'), { statusCode: 400 });
    }
    url = result.secure_url;
  }

  try {
    return await persist({ ...old, [slot]: url }, old, actor, repo);
  } catch (error) {
    if (url && uploadedId) {
      let safeToDelete = error.statusCode === 409;
      if (!safeToDelete) {
        try {
          const current = await repo.getAppSetting(KEY, {});
          safeToDelete = !slots.some((k) => current?.[k] === url) && !(current?.history || []).some((h) => slots.some((k) => h.assets?.[k] === url));
        } catch {
          /* uncertain commit: retain asset */
        }
      }
      if (safeToDelete) await storage.cloudinary.uploader.destroy(uploadedId).catch(() => {});
    }
    throw error;
  }
}

async function persist(next, old, actor, repo) {
  const version = Number(old.version) || 0;
  const history = [
    {
      version,
      assets: Object.fromEntries(slots.map((k) => [k, old[k] || null])),
      actor: old.actor || null,
      updatedAt: old.updatedAt || null
    },
    ...(old.history || [])
  ].slice(0, 20);
  const value = { ...next, version: version + 1, actor, updatedAt: new Date().toISOString(), history };
  if (!(await repo.compareAndSetBranding(KEY, value, version, actor))) {
    throw Object.assign(new Error('Branding changed. Reload and retry.'), { statusCode: 409 });
  }
  return publicConfig(value);
}

async function history(repo = settings) {
  const v = await repo.getAppSetting(KEY, {});
  return (v?.history || []).map((x) => ({ ...x, assets: publicConfig(x.assets) }));
}

function iconUrl(url, size, maskable = false) {
  if (!isApprovedCloudinaryImageUrl(url)) return null;
  return url.replace(
    '/image/upload/',
    '/image/upload/' +
      (maskable
        ? 'c_fit,w_' + Math.floor(size * 0.55) + ',h_' + Math.floor(size * 0.55) + '/c_pad,b_rgb:ffffff,g_center,w_' + size + ',h_' + size
        : 'c_pad,b_transparent,w_' + size + ',h_' + size) +
      ',f_png/'
  );
}

async function manifest(base, repo = settings) {
  let config;
  try {
    config = await get(repo);
  } catch {
    return base;
  }
  if (config.appIcon === defaults.appIcon) return base;
  const icons = [192, 512].flatMap((size) =>
    [false, true].map((maskable) => ({
      src: iconUrl(config.appIcon, size, maskable),
      sizes: size + 'x' + size,
      type: 'image/png',
      purpose: maskable ? 'maskable' : 'any'
    }))
  );
  if (icons.some((i) => !i.src)) return base;
  return {
    ...base,
    icons,
    shortcuts: base.shortcuts?.map((x) => ({ ...x, icons: [{ src: iconUrl(config.appIcon, 96), sizes: '96x96', type: 'image/png' }] }))
  };
}

module.exports = { get, getPublic, update, publicConfig, defaults, iconUrl, manifest, history, safe };

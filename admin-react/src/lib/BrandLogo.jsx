import React, { useState, useSyncExternalStore } from 'react';

const FALLBACK_LOGO = '/cwp-logo.png';
const CLOUDINARY_IMAGE_RE = /^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\//;
const SVG_RE = /\.svg(?:[?#]|$)/i;

function isSafeBrandUrl(url) {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed || SVG_RE.test(trimmed)) return false;
  return trimmed === FALLBACK_LOGO || CLOUDINARY_IMAGE_RE.test(trimmed);
}

function isApprovedCloudinaryUrl(url) {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  return Boolean(trimmed && CLOUDINARY_IMAGE_RE.test(trimmed) && !SVG_RE.test(trimmed));
}

function applyBrowserIcons(cfg) {
  if (typeof document === 'undefined' || !cfg) return;
  const custom = isApprovedCloudinaryUrl(cfg.appIcon);
  const signature = `${cfg.appIcon || ''}:${cfg.version ?? ''}`;
  if (document.documentElement.dataset.cwpIcon === signature) return;
  document.documentElement.dataset.cwpIcon = signature;
  document
    .querySelectorAll('link[rel="icon"],link[rel="shortcut icon"],link[rel="apple-touch-icon"]')
    .forEach((el) => el.remove());

  for (const size of [16, 32, 48, 180]) {
    const link = document.createElement('link');
    link.rel = size === 180 ? 'apple-touch-icon' : 'icon';
    link.type = 'image/png';
    link.sizes = `${size}x${size}`;
    const fallbackIcon =
      size === 180 ? '/icons/apple-touch-icon.png' : `/icons/favicon-${size}x${size}.png`;
    link.href = custom
      ? `${cfg.appIcon.replace(
          '/image/upload/',
          `/image/upload/c_pad,b_rgb:ffffff,w_${size},h_${size},f_png/`
        )}?branding=${encodeURIComponent(cfg.version)}`
      : fallbackIcon;
    link.onerror = () => {
      link.onerror = null;
      link.href = fallbackIcon;
    };
    document.head.appendChild(link);
  }
}

let config = null;
let inflight = null;
let timer = null;
let channel = null;
let refreshAgain = false;
let lastFetchedAt = 0;
const MIN_REFRESH_INTERVAL_MS = 15000;
const BACKGROUND_POLL_MS = 5 * 60 * 1000;
const listeners = new Set();

function refresh(force = false) {
  if (inflight) {
    if (force) refreshAgain = true;
    return inflight;
  }
  if (!force && lastFetchedAt > 0 && Date.now() - lastFetchedAt < MIN_REFRESH_INTERVAL_MS) {
    return Promise.resolve();
  }
  inflight = fetch('/api/v1/branding/public', { cache: force ? 'no-cache' : 'default' })
    .then((r) => (r.ok ? r.json() : null))
    .then((envelope) => {
      if (!envelope || envelope.success === false) return;
      const payload = envelope.data && typeof envelope.data === 'object' ? envelope.data : null;
      if (!payload || !Number.isInteger(payload.version)) return;
      lastFetchedAt = Date.now();
      if (config && payload.version < config.version) return;
      config = payload;
      applyBrowserIcons(config);
      listeners.forEach((fn) => fn());
    })
    .catch(() => {})
    .finally(() => {
      inflight = null;
      if (refreshAgain) {
        refreshAgain = false;
        refresh(true);
      }
    });
  return inflight;
}

function onFocus() {
  refresh(false);
}

function onVisibility() {
  if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
    refresh(false);
  }
}

function onChange() {
  refresh(true);
  try {
    channel?.postMessage('refresh');
    window.localStorage.setItem('cwp-branding-refresh', String(Date.now()));
  } catch {
    // ignore storage / BroadcastChannel restrictions
  }
}

function onStorage(e) {
  if (e.key === 'cwp-branding-refresh') refresh(true);
}

function onMessage() {
  refresh(true);
}

function subscribe(fn) {
  listeners.add(fn);
  if (listeners.size === 1 && typeof window !== 'undefined') {
    window.addEventListener('focus', onFocus);
    window.addEventListener('cwp:branding', onChange);
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisibility);
    try {
      channel = new BroadcastChannel('cwp-branding');
      channel.onmessage = onMessage;
    } catch {
      channel = null;
    }
    timer = setInterval(() => {
      if (document.visibilityState === 'visible') refresh(false);
    }, BACKGROUND_POLL_MS);
    refresh(false);
  }
  return () => {
    listeners.delete(fn);
    if (!listeners.size && typeof window !== 'undefined') {
      clearInterval(timer);
      timer = null;
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('cwp:branding', onChange);
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisibility);
      channel?.close();
      channel = null;
    }
  };
}

const snapshot = () => config;

export default function BrandLogo({ slot = 'headerLogo', darkSurface = false, className = '', ...props }) {
  const current = useSyncExternalStore(subscribe, snapshot, snapshot);
  const [failed, setFailed] = useState(null);
  const custom = Array.isArray(current?.customSlots) ? current.customSlots : [];
  const dark = darkSurface || slot === 'darkLogo' || slot === 'compactMark';
  const candidates =
    slot === 'loginLogo' && dark && !custom.includes('loginLogo')
      ? [current?.darkLogo, current?.headerLogo, FALLBACK_LOGO]
      : [current?.[slot], current?.headerLogo, FALLBACK_LOGO];
  const source = candidates.find((candidate) => isSafeBrandUrl(candidate)) || FALLBACK_LOGO;
  const optimized = isApprovedCloudinaryUrl(source)
    ? source.replace('/image/upload/', '/image/upload/c_limit,w_256,h_256,f_auto,q_auto/')
    : source;
  const src = failed === optimized ? FALLBACK_LOGO : optimized;
  const hasDarkArtwork =
    custom.includes(slot) || (slot === 'loginLogo' && custom.includes('darkLogo'));
  const needsPlate = dark && (!hasDarkArtwork || failed === optimized);

  return (
    <img
      {...props}
      decoding="async"
      className={`${className}${needsPlate ? ' bg-white p-0.5' : ''}`}
      src={src}
      onError={() => {
        if (src !== FALLBACK_LOGO) setFailed(optimized);
      }}
    />
  );
}
import React, { useState, useSyncExternalStore } from 'react';
import { resolveApiUrl } from './apiClient';
import { isNativeContainer } from './platform';

const CLOUDINARY_UPLOAD_RE = /^https:\/\/res\.cloudinary\.com\/[^/]+\/image\/upload\//;
const SVG_RE = /\.svg(?:[?#]|$)/i;

function isSafeCloudinaryImage(url) {
  return typeof url === 'string' && CLOUDINARY_UPLOAD_RE.test(url) && !SVG_RE.test(url);
}

function applyBrowserIcons(config) {
  if (typeof document === 'undefined' || !config) return;
  const custom = isSafeCloudinaryImage(config.appIcon);
  const signature = `${config.appIcon || ''}:${config.version ?? 0}`;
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
    const fallbackIcon = size === 180
      ? (isNativeContainer() ? './icons/apple-touch-icon.png' : '/icons/apple-touch-icon.png')
      : (isNativeContainer() ? `./icons/favicon-${size}x${size}.png` : `/icons/favicon-${size}x${size}.png`);
    link.href = custom
      ? `${config.appIcon.replace('/image/upload/', `/image/upload/c_pad,b_rgb:ffffff,w_${size},h_${size},f_png/`)}?branding=${encodeURIComponent(config.version)}`
      : fallbackIcon;
    link.onerror = () => {
      link.onerror = null;
      link.href = fallbackIcon;
    };
    document.head.appendChild(link);
  }
}

const fallback = isNativeContainer() ? './cwp-logo.png' : '/cwp-logo.png';
let config = null;
let inflight = null;
let timer = null;
let channel = null;
let refreshAgain = false;
let refreshAgainForce = false;
const listeners = new Set();

function refresh(force = false) {
  if (inflight) {
    if (force) {
      refreshAgain = true;
      refreshAgainForce = true;
    }
    return inflight;
  }
  inflight = fetch(resolveApiUrl('/api/v1/branding/public'), { cache: force ? 'no-cache' : 'default' })
    .then((r) => (r.ok ? r.json() : null))
    .then((v) => {
      if (!v || v.success === false || !v.data || !Number.isInteger(v.data.version)) return;
      if (config && v.data.version < config.version) return;
      config = v.data;
      applyBrowserIcons(config);
      listeners.forEach((fn) => fn());
    })
    .catch(() => {})
    .finally(() => {
      inflight = null;
      if (refreshAgain) {
        const nextForce = refreshAgainForce;
        refreshAgain = false;
        refreshAgainForce = false;
        refresh(nextForce);
      }
    });
  return inflight;
}

function onFocus() {
  refresh();
}
function onVisibility() {
  if (document.visibilityState === 'visible') refresh();
}
function onChange() {
  refresh(true);
  try {
    channel?.postMessage('refresh');
    localStorage.setItem('cwp-branding-refresh', String(Date.now()));
  } catch {
    // ignore storage/channel errors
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
  if (listeners.size === 1) {
    window.addEventListener('focus', onFocus);
    window.addEventListener('cwp:branding', onChange);
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisibility);
    try {
      channel = new BroadcastChannel('cwp-branding');
      channel.onmessage = onMessage;
    } catch {
      // BroadcastChannel unavailable
    }
    timer = setInterval(() => {
      if (document.visibilityState === 'visible') refresh();
    }, 30000);
    refresh();
  }
  return () => {
    listeners.delete(fn);
    if (!listeners.size) {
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
  const custom = current?.customSlots || [];
  const dark = darkSurface || slot === 'darkLogo' || slot === 'compactMark';
  const candidates =
    slot === 'loginLogo' && dark && !custom.includes('loginLogo')
      ? [current?.darkLogo, current?.headerLogo, fallback]
      : [current?.[slot], current?.headerLogo, fallback];
  const source = candidates.find((c) => typeof c === 'string' && c.trim() && !SVG_RE.test(c)) || fallback;
  const optimized = isSafeCloudinaryImage(source)
    ? source.replace('/image/upload/', '/image/upload/c_limit,w_256,h_256,f_auto,q_auto/')
    : source;
  const src = failed === optimized ? fallback : optimized;
  const hasDarkArtwork = custom.includes(slot) || (slot === 'loginLogo' && custom.includes('darkLogo'));
  const needsPlate = dark && (!hasDarkArtwork || failed === optimized);

  return (
    <img
      {...props}
      decoding="async"
      className={className + (needsPlate ? ' bg-white p-0.5' : '')}
      src={src}
      onError={() => {
        if (src !== fallback) setFailed(optimized);
      }}
    />
  );
}
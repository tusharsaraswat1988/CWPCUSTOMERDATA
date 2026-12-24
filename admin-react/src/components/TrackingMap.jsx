/**
 * Google Maps JavaScript API Map Component for Staff Productivity & Live Operations.
 *
 * - Strictly uses the existing project Google Maps API configuration (via /api/v1/tracking/map-config).
 * - Never falls back to OpenStreetMap or another map provider.
 * - Shows a clear operational error if Google Maps is unconfigured or fails to load.
 * - Supports:
 *     • Live staff markers with hover popup (disappears on mouse leave) & click -> detail drawer
 *     • Chronological daily route segments with hover popup (interval between recorded GPS points)
 *     • Distinct dashed segments for GPS gaps (no fabricated movement)
 *     • Start (S) & End (E) markers, separate Customer/Job destination markers, clickable GPS points
 *     • Stoppage markers (Customer Visit vs General Stop) with focus & coordinate popup
 */
import React, { useEffect, useRef, useState } from 'react';
import { AppIcon, Button } from './ui';
import { loadGoogleMapsSdk } from '../lib/googleMapsLoader';

const DEFAULT_CENTER = { lat: 25.3176, lng: 82.9739 }; // Varanasi default

const WORK_STATUS_COLORS = {
  working: '#059669',
  on_the_way: '#0284c7',
  job_completed: '#4f46e5',
  not_started: '#d97706',
  location_unavailable: '#64748b',
};

function escapeHtml(raw) {
  return String(raw ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatTimeShort(ts) {
  if (!ts) return '—';
  const d = new Date(ts);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });
}

function formatDurationReadable(seconds) {
  if (!Number.isFinite(Number(seconds)) || Number(seconds) < 0) return '—';
  const sec = Math.round(Number(seconds));
  if (sec < 60) return `${sec} sec`;
  const mins = Math.floor(sec / 60);
  const remSec = sec % 60;
  if (mins < 60) return remSec > 0 ? `${mins}m ${remSec}s` : `${mins} min`;
  const hrs = Math.floor(mins / 60);
  const remMin = mins % 60;
  return remMin > 0 ? `${hrs}h ${remMin}m` : `${hrs}h`;
}

function formatDistanceReadable(meters) {
  if (!Number.isFinite(Number(meters)) || Number(meters) < 0) return null;
  const m = Number(meters);
  if (m < 1000) return `${Math.round(m)} m`;
  return `${(m / 1000).toFixed(2)} km`;
}

function isValidLatLng(lat, lng) {
  const nLat = Number(lat);
  const nLng = Number(lng);
  return (
    lat !== null &&
    lng !== null &&
    lat !== '' &&
    lng !== '' &&
    Number.isFinite(nLat) &&
    Number.isFinite(nLng) &&
    !(nLat === 0 && nLng === 0) &&
    nLat >= -90 &&
    nLat <= 90 &&
    nLng >= -180 &&
    nLng <= 180
  );
}

const LOCATION_SOURCE_LABELS = {
  tracking_current: null,
  dcc_completion: 'from DCC completion',
  job_completion: 'from job completion',
  job_start: 'from job start',
  check_out: 'from check-out',
  check_in: 'from check-in',
};

export function getStaffPinLabel(st) {
  const name = String(st?.name || '').trim();
  if (name) {
    const parts = name.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) {
      return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
    }
    return parts[0].slice(0, 2).toUpperCase();
  }
  const code = String(st?.staffCode || 'S').trim();
  return code.length >= 2 ? code.slice(-2).toUpperCase() : code.toUpperCase();
}

function buildStaffPopupHtml(st) {
  const job = st.currentJob;
  const statusColor = WORK_STATUS_COLORS[st.workStatus] || '#64748b';
  const sourceNote = LOCATION_SOURCE_LABELS[st.locationSource] || null;
  let jobBlock = '';
  if (st.jobDataUnavailable) {
    jobBlock = `<div style="color:#b45309;font-size:12px;margin-top:4px;">Job Details Unavailable</div>`;
  } else if (!job) {
    jobBlock = `<div style="color:#64748b;font-size:12px;margin-top:4px;">No Job Assigned</div>`;
  } else {
    jobBlock = `
      <div style="margin-top:6px;padding-top:6px;border-top:1px solid #e2e8f0;font-size:12px;line-height:1.45;">
        <div><strong>Customer:</strong> ${escapeHtml(job.customerName || '—')}${job.societyOrLocation ? ` <span style="color:#64748b;">(${escapeHtml(job.societyOrLocation)})</span>` : ''}</div>
        <div><strong>Service:</strong> ${escapeHtml(job.serviceName || '—')}</div>
        ${job.startedAt ? `<div><strong>Started:</strong> ${escapeHtml(formatTimeShort(job.startedAt))}</div>` : ''}
        <div><strong>Job Status:</strong> ${escapeHtml(job.statusLabel || job.status || '—')}</div>
        ${job.progressText ? `<div><strong>Progress:</strong> ${escapeHtml(job.progressText)}</div>` : ''}
      </div>`;
  }

  return `
    <div style="font-family:Inter,system-ui,sans-serif;min-width:210px;max-width:270px;color:#0f172a;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;">
        <div style="font-size:13px;font-weight:700;">${escapeHtml(st.name || 'Staff')}</div>
        <span style="font-size:10px;font-weight:600;color:#fff;background:${statusColor};padding:2px 6px;border-radius:999px;white-space:nowrap;">${escapeHtml(st.workStatusLabel || 'Status')}</span>
      </div>
      <div style="font-size:11px;color:#64748b;">${escapeHtml(st.staffCode || '')}</div>
      ${jobBlock}
      <div style="margin-top:6px;font-size:11px;color:#64748b;">Last update: ${escapeHtml(formatTimeShort(st.lastSeenAt))}${sourceNote ? ` <span style="color:#475569;">(${escapeHtml(sourceNote)})</span>` : ''}</div>
    </div>`;
}

function buildStoppagePopupHtml(stop) {
  const title = stop.isCustomerVisit
    ? escapeHtml(stop.displayLocation || stop.customerName || 'Customer Visit')
    : 'General Stop';
  const badgeColor = stop.isCustomerVisit ? '#0f766e' : '#b45309';
  const badgeLabel = stop.isCustomerVisit ? 'Customer Visit' : 'General Stop';
  const lat = Number(stop.lat ?? stop.latitude);
  const lng = Number(stop.lng ?? stop.longitude);
  const dwell = Math.round(Number(stop.dwellMinutes || 0));
  const depText = stop.isActive ? 'Still Stopped (In Progress)' : formatTimeShort(stop.departedAt);
  const jobLine = stop.relatedJob
    ? `<div><strong>Related Job:</strong> ${escapeHtml(stop.relatedJob.serviceName || 'Service')} (${escapeHtml(stop.relatedJob.status || '')})</div>`
    : '';
  return `
    <div style="font-family:Inter,system-ui,sans-serif;min-width:200px;max-width:260px;color:#0f172a;font-size:12px;line-height:1.45;">
      <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:4px;">
        <strong style="font-size:13px;">${title}</strong>
        <span style="font-size:10px;font-weight:600;color:#fff;background:${badgeColor};padding:2px 6px;border-radius:999px;">${badgeLabel}</span>
      </div>
      <div><strong>Arrived:</strong> ${escapeHtml(formatTimeShort(stop.arrivedAt))}</div>
      <div><strong>Departed:</strong> ${escapeHtml(depText)}</div>
      <div><strong>Duration:</strong> ${dwell} min</div>
      ${jobLine}
      <div style="margin-top:4px;font-size:11px;color:#64748b;font-family:monospace;">${lat.toFixed(5)}, ${lng.toFixed(5)}</div>
    </div>`;
}

export function TrackingMap({
  mapConfig = null,
  mapConfigLoading = false,
  mapConfigError = null,
  onRetryMapConfig = null,
  staffMarkers = [],
  breadcrumbs = [],
  routeSegments = [],
  stoppages = [],
  jobDestinations = [],
  centerTarget = null,
  focusStaff = null,
  focusStoppage = null,
  selectedStaffId = null,
  onSelectStaff = null,
  onSelectPoint = null,
  heightClass = 'h-[520px]',
}) {
  const containerRef = useRef(null);
  const mapRef = useRef(null);
  const infoWindowRef = useRef(null);
  const hoverCloseTimerRef = useRef(null);
  const overlaysRef = useRef([]);
  const hasFittedRef = useRef(false);

  const [sdkState, setSdkState] = useState('idle'); // idle | loading | ready | error
  const [sdkError, setSdkError] = useState('');

  const apiKey = mapConfig?.googleMapsEnabled ? mapConfig?.googleMapsApiKey : '';

  // Load Google Maps SDK once config is available
  useEffect(() => {
    if (mapConfigLoading) {
      setSdkState('loading');
      return;
    }
    if (mapConfigError) {
      setSdkState('error');
      setSdkError(mapConfigError?.message || 'Unable to fetch Google Maps configuration.');
      return;
    }
    if (!apiKey) {
      setSdkState('error');
      setSdkError('Google Maps API key is not configured for this environment. Please configure GOOGLE_MAPS_API_KEY on the server.');
      return;
    }

    let cancelled = false;
    setSdkState('loading');
    setSdkError('');
    loadGoogleMapsSdk(apiKey)
      .then((maps) => {
        if (cancelled || !containerRef.current) return;
        if (!mapRef.current) {
          mapRef.current = new maps.Map(containerRef.current, {
            center: DEFAULT_CENTER,
            zoom: 12,
            mapTypeControl: true,
            streetViewControl: false,
            fullscreenControl: true,
            clickableIcons: false,
          });
          infoWindowRef.current = new maps.InfoWindow({ disableAutoPan: true });
        }
        setSdkState('ready');
      })
      .catch((err) => {
        if (!cancelled) {
          setSdkState('error');
          setSdkError(err?.message || 'Failed to load Google Maps JavaScript API.');
        }
      });

    return () => {
      cancelled = true;
    };
  }, [apiKey, mapConfigLoading, mapConfigError]);

  // Clear overlays helper
  const clearOverlays = () => {
    for (const ov of overlaysRef.current) {
      if (ov && typeof ov.setMap === 'function') ov.setMap(null);
    }
    overlaysRef.current = [];
  };

  // Render markers, route segments, stoppages & job destinations
  useEffect(() => {
    const map = mapRef.current;
    const maps = typeof window !== 'undefined' ? window.google?.maps : null;
    if (sdkState !== 'ready' || !map || !maps) return;

    clearOverlays();
    const infoWindow = infoWindowRef.current;
    const bounds = new maps.LatLngBounds();
    let hasPoint = false;

    const scheduleClosePopup = () => {
      if (hoverCloseTimerRef.current) clearTimeout(hoverCloseTimerRef.current);
      hoverCloseTimerRef.current = setTimeout(() => {
        infoWindow?.close();
      }, 150);
    };
    const cancelClosePopup = () => {
      if (hoverCloseTimerRef.current) {
        clearTimeout(hoverCloseTimerRef.current);
        hoverCloseTimerRef.current = null;
      }
    };

    const safeStaff = Array.isArray(staffMarkers) ? staffMarkers : [];
    const safeCrumbs = Array.isArray(breadcrumbs) ? breadcrumbs : [];
    const safeSegs = Array.isArray(routeSegments) ? routeSegments : [];
    const safeStops = Array.isArray(stoppages) ? stoppages : [];
    const safeJobs = Array.isArray(jobDestinations) ? jobDestinations : [];

    // 1. Daily Route Segments (chronological; solid = recorded points, dashed red = GPS gap)
    for (const seg of safeSegs) {
      if (!seg || !isValidLatLng(seg.fromLat, seg.fromLng) || !isValidLatLng(seg.toLat, seg.toLng)) continue;
      const path = [
        { lat: Number(seg.fromLat), lng: Number(seg.fromLng) },
        { lat: Number(seg.toLat), lng: Number(seg.toLng) },
      ];
      bounds.extend(path[0]);
      bounds.extend(path[1]);
      hasPoint = true;

      const poly = new maps.Polyline({
        path,
        map,
        strokeColor: seg.isGap ? '#dc2626' : '#0284c7',
        strokeOpacity: seg.isGap ? 0 : 0.9,
        strokeWeight: seg.isGap ? 2 : 4,
        icons: seg.isGap
          ? [{ icon: { path: 'M 0,-1 0,1', strokeOpacity: 0.85, scale: 3 }, offset: '0', repeat: '14px' }]
          : undefined,
      });

      poly.addListener('mouseover', (e) => {
        cancelClosePopup();
        const distTxt = !seg.isGap ? formatDistanceReadable(seg.distanceMeters) : null;
        const html = seg.isGap
          ? `<div style="font-family:Inter,system-ui,sans-serif;font-size:12px;color:#991b1b;min-width:190px;">
               <strong>GPS Gap (No movement fabricated)</strong>
               <div style="margin-top:4px;color:#334155;">From: ${escapeHtml(formatTimeShort(seg.prevTime))}</div>
               <div style="color:#334155;">To: ${escapeHtml(formatTimeShort(seg.nextTime))}</div>
               <div style="margin-top:2px;"><strong>Gap Duration:</strong> ${escapeHtml(formatDurationReadable(seg.durationSeconds))}</div>
             </div>`
          : `<div style="font-family:Inter,system-ui,sans-serif;font-size:12px;color:#0f172a;min-width:195px;">
               <strong>Recorded GPS Interval</strong>
               <div style="margin-top:4px;"><strong>Previous:</strong> ${escapeHtml(formatTimeShort(seg.prevTime))}</div>
               <div><strong>Next:</strong> ${escapeHtml(formatTimeShort(seg.nextTime))}</div>
               <div><strong>Interval:</strong> ${escapeHtml(formatDurationReadable(seg.durationSeconds))}</div>
               ${distTxt ? `<div><strong>Distance:</strong> ${escapeHtml(distTxt)}</div>` : ''}
               <div style="margin-top:3px;font-size:10px;color:#64748b;">Time between recorded GPS points</div>
             </div>`;
        infoWindow.setContent(html);
        infoWindow.setPosition(e.latLng || path[0]);
        infoWindow.open({ map });
      });
      poly.addListener('mouseout', scheduleClosePopup);
      overlaysRef.current.push(poly);
    }

    // 2. Breadcrumb Points + Start (S) & End (E) markers
    safeCrumbs.forEach((pt, idx) => {
      if (!pt || !isValidLatLng(pt.lat, pt.lng)) return;
      const pos = { lat: Number(pt.lat), lng: Number(pt.lng) };
      bounds.extend(pos);
      hasPoint = true;
      const isFirst = idx === 0;
      const isLast = idx === safeCrumbs.length - 1;

      const marker = new maps.Marker({
        position: pos,
        map,
        label: isFirst ? { text: 'S', color: '#fff', fontWeight: '700', fontSize: '11px' }
          : isLast ? { text: 'E', color: '#fff', fontWeight: '700', fontSize: '11px' }
          : undefined,
        icon: isFirst || isLast
          ? {
              path: maps.SymbolPath.CIRCLE,
              scale: 11,
              fillColor: isFirst ? '#059669' : '#dc2626',
              fillOpacity: 1,
              strokeColor: '#ffffff',
              strokeWeight: 2,
            }
          : {
              path: maps.SymbolPath.CIRCLE,
              scale: 4.5,
              fillColor: '#0284c7',
              fillOpacity: 0.9,
              strokeColor: '#ffffff',
              strokeWeight: 1.5,
            },
        title: isFirst ? 'Route Start' : isLast ? 'Route End' : formatTimeShort(pt.time),
        zIndex: isFirst || isLast ? 30 : 10,
      });

      marker.addListener('click', () => {
        cancelClosePopup();
        if (onSelectPoint) onSelectPoint(pt);
        const jobLine = pt.matchedJob
          ? `<div><strong>Related Job:</strong> ${escapeHtml(pt.matchedJob.customerName || '')} — ${escapeHtml(pt.matchedJob.serviceName || '')}</div>`
          : '';
        infoWindow.setContent(`
          <div style="font-family:Inter,system-ui,sans-serif;font-size:12px;color:#0f172a;min-width:190px;">
            <strong>${isFirst ? 'Route Start' : isLast ? 'Route End' : 'GPS Point'}</strong>
            <div style="margin-top:4px;"><strong>Time:</strong> ${escapeHtml(formatTimeShort(pt.time))}</div>
            ${jobLine}
            <div style="margin-top:3px;font-size:11px;color:#64748b;font-family:monospace;">${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)}</div>
          </div>`);
        infoWindow.open({ map, anchor: marker });
      });
      overlaysRef.current.push(marker);
    });

    // 3. Separate Customer / Job Destination Pins
    for (const j of safeJobs) {
      if (!j || !isValidLatLng(j.lat, j.lng)) continue;
      const pos = { lat: Number(j.lat), lng: Number(j.lng) };
      bounds.extend(pos);
      hasPoint = true;
      const marker = new maps.Marker({
        position: pos,
        map,
        icon: {
          path: maps.SymbolPath.BACKWARD_CLOSED_ARROW,
          scale: 5.5,
          fillColor: '#4338ca',
          fillOpacity: 1,
          strokeColor: '#ffffff',
          strokeWeight: 1.5,
        },
        title: `Job: ${j.customerName || 'Customer'}`,
        zIndex: 20,
      });
      marker.addListener('mouseover', () => {
        cancelClosePopup();
        infoWindow.setContent(`
          <div style="font-family:Inter,system-ui,sans-serif;font-size:12px;color:#0f172a;min-width:190px;">
            <strong>${escapeHtml(j.customerName || 'Customer')}</strong>
            <div>${escapeHtml(j.serviceName || j.serviceCategory || 'Service')}</div>
            <div style="color:#475569;">Status: ${escapeHtml(j.status || '—')}</div>
            ${j.addressText ? `<div style="font-size:11px;color:#64748b;margin-top:3px;">${escapeHtml(j.addressText)}</div>` : ''}
          </div>`);
        infoWindow.open({ map, anchor: marker });
      });
      marker.addListener('mouseout', scheduleClosePopup);
      overlaysRef.current.push(marker);
    }

    // 4. Stoppage Markers (Customer Visit vs General Stop)
    for (const st of safeStops) {
      const lat = st?.lat ?? st?.latitude;
      const lng = st?.lng ?? st?.longitude;
      if (!isValidLatLng(lat, lng)) continue;
      const pos = { lat: Number(lat), lng: Number(lng) };
      bounds.extend(pos);
      hasPoint = true;
      const marker = new maps.Marker({
        position: pos,
        map,
        icon: {
          path: maps.SymbolPath.CIRCLE,
          scale: 8.5,
          fillColor: st.isCustomerVisit ? '#0f766e' : '#d97706',
          fillOpacity: 0.9,
          strokeColor: '#ffffff',
          strokeWeight: 2,
        },
        title: st.isCustomerVisit ? st.displayLocation : 'General Stop',
        zIndex: 25,
      });
      marker.addListener('click', () => {
        cancelClosePopup();
        infoWindow.setContent(buildStoppagePopupHtml(st));
        infoWindow.open({ map, anchor: marker });
      });
      overlaysRef.current.push(marker);
    }

    // 5. Live Staff Markers with Hover Popup & Click -> Detail Drawer
    for (const st of safeStaff) {
      if (!st || !isValidLatLng(st.latitude, st.longitude)) continue;
      const pos = { lat: Number(st.latitude), lng: Number(st.longitude) };
      bounds.extend(pos);
      hasPoint = true;
      const isSelected = selectedStaffId && String(selectedStaffId) === String(st.staffId);
      const fill = WORK_STATUS_COLORS[st.workStatus] || '#64748b';
      const pinLabel = getStaffPinLabel(st);

      const marker = new maps.Marker({
        position: pos,
        map,
        icon: {
          path: maps.SymbolPath.CIRCLE,
          scale: isSelected ? 14 : 11,
          fillColor: fill,
          fillOpacity: 1,
          strokeColor: isSelected ? '#0f172a' : '#ffffff',
          strokeWeight: isSelected ? 3 : 2,
        },
        label: {
          text: pinLabel,
          color: '#ffffff',
          fontSize: '9px',
          fontWeight: '700',
        },
        title: `${st.name} (${st.workStatusLabel || ''})`,
        zIndex: isSelected ? 50 : 40,
      });

      marker.addListener('mouseover', () => {
        cancelClosePopup();
        infoWindow.setContent(buildStaffPopupHtml(st));
        infoWindow.open({ map, anchor: marker });
      });
      marker.addListener('mouseout', scheduleClosePopup);
      marker.addListener('click', () => {
        cancelClosePopup();
        if (onSelectStaff) onSelectStaff(st);
      });
      overlaysRef.current.push(marker);
    }

    if (hasPoint && !hasFittedRef.current && !centerTarget && !focusStoppage && !focusStaff) {
      map.fitBounds(bounds, 48);
      hasFittedRef.current = true;
    }

    return () => {
      cancelClosePopup();
    };
  }, [sdkState, staffMarkers, breadcrumbs, routeSegments, stoppages, jobDestinations, selectedStaffId]);

  // Center map smoothly when requested
  useEffect(() => {
    const map = mapRef.current;
    if (sdkState !== 'ready' || !map || !centerTarget) return;
    if (!isValidLatLng(centerTarget.lat, centerTarget.lng)) return;
    map.panTo({ lat: Number(centerTarget.lat), lng: Number(centerTarget.lng) });
    if (centerTarget.zoom) map.setZoom(Number(centerTarget.zoom));
  }, [sdkState, centerTarget]);

  // Focus staff marker & open info popup when a staff card is clicked in the right list
  useEffect(() => {
    const map = mapRef.current;
    const maps = typeof window !== 'undefined' ? window.google?.maps : null;
    if (sdkState !== 'ready' || !map || !maps || !focusStaff) return;
    if (!isValidLatLng(focusStaff.latitude, focusStaff.longitude)) return;
    const pos = { lat: Number(focusStaff.latitude), lng: Number(focusStaff.longitude) };
    map.panTo(pos);
    map.setZoom(16);
    if (infoWindowRef.current) {
      infoWindowRef.current.setContent(buildStaffPopupHtml(focusStaff));
      infoWindowRef.current.setPosition(pos);
      infoWindowRef.current.open({ map });
    }
  }, [sdkState, focusStaff]);

  // Focus stoppage & open popup with coordinates when Stoppage Table "Map" action is clicked
  useEffect(() => {
    const map = mapRef.current;
    const maps = typeof window !== 'undefined' ? window.google?.maps : null;
    if (sdkState !== 'ready' || !map || !maps || !focusStoppage) return;
    const lat = focusStoppage.lat ?? focusStoppage.latitude;
    const lng = focusStoppage.lng ?? focusStoppage.longitude;
    if (!isValidLatLng(lat, lng)) return;
    const pos = { lat: Number(lat), lng: Number(lng) };
    map.panTo(pos);
    map.setZoom(16);
    if (infoWindowRef.current) {
      infoWindowRef.current.setContent(buildStoppagePopupHtml(focusStoppage));
      infoWindowRef.current.setPosition(pos);
      infoWindowRef.current.open({ map });
    }
  }, [sdkState, focusStoppage]);

  // Reset auto-fit when switching datasets
  useEffect(() => {
    hasFittedRef.current = false;
  }, [breadcrumbs.length, staffMarkers.length]);

  if (sdkState === 'error') {
    return (
      <div className={`w-full ${heightClass} rounded-xl border border-rose-200 bg-rose-50/70 flex flex-col items-center justify-center p-6 text-center`} role="alert">
        <AppIcon name="cloud_off" size={36} className="text-rose-500 mb-3" />
        <p className="text-sm font-semibold text-slate-900">Google Maps could not be loaded</p>
        <p className="text-xs text-slate-600 mt-1 max-w-md">{sdkError}</p>
        {onRetryMapConfig && (
          <div className="mt-4">
            <Button size="sm" variant="secondary" icon="refresh" onClick={onRetryMapConfig}>
              Retry Google Maps
            </Button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className={`relative w-full ${heightClass} rounded-xl overflow-hidden border border-slate-200 bg-slate-100`}>
      <div ref={containerRef} className="w-full h-full" />
      {sdkState === 'loading' && (
        <div className="absolute inset-0 bg-white/80 flex items-center justify-center gap-2 text-xs text-slate-600">
          <AppIcon name="progress_activity" size={18} className="animate-spin text-blue-600" />
          <span>Loading Google Maps...</span>
        </div>
      )}
    </div>
  );
}

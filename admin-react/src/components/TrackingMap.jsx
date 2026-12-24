/**
 * Zero-dependency Interactive Web Mercator Map (OpenStreetMap tiles + SVG overlay)
 * Supports pan (drag), zoom (+/- & wheel), staff pins, movement trail polylines,
 * dashed GPS gap segments, stoppage rings, job/customer pins, and graceful offline fallback.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AppIcon } from './ui';

const TILE_SIZE = 256;
const DEFAULT_CENTER = { lat: 25.3176, lng: 82.9739 }; // Varanasi default

function latLngToWorldPx(lat, lng, zoom) {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const sinLat = Math.sin((lat * Math.PI) / 180);
  const clamped = Math.max(-0.9999, Math.min(0.9999, sinLat));
  const x = ((lng + 180) / 360) * scale;
  const y = (0.5 - Math.log((1 + clamped) / (1 - clamped)) / (4 * Math.PI)) * scale;
  return { x, y };
}

function worldPxToLatLng(x, y, zoom) {
  const scale = TILE_SIZE * Math.pow(2, zoom);
  const lng = (x / scale) * 360 - 180;
  const n = Math.PI - (2 * Math.PI * y) / scale;
  const lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
  return { lat, lng };
}

const STATUS_COLOR = {
  live: '#10b981',
  recent: '#0ea5e9',
  stopped: '#f59e0b',
  stale: '#64748b',
  poor_accuracy: '#eab308',
  permission_denied: '#ef4444',
  offline: '#94a3b8',
  unavailable: '#cbd5e1',
};

export function TrackingMap({
  staffMarkers = [],
  breadcrumbs = [],
  stoppages = [],
  jobDestinations = [],
  gaps = [],
  centerTarget = null,
  selectedStaffId = null,
  onSelectStaff = null,
  onSelectPoint = null,
  heightClass = 'h-[460px]',
}) {
  const safeStaff = Array.isArray(staffMarkers) ? staffMarkers : [];
  const safeBreadcrumbs = Array.isArray(breadcrumbs) ? breadcrumbs : [];
  const safeStoppages = Array.isArray(stoppages) ? stoppages : [];
  const safeJobs = Array.isArray(jobDestinations) ? jobDestinations : [];
  const safeGaps = Array.isArray(gaps) ? gaps : [];
  const containerRef = useRef(null);
  const [size, setSize] = useState({ width: 720, height: 460 });
  const [center, setCenter] = useState(DEFAULT_CENTER);
  const [zoom, setZoom] = useState(12);
  const dragRef = useRef(null);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        setSize({ width: rect.width, height: rect.height });
      }
    };
    updateSize();
    const obs = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateSize) : null;
    if (obs) obs.observe(el);
    window.addEventListener('resize', updateSize);
    return () => {
      if (obs) obs.disconnect();
      window.removeEventListener('resize', updateSize);
    };
  }, []);

  useEffect(() => {
    if (centerTarget && Number.isFinite(Number(centerTarget.lat)) && Number.isFinite(Number(centerTarget.lng))) {
      setCenter({ lat: Number(centerTarget.lat), lng: Number(centerTarget.lng) });
      if (centerTarget.zoom) setZoom(centerTarget.zoom);
    }
  }, [centerTarget]);

  const centerWorld = useMemo(() => latLngToWorldPx(center.lat, center.lng, zoom), [center, zoom]);

  const project = (lat, lng) => {
    const w = latLngToWorldPx(Number(lat), Number(lng), zoom);
    return {
      x: size.width / 2 + (w.x - centerWorld.x),
      y: size.height / 2 + (w.y - centerWorld.y),
    };
  };

  const tiles = useMemo(() => {
    const minTileX = Math.floor((centerWorld.x - size.width / 2) / TILE_SIZE);
    const maxTileX = Math.floor((centerWorld.x + size.width / 2) / TILE_SIZE);
    const minTileY = Math.floor((centerWorld.y - size.height / 2) / TILE_SIZE);
    const maxTileY = Math.floor((centerWorld.y + size.height / 2) / TILE_SIZE);
    const maxIdx = Math.pow(2, zoom);
    const list = [];
    for (let tx = minTileX; tx <= maxTileX; tx += 1) {
      for (let ty = minTileY; ty <= maxTileY; ty += 1) {
        if (ty < 0 || ty >= maxIdx) continue;
        const wrappedX = ((tx % maxIdx) + maxIdx) % maxIdx;
        list.push({
          key: `${zoom}/${tx}/${ty}`,
          url: `https://tile.openstreetmap.org/${zoom}/${wrappedX}/${ty}.png`,
          left: Math.round(size.width / 2 + (tx * TILE_SIZE - centerWorld.x)),
          top: Math.round(size.height / 2 + (ty * TILE_SIZE - centerWorld.y)),
        });
      }
    }
    return list;
  }, [centerWorld, size.width, size.height, zoom]);

  const handlePointerDown = (e) => {
    if (e.target.closest('button')) return;
    dragRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      startCenterWorld: centerWorld,
    };
  };

  const handlePointerMove = (e) => {
    if (!dragRef.current) return;
    const dx = e.clientX - dragRef.current.startX;
    const dy = e.clientY - dragRef.current.startY;
    const nextLatLng = worldPxToLatLng(
      dragRef.current.startCenterWorld.x - dx,
      dragRef.current.startCenterWorld.y - dy,
      zoom
    );
    setCenter(nextLatLng);
  };

  const handlePointerUp = () => {
    dragRef.current = null;
  };

  const handleWheel = (e) => {
    e.preventDefault();
    setZoom((z) => Math.max(5, Math.min(18, z + (e.deltaY < 0 ? 1 : -1))));
  };

  // Build polyline segments split across GPS gaps (never draw solid fabricated line over gaps)
  const gapTimes = useMemo(() => new Set(safeGaps.map((g) => `${g?.fromTime}|${g?.toTime}`)), [safeGaps]);
  const trailSegments = useMemo(() => {
    const segs = [];
    for (let i = 1; i < safeBreadcrumbs.length; i += 1) {
      const p1 = safeBreadcrumbs[i - 1];
      const p2 = safeBreadcrumbs[i];
      if (!p1 || !p2) continue;
      if (!Number.isFinite(Number(p1.lat)) || !Number.isFinite(Number(p1.lng))) continue;
      if (!Number.isFinite(Number(p2.lat)) || !Number.isFinite(Number(p2.lng))) continue;
      const isGap = gapTimes.has(`${p1.time}|${p2.time}`);
      const a = project(p1.lat, p1.lng);
      const b = project(p2.lat, p2.lng);
      segs.push({ key: `${i}`, x1: a.x, y1: a.y, x2: b.x, y2: b.y, isGap });
    }
    return segs;
  }, [safeBreadcrumbs, gapTimes, centerWorld, zoom, size]);

  return (
    <div
      ref={containerRef}
      className={`relative w-full ${heightClass} rounded-2xl overflow-hidden border border-slate-200 bg-slate-100 select-none cursor-grab active:cursor-grabbing`}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerLeave={handlePointerUp}
      onWheel={handleWheel}
    >
      {/* Background fallback grid (visible if offline or tiles blocked) */}
      <div
        className="absolute inset-0 pointer-events-none"
        style={{
          backgroundImage: 'linear-gradient(to right, rgba(148,163,184,0.18) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.18) 1px, transparent 1px)',
          backgroundSize: '40px 40px',
        }}
      />

      {/* OSM Tiles */}
      {tiles.map((tile) => (
        <img
          key={tile.key}
          src={tile.url}
          alt=""
          draggable={false}
          className="absolute w-[256px] h-[256px] pointer-events-none"
          style={{ left: tile.left, top: tile.top }}
          onError={(e) => { e.currentTarget.style.opacity = '0'; }}
        />
      ))}

      {/* SVG Polylines for movement trail & gaps */}
      <svg className="absolute inset-0 w-full h-full pointer-events-none">
        {trailSegments.map((s) => (
          <line
            key={s.key}
            x1={s.x1}
            y1={s.y1}
            x2={s.x2}
            y2={s.y2}
            stroke={s.isGap ? '#ef4444' : '#0284c7'}
            strokeWidth={s.isGap ? 2 : 3.5}
            strokeDasharray={s.isGap ? '6 6' : undefined}
            strokeLinecap="round"
            opacity={s.isGap ? 0.75 : 0.9}
          />
        ))}
      </svg>

      {/* Stoppage rings */}
      {safeStoppages.map((st, idx) => {
        if (!st || !Number.isFinite(Number(st.lat ?? st.latitude)) || !Number.isFinite(Number(st.lng ?? st.longitude))) return null;
        const p = project(st.lat ?? st.latitude, st.lng ?? st.longitude);
        return (
          <div
            key={st.id || `stop-${idx}`}
            title={`Stoppage · ${Math.round(Number(st.dwellMinutes || 0))} min`}
            className="absolute -translate-x-1/2 -translate-y-1/2 w-7 h-7 rounded-full bg-amber-500/20 border-2 border-amber-500 flex items-center justify-center pointer-events-none"
            style={{ left: p.x, top: p.y }}
          >
            <span className="w-2 h-2 rounded-full bg-amber-600" />
          </div>
        );
      })}

      {/* Customer / Job Destinations */}
      {safeJobs.map((j, idx) => {
        if (!j || !Number.isFinite(Number(j.lat)) || !Number.isFinite(Number(j.lng))) return null;
        const p = project(j.lat, j.lng);
        return (
          <div
            key={j.jobId || `job-${idx}`}
            title={`Job: ${j.customerName || 'Customer'} (${j.status})`}
            className="absolute -translate-x-1/2 -translate-y-1/2 px-1.5 py-0.5 rounded-md bg-indigo-700 text-white text-[10px] font-semibold shadow-sm border border-white flex items-center gap-0.5"
            style={{ left: p.x, top: p.y }}
          >
            <AppIcon name="location_on" size={12} />
            <span className="max-w-[90px] truncate">{j.customerName || 'Job'}</span>
          </div>
        );
      })}

      {/* Clickable Breadcrumb points */}
      {safeBreadcrumbs.map((pt, idx) => {
        if (!pt || !Number.isFinite(Number(pt.lat)) || !Number.isFinite(Number(pt.lng))) return null;
        const isFirst = idx === 0;
        const isLast = idx === safeBreadcrumbs.length - 1;
        const p = project(pt.lat, pt.lng);
        return (
          <button
            key={pt.id || `pt-${idx}`}
            type="button"
            onClick={() => onSelectPoint && onSelectPoint(pt)}
            title={`${isFirst ? 'Start · ' : isLast ? 'Last · ' : ''}${pt.time ? new Date(pt.time).toLocaleTimeString() : 'Unknown time'}`}
            className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-white shadow cursor-pointer ${
              isFirst ? 'w-4 h-4 bg-emerald-600 z-20' : isLast ? 'w-4 h-4 bg-rose-600 z-20' : 'w-2.5 h-2.5 bg-sky-600 hover:scale-125 z-10'
            }`}
            style={{ left: p.x, top: p.y }}
          />
        );
      })}

      {/* Staff Markers */}
      {safeStaff.map((st) => {
        if (!st || !Number.isFinite(Number(st.latitude)) || !Number.isFinite(Number(st.longitude))) return null;
        const p = project(st.latitude, st.longitude);
        const color = STATUS_COLOR[st.displayStatus] || '#64748b';
        const isSelected = selectedStaffId && String(selectedStaffId) === String(st.staffId);
        return (
          <button
            key={st.staffId}
            type="button"
            onClick={() => onSelectStaff && onSelectStaff(st)}
            className={`absolute -translate-x-1/2 -translate-y-1/2 flex items-center gap-1 px-2 py-1 rounded-full text-[11px] font-bold text-white shadow-lg border-2 cursor-pointer transition-transform ${
              isSelected ? 'border-[#05EAF5] scale-110 z-30' : 'border-white z-20 hover:scale-105'
            }`}
            style={{ left: p.x, top: p.y, backgroundColor: color }}
            title={`${st.name} (${st.staffCode}) — ${st.displayStatus}`}
          >
            <span className="w-2 h-2 rounded-full bg-white/90" />
            <span className="max-w-[90px] truncate">{st.staffCode || st.name}</span>
          </button>
        );
      })}

      {/* Zoom Controls */}
      <div className="absolute right-3 top-3 flex flex-col gap-1 z-30">
        <button
          type="button"
          onClick={() => setZoom((z) => Math.min(18, z + 1))}
          className="w-8 h-8 rounded-lg bg-white/95 border border-slate-200 shadow text-slate-800 font-bold text-base hover:bg-slate-50"
          aria-label="Zoom in"
        >
          +
        </button>
        <button
          type="button"
          onClick={() => setZoom((z) => Math.max(5, z - 1))}
          className="w-8 h-8 rounded-lg bg-white/95 border border-slate-200 shadow text-slate-800 font-bold text-base hover:bg-slate-50"
          aria-label="Zoom out"
        >
          −
        </button>
        <button
          type="button"
          onClick={() => {
            const withCoords = safeStaff.find((s) => s && Number.isFinite(Number(s.latitude)) && Number.isFinite(Number(s.longitude)));
            if (withCoords) {
              setCenter({ lat: Number(withCoords.latitude), lng: Number(withCoords.longitude) });
            } else {
              setCenter(DEFAULT_CENTER);
            }
          }}
          className="w-8 h-8 rounded-lg bg-white/95 border border-slate-200 shadow text-slate-700 flex items-center justify-center hover:bg-slate-50"
          aria-label="Recenter map"
        >
          <AppIcon name="pin_drop" size={16} />
        </button>
      </div>

      {/* Legend & Attribution */}
      <div className="absolute left-3 bottom-3 bg-white/90 backdrop-blur px-2.5 py-1.5 rounded-lg border border-slate-200 text-[10px] text-slate-600 flex flex-wrap items-center gap-2 z-20">
        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-emerald-500" />Live</span>
        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-sky-500" />Recent</span>
        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-amber-500" />Stopped</span>
        <span className="inline-flex items-center gap-1"><span className="w-2 h-2 rounded-full bg-slate-500" />Stale</span>
        <span className="text-slate-400">|</span>
        <span>© OpenStreetMap</span>
      </div>
    </div>
  );
}

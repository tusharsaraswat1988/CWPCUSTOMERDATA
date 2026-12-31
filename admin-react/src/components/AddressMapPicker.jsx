import React, { useEffect, useRef, useState } from 'react';
import { AppIcon, Button, Dialog, Input } from './ui';
import { restRequest } from '../lib/apiClient';

const SHORTENED_MAPS_HOSTS = new Set([
  'maps.app.goo.gl',
  'goo.gl',
  'g.co',
  'share.google',
]);

// Default map center (Varanasi, India) when no pin or locality is selected yet
const DEFAULT_CENTER = { lat: 25.3176, lng: 82.9739 };

let googleMapsPromise = null;
function loadGoogleMapsSdk(apiKey) {
  if (typeof window === 'undefined') return Promise.reject(new Error('No window'));
  if (window.google && window.google.maps) return Promise.resolve(window.google.maps);
  if (!apiKey) return Promise.reject(new Error('Google Maps API key is not configured'));
  if (googleMapsPromise) return googleMapsPromise;

  googleMapsPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-cwp-gmaps="true"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(window.google?.maps));
      existing.addEventListener('error', () => reject(new Error('Failed to load Google Maps')));
      return;
    }
    const script = document.createElement('script');
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&v=weekly`;
    script.async = true;
    script.defer = true;
    script.dataset.cwpGmaps = 'true';
    script.onload = () => {
      if (window.google && window.google.maps) {
        resolve(window.google.maps);
      } else {
        reject(new Error('Google Maps SDK loaded without google.maps'));
      }
    };
    script.onerror = () => {
      googleMapsPromise = null;
      reject(new Error('Failed to load Google Maps JavaScript API'));
    };
    document.head.appendChild(script);
  });
  return googleMapsPromise;
}

export function isValidCoordinatePair(lat, lng) {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export function parseGoogleMapsUrlClient(rawUrl) {
  const s = String(rawUrl || '').trim();
  if (!s) {
    return { empty: true, validUrl: true, isShortened: false, latitude: null, longitude: null };
  }
  let parsed;
  try {
    parsed = new URL(s);
  } catch {
    return { empty: false, validUrl: false, isShortened: false, latitude: null, longitude: null, error: 'Invalid Google Maps URL format.' };
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { empty: false, validUrl: false, isShortened: false, latitude: null, longitude: null, error: 'URL must start with http:// or https://.' };
  }
  if (SHORTENED_MAPS_HOSTS.has(parsed.hostname.toLowerCase())) {
    return { empty: false, validUrl: true, isShortened: true, latitude: null, longitude: null };
  }
  const patterns = [
    /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/,
    /[?&](?:q|ll|query|destination|center|saddr|daddr)=(-?\d+(?:\.\d+)?)(?:%2C|[,\s]+)\+?(-?\d+(?:\.\d+)?)/i,
    /\/(?:place|search)\/(-?\d+(?:\.\d+)?)(?:%2C|[,\s]+)\+?(-?\d+(?:\.\d+)?)/i,
    /@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/,
  ];
  for (const re of patterns) {
    const m = s.match(re);
    if (m) {
      const lat = Number(m[1]);
      const lng = Number(m[2]);
      if (isValidCoordinatePair(lat, lng)) {
        return { empty: false, validUrl: true, isShortened: false, latitude: Number(lat.toFixed(7)), longitude: Number(lng.toFixed(7)) };
      }
    }
  }
  return { empty: false, validUrl: true, isShortened: false, latitude: null, longitude: null };
}

export function buildCanonicalMapsUrlClient(lat, lng) {
  const nLat = Number(lat);
  const nLng = Number(lng);
  if (!isValidCoordinatePair(nLat, nLng)) return '';
  return `https://www.google.com/maps/search/?api=1&query=${nLat.toFixed(7)},${nLng.toFixed(7)}`;
}

export function AddressMapPreview({
  latitude,
  longitude,
  googleMapsUrl,
  locationSource,
  mapConfig,
  onOpenPicker,
  disabled = false,
}) {
  const previewRef = useRef(null);
  const [sdkReady, setSdkReady] = useState(false);
  const hasCoords = isValidCoordinatePair(Number(latitude), Number(longitude)) && latitude !== null && longitude !== null && latitude !== '' && longitude !== '';
  const numLat = hasCoords ? Number(latitude) : null;
  const numLng = hasCoords ? Number(longitude) : null;

  useEffect(() => {
    if (!hasCoords || !mapConfig?.googleMapsEnabled || !mapConfig?.googleMapsApiKey) {
      setSdkReady(false);
      return;
    }
    let cancelled = false;
    loadGoogleMapsSdk(mapConfig.googleMapsApiKey)
      .then((maps) => {
        if (cancelled || !previewRef.current) return;
        setSdkReady(true);
        const pos = { lat: numLat, lng: numLng };
        const map = new maps.Map(previewRef.current, {
          center: pos,
          zoom: 16,
          disableDefaultUI: true,
          gestureHandling: 'none',
          clickableIcons: false,
        });
        new maps.Marker({ position: pos, map });
      })
      .catch(() => {
        if (!cancelled) setSdkReady(false);
      });
    return () => { cancelled = true; };
  }, [hasCoords, numLat, numLng, mapConfig?.googleMapsEnabled, mapConfig?.googleMapsApiKey]);

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/80 overflow-hidden">
      {hasCoords ? (
        <div className="flex flex-col sm:flex-row sm:items-center gap-3 p-2.5">
          <button
            type="button"
            onClick={onOpenPicker}
            disabled={disabled}
            aria-label="Open interactive map picker to adjust pinned location"
            className="relative w-full sm:w-44 h-28 rounded-lg border border-slate-200 bg-slate-200/70 overflow-hidden shrink-0 cursor-pointer group focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            {sdkReady ? (
              <div ref={previewRef} className="w-full h-full pointer-events-none" />
            ) : (
              <div className="w-full h-full flex flex-col items-center justify-center text-slate-600 bg-gradient-to-br from-emerald-50 to-sky-50 px-2 text-center">
                <AppIcon name="location_on" size={24} className="text-emerald-600" />
                <span className="text-[11px] font-semibold text-slate-800 mt-1">Pin Confirmed</span>
                <span className="text-[10px] font-mono text-slate-600">
                  {numLat.toFixed(5)}, {numLng.toFixed(5)}
                </span>
              </div>
            )}
            <span className="absolute bottom-1.5 right-1.5 rounded-md bg-slate-900/80 text-white text-[10px] font-medium px-1.5 py-0.5 opacity-90 group-hover:opacity-100">
              Adjust Pin
            </span>
          </button>

          <div className="flex-1 min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-xs font-semibold text-emerald-700">
                <AppIcon name="verified" size={15} />
                Map Location Confirmed
              </span>
              {locationSource && (
                <span className="text-[10px] uppercase tracking-wide px-1.5 py-0.5 rounded bg-slate-200 text-slate-700 font-medium">
                  {String(locationSource).replace(/_/g, ' ')}
                </span>
              )}
            </div>
            <p className="text-xs font-mono text-slate-600">
              Lat: {numLat.toFixed(6)}, Lng: {numLng.toFixed(6)}
            </p>
            <div className="flex flex-wrap items-center gap-2 pt-0.5">
              <Button type="button" size="sm" variant="secondary" icon="edit_location_alt" onClick={onOpenPicker} disabled={disabled}>
                Adjust Exact Location
              </Button>
              {googleMapsUrl && (
                <a
                  href={googleMapsUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 text-xs text-blue-700 hover:underline"
                >
                  <AppIcon name="open_in_new" size={14} />
                  Open in Maps
                </a>
              )}
            </div>
          </div>
        </div>
      ) : (
        <div className="p-3 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-slate-600">
            <AppIcon name="add_location_alt" size={18} className="text-slate-400 shrink-0" />
            <span>No exact map pin selected yet. Optional, but recommended for doorstep navigation.</span>
          </div>
          <Button type="button" size="sm" variant="tonal" icon="my_location" onClick={onOpenPicker} disabled={disabled}>
            Select Exact Location
          </Button>
        </div>
      )}
    </div>
  );
}

export function AddressMapPickerDialog({
  open,
  initialLatitude,
  initialLongitude,
  initialSearchQuery = '',
  mapConfig,
  onCancel,
  onConfirm,
}) {
  const mapContainerRef = useRef(null);
  const mapInstanceRef = useRef(null);
  const markerInstanceRef = useRef(null);

  const hasInitial = isValidCoordinatePair(Number(initialLatitude), Number(initialLongitude))
    && initialLatitude !== null && initialLongitude !== null && initialLatitude !== '' && initialLongitude !== '';

  const [pinLat, setPinLat] = useState(hasInitial ? Number(initialLatitude) : DEFAULT_CENTER.lat);
  const [pinLng, setPinLng] = useState(hasInitial ? Number(initialLongitude) : DEFAULT_CENTER.lng);
  const [hasPicked, setHasPicked] = useState(hasInitial);
  const [source, setSource] = useState('manual_pin');
  const [mapType, setMapType] = useState('roadmap');
  const [searchQuery, setSearchQuery] = useState(initialSearchQuery);
  const [searching, setSearching] = useState(false);
  const [searchResults, setSearchResults] = useState([]);
  const [geoMessage, setGeoMessage] = useState('');
  const [sdkStatus, setSdkStatus] = useState('loading'); // loading | ready | fallback

  useEffect(() => {
    if (!open) return;
    const validInit = isValidCoordinatePair(Number(initialLatitude), Number(initialLongitude))
      && initialLatitude !== null && initialLongitude !== null && initialLatitude !== '' && initialLongitude !== '';
    setPinLat(validInit ? Number(initialLatitude) : DEFAULT_CENTER.lat);
    setPinLng(validInit ? Number(initialLongitude) : DEFAULT_CENTER.lng);
    setHasPicked(validInit);
    setSource('manual_pin');
    setSearchQuery(initialSearchQuery || '');
    setSearchResults([]);
    setGeoMessage('');
  }, [open, initialLatitude, initialLongitude, initialSearchQuery]);

  // Initialize interactive Google Map when dialog opens
  useEffect(() => {
    if (!open) return;
    if (!mapConfig?.googleMapsEnabled || !mapConfig?.googleMapsApiKey) {
      setSdkStatus('fallback');
      return;
    }
    let cancelled = false;
    setSdkStatus('loading');
    loadGoogleMapsSdk(mapConfig.googleMapsApiKey)
      .then((maps) => {
        if (cancelled || !mapContainerRef.current) return;
        const center = { lat: Number(pinLat) || DEFAULT_CENTER.lat, lng: Number(pinLng) || DEFAULT_CENTER.lng };
        const map = new maps.Map(mapContainerRef.current, {
          center,
          zoom: hasPicked ? 17 : 13,
          mapTypeId: mapType,
          streetViewControl: false,
          fullscreenControl: false,
        });
        const marker = new maps.Marker({
          position: center,
          map,
          draggable: true,
          title: 'Service Access / Parking Location',
        });

        map.addListener('click', (e) => {
          const lat = Number(e.latLng.lat().toFixed(7));
          const lng = Number(e.latLng.lng().toFixed(7));
          marker.setPosition({ lat, lng });
          setPinLat(lat);
          setPinLng(lng);
          setHasPicked(true);
          setSource('manual_pin');
        });

        marker.addListener('dragend', (e) => {
          const lat = Number(e.latLng.lat().toFixed(7));
          const lng = Number(e.latLng.lng().toFixed(7));
          setPinLat(lat);
          setPinLng(lng);
          setHasPicked(true);
          setSource('manual_pin');
        });

        mapInstanceRef.current = map;
        markerInstanceRef.current = marker;
        setSdkStatus('ready');
      })
      .catch(() => {
        if (!cancelled) setSdkStatus('fallback');
      });

    return () => {
      cancelled = true;
      mapInstanceRef.current = null;
      markerInstanceRef.current = null;
    };
  }, [open, mapConfig?.googleMapsEnabled, mapConfig?.googleMapsApiKey]);

  // Sync mapType toggle
  useEffect(() => {
    if (mapInstanceRef.current) {
      mapInstanceRef.current.setMapTypeId(mapType);
    }
  }, [mapType]);

  const moveMarkerTo = (lat, lng, nextSource = 'manual_pin') => {
    const nLat = Number(Number(lat).toFixed(7));
    const nLng = Number(Number(lng).toFixed(7));
    setPinLat(nLat);
    setPinLng(nLng);
    setHasPicked(true);
    setSource(nextSource);
    if (mapInstanceRef.current && markerInstanceRef.current) {
      const pos = { lat: nLat, lng: nLng };
      markerInstanceRef.current.setPosition(pos);
      mapInstanceRef.current.panTo(pos);
      mapInstanceRef.current.setZoom(17);
    }
  };

  const handleSearch = async (e) => {
    e?.preventDefault();
    const q = String(searchQuery || '').trim();
    if (q.length < 2) return;
    setSearching(true);
    setGeoMessage('');
    try {
      const res = await restRequest(`/api/v1/crm/locations/geocode?q=${encodeURIComponent(q)}`);
      const results = Array.isArray(res?.results) ? res.results : [];
      setSearchResults(results);
      if (results.length === 0) {
        setGeoMessage('No matching location found. Try a broader locality or place the pin manually on the map.');
      } else {
        moveMarkerTo(results[0].latitude, results[0].longitude, 'manual_pin');
      }
    } catch {
      setGeoMessage('Location search is unavailable right now. You can click the map directly to place a pin.');
    } finally {
      setSearching(false);
    }
  };

  const handleUseCurrentLocation = () => {
    setGeoMessage('');
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setGeoMessage('Browser geolocation is not supported on this device.');
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        moveMarkerTo(pos.coords.latitude, pos.coords.longitude, 'current_location');
      },
      () => {
        setGeoMessage('Location permission denied or unavailable. Please search or click the map directly.');
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  };

  const handleConfirm = () => {
    const nLat = Number(pinLat);
    const nLng = Number(pinLng);
    if (!isValidCoordinatePair(nLat, nLng)) {
      setGeoMessage('Latitude must be between -90 and +90, and Longitude between -180 and +180.');
      return;
    }
    const cleanLat = Number(nLat.toFixed(7));
    const cleanLng = Number(nLng.toFixed(7));
    onConfirm({
      latitude: cleanLat,
      longitude: cleanLng,
      googleMapsUrl: buildCanonicalMapsUrlClient(cleanLat, cleanLng),
      locationSource: source,
    });
  };

  return (
    <Dialog
      open={open}
      onClose={onCancel}
      title="Select Exact Service Location"
      subtitle="Click on the map or drag the marker to pinpoint the exact service access or parking spot."
      size="xl"
      footer={
        <>
          <Button type="button" variant="secondary" onClick={onCancel}>
            Cancel
          </Button>
          <Button type="button" variant="primary" icon="check" onClick={handleConfirm} disabled={!isValidCoordinatePair(Number(pinLat), Number(pinLng))}>
            Confirm Location
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {/* Search & Geolocation Bar */}
        <div className="flex flex-col sm:flex-row gap-2">
          <div className="flex-1 flex gap-2">
            <input
              type="search"
              placeholder="Search address, society, landmark, or locality..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleSearch();
                }
              }}
              aria-label="Search location on map"
              className="flex-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-indigo-500"
            />
            <Button type="button" variant="secondary" icon="search" loading={searching} onClick={handleSearch}>
              Search
            </Button>
          </div>
          <div className="flex items-center gap-2">
            <Button type="button" variant="tonal" icon="my_location" onClick={handleUseCurrentLocation}>
              My Location
            </Button>
            {sdkStatus === 'ready' && (
              <div className="inline-flex rounded-xl border border-slate-200 overflow-hidden text-xs">
                <button
                  type="button"
                  onClick={() => setMapType('roadmap')}
                  className={`px-2.5 py-2 font-medium cursor-pointer ${mapType === 'roadmap' ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 hover:bg-slate-50'}`}
                >
                  Map
                </button>
                <button
                  type="button"
                  onClick={() => setMapType('satellite')}
                  className={`px-2.5 py-2 font-medium cursor-pointer ${mapType === 'satellite' ? 'bg-slate-900 text-white' : 'bg-white text-slate-700 hover:bg-slate-50'}`}
                >
                  Satellite
                </button>
              </div>
            )}
          </div>
        </div>

        {searchResults.length > 1 && (
          <div className="flex flex-wrap gap-1.5">
            {searchResults.map((r, i) => (
              <button
                key={r.placeId || i}
                type="button"
                onClick={() => moveMarkerTo(r.latitude, r.longitude, 'manual_pin')}
                className="text-left text-xs px-2.5 py-1 rounded-lg border border-slate-200 bg-slate-50 hover:bg-indigo-50 hover:border-indigo-300 text-slate-700 truncate max-w-xs cursor-pointer"
              >
                {r.formattedAddress}
              </button>
            ))}
          </div>
        )}

        {geoMessage && (
          <div role="alert" className="rounded-xl bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">
            {geoMessage}
          </div>
        )}

        {/* Map Canvas or Coordinate Fallback */}
        {sdkStatus !== 'fallback' ? (
          <div className="relative w-full h-[300px] sm:h-[380px] rounded-xl border border-slate-200 overflow-hidden bg-slate-100">
            <div ref={mapContainerRef} className="w-full h-full" />
            {sdkStatus === 'loading' && (
              <div className="absolute inset-0 flex items-center justify-center bg-slate-100/80 text-xs text-slate-600">
                Loading interactive map...
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2 text-xs text-slate-600">
            <p className="font-semibold text-slate-800">Interactive Map Key Not Configured</p>
            <p>You can still enter exact Latitude and Longitude coordinates below or use &ldquo;My Location&rdquo;.</p>
          </div>
        )}

        {/* Coordinate Preview & Manual Fine-Tuning */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
          <Input
            label="Latitude (-90 to +90)"
            type="number"
            step="0.0000001"
            value={pinLat}
            onChange={(e) => {
              setPinLat(e.target.value);
              setHasPicked(true);
              setSource('manual_pin');
            }}
          />
          <Input
            label="Longitude (-180 to +180)"
            type="number"
            step="0.0000001"
            value={pinLng}
            onChange={(e) => {
              setPinLng(e.target.value);
              setHasPicked(true);
              setSource('manual_pin');
            }}
          />
        </div>
      </div>
    </Dialog>
  );
}

/**
 * Shared Google Maps JavaScript API loader for Admin React.
 * Reuses the exact same script tag (`data-cwp-gmaps="true"`) and `window.google.maps`
 * instance used by AddressMapPicker.jsx so the SDK is never loaded twice.
 * Never falls back to OpenStreetMap or another map provider.
 */
let googleMapsPromise = null;

export function loadGoogleMapsSdk(apiKey) {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Google Maps requires a browser environment.'));
  }
  if (window.google && window.google.maps) {
    return Promise.resolve(window.google.maps);
  }
  const cleanKey = String(apiKey || '').trim();
  if (!cleanKey) {
    return Promise.reject(new Error('Google Maps API key is not configured.'));
  }
  if (googleMapsPromise) return googleMapsPromise;

  googleMapsPromise = new Promise((resolve, reject) => {
    const existing = document.querySelector('script[data-cwp-gmaps="true"]');
    if (existing) {
      if (window.google && window.google.maps) {
        resolve(window.google.maps);
        return;
      }
      const onLoad = () => {
        if (window.google && window.google.maps) resolve(window.google.maps);
        else {
          googleMapsPromise = null;
          reject(new Error('Google Maps SDK loaded without google.maps.'));
        }
      };
      const onError = () => {
        googleMapsPromise = null;
        reject(new Error('Failed to load Google Maps JavaScript API.'));
      };
      existing.addEventListener('load', onLoad, { once: true });
      existing.addEventListener('error', onError, { once: true });
      return;
    }

    const script = document.createElement('script');
    script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(cleanKey)}&v=weekly`;
    script.async = true;
    script.defer = true;
    script.dataset.cwpGmaps = 'true';
    script.onload = () => {
      if (window.google && window.google.maps) {
        resolve(window.google.maps);
      } else {
        googleMapsPromise = null;
        reject(new Error('Google Maps SDK loaded without google.maps.'));
      }
    };
    script.onerror = () => {
      googleMapsPromise = null;
      reject(new Error('Failed to load Google Maps JavaScript API. Check network or API key restrictions.'));
    };
    document.head.appendChild(script);
  });

  return googleMapsPromise;
}

(() => {
  'use strict';

  const SERVICE_LABELS = {
    car: 'Car Care',
    solar: 'Solar Care',
    both: 'Both — Car & Solar',
  };

  const state = {
    config: null,
    selectedService: '',
    selectedCity: null,
    cityConfirmedByUser: false,
    selectedLocalityId: null,
    citySuggestions: [],
    cityEdited: false,
    citySearchVersion: 0,
    localitySearchVersion: 0,
    activeLocalityIndex: -1,
    activeCityIndex: -1,
    localitySuggestions: [],
    lastToastCityId: null,
    toastTimer: null,
    turnstileToken: '',
    turnstileWidgetId: null,
    idempotencyKey: generateIdempotencyKey(),
    submitting: false,
    step: 1,
    campaign: extractCampaignParams(),
    map: {
      loaded: false,
      instance: null,
      marker: null,
      pendingPin: null,
      confirmedPin: null,
      detectedCity: null,
      gpsRequest: 0,
      gpsBusy: false,
      operation: 0,
      searchVersion: 0,
      busy: false,
    },
  };

  function $(id) {
    return document.getElementById(id);
  }

  function generateIdempotencyKey() {
    if (window.crypto && typeof window.crypto.randomUUID === 'function') {
      return `enq_${window.crypto.randomUUID()}`;
    }
    return `enq_${Date.now()}_${Math.random().toString(36).slice(2, 12)}`;
  }

  function extractCampaignParams() {
    const params = new URLSearchParams(window.location.search || '');
    const keys = ['utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content', 'ref'];
    const out = {};
    for (const k of keys) {
      const val = params.get(k);
      if (val && val.trim()) out[k] = val.trim().slice(0, 120);
    }
    const pre = (params.get('service') || '').trim().toLowerCase();
    if (pre === 'car' || pre === 'solar' || pre === 'both') {
      out.preselectedService = pre;
    }
    out.sourcePage = window.location.pathname || '/book';
    return out;
  }

  function normalizePhoneDigits(raw) {
    let digits = String(raw || '').replace(/\D/g, '');
    if (digits.length === 14 && digits.startsWith('0091')) digits = digits.slice(4);
    else if (digits.length === 13 && digits.startsWith('091')) digits = digits.slice(3);
    else if (digits.length === 12 && digits.startsWith('91')) digits = digits.slice(2);
    else if (digits.length === 11 && digits.startsWith('0')) digits = digits.slice(1);
    return digits;
  }

  function isValidIndianMobile(raw) {
    return /^[6-9][0-9]{9}$/.test(normalizePhoneDigits(raw));
  }

  async function fetchJsonWithTimeout(url, options = {}, timeoutMs = 15000) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetch(url, { ...options, signal: controller.signal });
      if (!response.ok) throw new Error('Request failed');
      return await response.json();
    } finally { clearTimeout(timer); }
  }

  function debounce(fn, delayMs) {
    let timer = null;
    return (...args) => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => fn(...args), delayMs);
    };
  }

  function setFieldError(elId, inputEl, msg) {
    const errEl = $(elId);
    if (errEl) {
      errEl.textContent = msg || '';
      errEl.hidden = !msg;
    }
    if (inputEl) {
      if (msg) inputEl.setAttribute('aria-invalid', 'true');
      else inputEl.removeAttribute('aria-invalid');
    }
  }

  function showBannerError(msg) {
    const banner = $('formErrorBanner');
    if (!banner) return;
    banner.textContent = msg || '';
    banner.hidden = !msg;
    if (msg) { banner.focus({ preventScroll: true }); banner.scrollIntoView({ block: 'nearest' }); }
  }

  function showComingSoonToast(cityName) {
    if (!cityName) return;
    const region = $('enqToastRegion');
    if (!region) return;
    if (state.toastTimer) {
      clearTimeout(state.toastTimer);
      state.toastTimer = null;
    }
    region.replaceChildren();

    const toast = document.createElement('div');
    toast.className = 'enq-toast';

    const copy = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = `Coming soon to ${cityName}!`;
    const body = document.createElement('span');
    body.textContent = `We are not currently operating in ${cityName}, but you can still submit your enquiry and register your interest.`;
    copy.appendChild(title);
    copy.appendChild(body);

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'enq-toast-close';
    closeBtn.setAttribute('aria-label', 'Dismiss notification');
    closeBtn.textContent = '×';
    closeBtn.addEventListener('click', () => {
      toast.remove();
      if (state.toastTimer) clearTimeout(state.toastTimer);
    });

    toast.appendChild(copy);
    toast.appendChild(closeBtn);
    region.appendChild(toast);

    state.toastTimer = setTimeout(() => {
      toast.remove();
      state.toastTimer = null;
    }, 6000);
  }

  function evaluateClientCoverage(city, serviceChoice) {
    if (!city) return 'unknown';
    const cov = city.coverage || { car: false, solar: false };
    const carOk = Boolean(cov.car);
    const solarOk = Boolean(cov.solar);
    if (!serviceChoice) return (carOk || solarOk) ? 'operational' : 'expansion_interest';
    if (serviceChoice === 'car') return carOk ? 'operational' : 'expansion_interest';
    if (serviceChoice === 'solar') return solarOk ? 'operational' : 'expansion_interest';
    if (serviceChoice === 'both') {
      if (carOk && solarOk) return 'operational';
      if (carOk || solarOk) return 'partial';
      return 'expansion_interest';
    }
    return 'unknown';
  }

  function updateCoverageUi({ triggerToast = false } = {}) {
    const statusEl = $('enqCityStatus');
    const submitBtn = $('enqSubmitBtn');
    const city = state.selectedCity;
    const covStatus = evaluateClientCoverage(city, state.selectedService);

    if (statusEl) {
      statusEl.className = 'enq-coverage-note';
      if (!city) {
        statusEl.textContent = '';
        statusEl.hidden = true;
      } else if (covStatus === 'operational') {
        statusEl.classList.add('is-live');
        statusEl.textContent = `We currently serve ${city.name}.`;
        statusEl.hidden = false;
      } else if (covStatus === 'partial') {
        const cov = city.coverage || {};
        const liveLabel = cov.car ? 'Car Care' : 'Solar Care';
        const soonLabel = cov.car ? 'Solar Care' : 'Car Care';
        statusEl.classList.add('is-partial');
        statusEl.textContent = `${liveLabel} is available in ${city.name}. ${soonLabel} is coming soon — you can still submit your enquiry.`;
        statusEl.hidden = false;
      } else {
        statusEl.classList.add('is-soon');
        statusEl.textContent = `Coming soon to ${city.name}. You can still submit your enquiry to register your interest.`;
        statusEl.hidden = false;
        if (triggerToast && state.lastToastCityId !== city.cityId) {
          state.lastToastCityId = city.cityId;
          showComingSoonToast(city.name);
        }
      }
    }

    if (submitBtn && !state.submitting) {
      submitBtn.textContent = covStatus === 'expansion_interest'
        ? 'Register Your Interest'
        : 'Submit Service Enquiry';
    }
  }

  function selectService(serviceVal) {
    state.selectedService = serviceVal;
    document.querySelectorAll('.enq-service-card').forEach((card) => {
      const val = card.getAttribute('data-service');
      const input = card.querySelector('input[type="radio"]');
      const active = val === serviceVal;
      card.classList.toggle('is-selected', active);
      if (input) input.checked = active;
    });

    const showCar = serviceVal === 'car' || serviceVal === 'both';
    const showSolar = serviceVal === 'solar' || serviceVal === 'both';
    const carSec = $('carFieldsSection');
    const solarSec = $('solarFieldsSection');
    if (carSec) carSec.hidden = !showCar;
    if (solarSec) solarSec.hidden = !showSolar;

    setFieldError('errServiceChoice', null, '');
    updateCoverageUi({ triggerToast: false });
  }

  function updateSeaterPills(val) {
    document.querySelectorAll('.enq-pill').forEach((pill) => {
      const input = pill.querySelector('input[type="radio"]');
      const selected = Boolean(input && input.value === val);
      pill.classList.toggle('is-selected', selected);
      if (input) input.checked = selected;
    });
  }

  function applyCitySelection(city, { confirmedByUser = true, triggerToast = true } = {}) {
    const prevCityId = state.selectedCity ? state.selectedCity.cityId : null;
    state.citySearchVersion += 1;
    state.localitySearchVersion += 1;
    if (confirmedByUser) state.cityEdited = true;
    state.selectedCity = city;
    state.cityConfirmedByUser = Boolean(city && confirmedByUser);

    const cityInput = $('enqCityInput');
    const clearBtn = $('enqCityClearBtn');
    if (cityInput) cityInput.value = city ? city.displayLabel : '';
    if (clearBtn) clearBtn.hidden = !city && !(cityInput && cityInput.value);

    // If city changed, clear incompatible locality ID (keep user-entered address line!)
    if (prevCityId !== (city ? city.cityId : null)) {
      state.selectedLocalityId = null;
      state.localitySuggestions = [];
      closeListbox('enqLocalityListbox', 'enqLocalityInput');
      if (state.map.confirmedPin && state.map.detectedCity && city && state.map.detectedCity.cityId !== city.cityId) {
        updateMapFeedback('Your selected city changed. Please confirm or update the map pin if needed.');
      }
      if (city && evaluateClientCoverage(city, state.selectedService) === 'operational') {
        state.lastToastCityId = null;
      }
    }

    setFieldError('errCity', cityInput, '');
    closeListbox('enqCityListbox', 'enqCityInput');
    updateCoverageUi({ triggerToast });
  }

  function clearCity() {
    state.cityEdited = true;
    state.citySearchVersion += 1;
    state.localitySearchVersion += 1;
    state.selectedCity = null;
    state.cityConfirmedByUser = false;
    state.selectedLocalityId = null;
    state.lastToastCityId = null;
    const cityInput = $('enqCityInput');
    const clearBtn = $('enqCityClearBtn');
    if (cityInput) cityInput.value = '';
    if (clearBtn) clearBtn.hidden = true;
    closeListbox('enqCityListbox', 'enqCityInput');
    closeListbox('enqLocalityListbox', 'enqLocalityInput');
    setFieldError('errCity', cityInput, '');
    updateCoverageUi({ triggerToast: false });
  }

  function closeListbox(listId, inputId) {
    const list = $(listId);
    const input = $(inputId);
    if (list) list.hidden = true;
    if (input) {
      input.setAttribute('aria-expanded', 'false');
      input.setAttribute('aria-activedescendant', '');
    }
    if (listId === 'enqCityListbox') state.activeCityIndex = -1;
    if (listId === 'enqLocalityListbox') state.activeLocalityIndex = -1;
  }

  function renderCitySuggestions(cities, messageText = '') {
    const list = $('enqCityListbox');
    const input = $('enqCityInput');
    if (!list || !input) return;
    list.replaceChildren();
    state.citySuggestions = cities;
    state.activeCityIndex = -1;

    if (messageText) {
      const li = document.createElement('li');
      li.className = 'enq-listbox-empty';
      li.textContent = messageText;
      list.appendChild(li);
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      return;
    }

    if (!cities.length) {
      const li = document.createElement('li');
      li.className = 'enq-listbox-empty';
      li.textContent = 'No matching city found. You can clear this field and still submit.';
      list.appendChild(li);
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
      return;
    }

    cities.forEach((city, idx) => {
      const li = document.createElement('li');
      li.id = `enq-city-opt-${idx}`;
      li.role = 'option';
      li.className = 'enq-listbox-item';
      li.setAttribute('aria-selected', 'false');

      const left = document.createElement('div');
      const nameSpan = document.createElement('span');
      nameSpan.className = 'enq-listbox-city';
      nameSpan.textContent = city.name;
      const stateSpan = document.createElement('span');
      stateSpan.className = 'enq-listbox-state';
      stateSpan.textContent = `, ${city.state}`;
      left.appendChild(nameSpan);
      left.appendChild(stateSpan);

      const badge = document.createElement('span');
      const isLive = Boolean(city.coverage && (city.coverage.car || city.coverage.solar));
      badge.className = `enq-listbox-badge ${isLive ? 'enq-listbox-badge-live' : 'enq-listbox-badge-soon'}`;
      badge.textContent = isLive ? 'Serving now' : 'Coming soon';

      li.appendChild(left);
      li.appendChild(badge);

      li.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        applyCitySelection(city, { confirmedByUser: true, triggerToast: true });
      });

      list.appendChild(li);
    });

    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  }

  const searchCitiesDebounced = debounce(async (queryText, version) => {
    const current = () => version === state.citySearchVersion && state.step === 2 && document.activeElement === $('enqCityInput');
    if (!current()) return;
    const q = String(queryText || '').trim();
    if (q.length < 3) {
      closeListbox('enqCityListbox', 'enqCityInput');
      return;
    }
    renderCitySuggestions([], 'Searching cities...');
    try {
      const res = await fetch(`/api/v1/public-enquiry/cities?q=${encodeURIComponent(q)}`);
      if (!current()) return;
      if (!res.ok) {
        renderCitySuggestions([], res.status === 429 ? 'Too many searches. Please wait a moment.' : 'Unable to search cities right now.');
        return;
      }
      const json = await res.json();
      const cities = Array.isArray(json?.data?.cities) ? json.data.cities : [];
      if (current()) renderCitySuggestions(cities);
    } catch {
      if (current()) renderCitySuggestions([], 'Network error loading cities.');
    }
  }, 300);

  const searchLocalitiesDebounced = debounce(async (queryText, version) => {
    const current = () => version === state.localitySearchVersion && state.step === 2 && document.activeElement === $('enqLocalityInput');
    if (!current()) return;
    if (!state.selectedCity) {
      closeListbox('enqLocalityListbox', 'enqLocalityInput');
      return;
    }
    const q = String(queryText || '').trim();
    if (q.length < 2) {
      closeListbox('enqLocalityListbox', 'enqLocalityInput');
      return;
    }
    try {
      const res = await fetch(`/api/v1/public-enquiry/localities?cityId=${encodeURIComponent(state.selectedCity.cityId)}&q=${encodeURIComponent(q)}`);
      if (!res.ok) return;
      const json = await res.json();
      if (!current()) return;
      const localities = Array.isArray(json?.data?.localities) ? json.data.localities : [];
      const list = $('enqLocalityListbox');
      const input = $('enqLocalityInput');
      if (!list || !input || !localities.length) {
        closeListbox('enqLocalityListbox', 'enqLocalityInput');
        return;
      }
      state.localitySuggestions = localities;
      state.activeLocalityIndex = -1;
      list.replaceChildren();
      localities.forEach((loc, idx) => {
        const li = document.createElement('li');
        li.id = `enq-loc-opt-${idx}`;
        li.role = 'option';
        li.className = 'enq-listbox-item';
        li.textContent = loc.name;
        li.setAttribute('aria-selected', 'false');
        li.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          state.localitySearchVersion += 1;
          input.value = loc.name;
          state.selectedLocalityId = loc.localityId || null;
          closeListbox('enqLocalityListbox', 'enqLocalityInput');
        });
        list.appendChild(li);
      });
      list.hidden = false;
      input.setAttribute('aria-expanded', 'true');
    } catch {
      if (current()) closeListbox('enqLocalityListbox', 'enqLocalityInput');
    }
  }, 280);

  /* ========================================================================
     Lazy Interactive Map Picker (Google Maps JS API)
     ======================================================================== */
  function updateMapFeedback(msg) {
    const el = $('enqMapFeedback');
    if (!el) return;
    el.textContent = msg || '';
    el.hidden = !msg;
  }

  function loadGoogleMapsSdk(apiKey) {
    if (window.google && window.google.maps) {
      return Promise.resolve(window.google.maps);
    }
    return new Promise((resolve, reject) => {
      const existing = document.querySelector('script[data-cwp-book-gmaps="true"]');
      if (existing) {
        const timeout = setTimeout(() => reject(new Error('Map load timed out')), 15000);
        existing.addEventListener('load', () => { clearTimeout(timeout); if (window.google?.maps) resolve(window.google.maps); else reject(new Error('Maps SDK missing')); }, { once: true });
        existing.addEventListener('error', () => { clearTimeout(timeout); reject(new Error('Map load failed')); }, { once: true });
        return;
      }
      const script = document.createElement('script');
      const timeout = setTimeout(() => { script.remove(); reject(new Error('Maps SDK timed out')); }, 15000);
      script.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(apiKey)}&v=weekly`;
      script.async = true;
      script.defer = true;
      script.dataset.cwpBookGmaps = 'true';
      script.onload = () => {
        clearTimeout(timeout);
        if (window.google && window.google.maps) resolve(window.google.maps);
        else { script.remove(); reject(new Error('Maps SDK missing')); }
      };
      script.onerror = () => { clearTimeout(timeout); script.remove(); reject(new Error('Maps SDK failed to load')); };
      document.head.appendChild(script);
    });
  }

  async function ensureMapInitialized(centerLat, centerLng) {
    const panel = $('enqMapPanel');
    const canvas = $('enqMapCanvas');
    const fallback = $('enqMapFallback');
    if (panel) panel.hidden = false;

    const apiKey = state.config?.maps?.apiKey;
    if (!apiKey) {
      if (canvas) canvas.hidden = true;
      if (fallback) fallback.hidden = false;
      return false;
    }

    try {
      const gmaps = await loadGoogleMapsSdk(apiKey);
      if (canvas) canvas.hidden = false;
      if (fallback) fallback.hidden = true;

      const lat = Number.isFinite(centerLat) ? centerLat : (state.selectedCity?.lat || 25.3176);
      const lng = Number.isFinite(centerLng) ? centerLng : (state.selectedCity?.lng || 82.9739);

      if (!state.map.instance) {
        state.map.instance = new gmaps.Map(canvas, {
          center: { lat, lng },
          zoom: 14,
          mapTypeControl: false,
          streetViewControl: false,
          fullscreenControl: false,
        });
        state.map.marker = new gmaps.Marker({
          position: { lat, lng },
          map: state.map.instance,
          draggable: true,
        });
        state.map.marker.addListener('dragend', (ev) => {
          if (ev?.latLng) {
            cancelGpsRequest();
            updateMapFeedback('');
            setPendingPin(ev.latLng.lat(), ev.latLng.lng(), null, 'manual_pin');
          }
        });
        state.map.instance.addListener('click', (ev) => {
          if (ev?.latLng) {
            state.map.marker.setPosition(ev.latLng);
            cancelGpsRequest();
            updateMapFeedback('');
            setPendingPin(ev.latLng.lat(), ev.latLng.lng(), null, 'manual_pin');
          }
        });
        state.map.loaded = true;
      } else {
        state.map.instance.setCenter({ lat, lng });
        state.map.instance.setZoom(15);
        state.map.marker.setPosition({ lat, lng });
      }
      return true;
    } catch {
      if (canvas) canvas.hidden = true;
      if (fallback) fallback.hidden = false;
      return false;
    }
  }

  async function setPendingPin(lat, lng, accuracyM, source) {
    const cleanLat = Number(Number(lat).toFixed(7));
    const cleanLng = Number(Number(lng).toFixed(7));
    state.map.pendingPin = {
      latitude: cleanLat,
      longitude: cleanLng,
      locationAccuracyM: accuracyM != null ? Number(accuracyM) : null,
      locationSource: source || 'manual_pin',
      formattedAddress: '',
      locality: '',
      resolving: true,
    };

    const requestedPin = state.map.pendingPin;
    state.map.detectedCity = null;
    const detectedEl = $('enqMapDetectedAddress');
    const mismatchBox = $('enqCityMismatchBox');
    if (detectedEl) detectedEl.textContent = `Looking up address for (${cleanLat.toFixed(5)}, ${cleanLng.toFixed(5)})...`;
    if (mismatchBox) mismatchBox.hidden = true;

    try {
      const json = await fetchJsonWithTimeout(`/api/v1/public-enquiry/reverse-geocode?lat=${encodeURIComponent(cleanLat)}&lng=${encodeURIComponent(cleanLng)}`);
      const info = json?.data?.result;
      if (state.map.pendingPin !== requestedPin) return;
      if (info) {
        state.map.pendingPin.formattedAddress = info.formattedAddress || '';
        state.map.pendingPin.locality = info.locality || '';
        state.map.detectedCity = info.matchedCity || null;
        if (detectedEl) {
          detectedEl.textContent = info.formattedAddress
            ? `Selected pin: ${info.formattedAddress}`
            : `Selected coordinates: ${cleanLat.toFixed(5)}, ${cleanLng.toFixed(5)}`;
        }
        // If user manually selected a city and GPS city differs, ask — never silently overwrite!
        if (info.matchedCity && state.selectedCity && state.cityConfirmedByUser && info.matchedCity.cityId !== state.selectedCity.cityId) {
          const textEl = $('enqCityMismatchText');
          if (textEl) {
            textEl.textContent = `The map pin appears to be in ${info.matchedCity.name}, ${info.matchedCity.state}, which differs from your selected city (${state.selectedCity.name}). Which city is your service address in?`;
          }
          if (mismatchBox) mismatchBox.hidden = false;
        }
      } else if (detectedEl) {
        detectedEl.textContent = `Selected coordinates: ${cleanLat.toFixed(5)}, ${cleanLng.toFixed(5)}`;
      }
    } catch {
      if (state.map.pendingPin !== requestedPin) return;
      if (detectedEl) detectedEl.textContent = `Selected coordinates: ${cleanLat.toFixed(5)}, ${cleanLng.toFixed(5)}`;
    } finally { requestedPin.resolving = false; }
  }

  function confirmPendingPin() {
    if (state.map.gpsBusy || state.map.busy) return;
    if (state.map.pendingPin?.resolving) { updateMapFeedback('Please wait for the address lookup or skip the map location.'); return; }
    if (!$('enqCityMismatchBox').hidden) {
      updateMapFeedback('Please choose which city to keep before confirming the location.');
      return;
    }
    clearGpsHelp();
    if (!state.map.pendingPin) {
      $('enqMapPanel').hidden = true;
      return;
    }
    state.map.confirmedPin = { ...state.map.pendingPin };
    const label = $('enqLocationSummaryLabel');
    const removeBtn = $('enqRemovePinBtn');
    const openBtn = $('enqOpenMapBtn');
    if (label) {
      label.textContent = state.map.confirmedPin.formattedAddress
        || `Pinned location (${state.map.confirmedPin.latitude.toFixed(5)}, ${state.map.confirmedPin.longitude.toFixed(5)})`;
    }
    if (removeBtn) removeBtn.hidden = false;
    if (openBtn) openBtn.textContent = 'Change Location';

    const locInput = $('enqLocalityInput');
    if (locInput && !locInput.value.trim() && state.map.confirmedPin.locality) {
      locInput.value = state.map.confirmedPin.locality;
    }
    state.map.searchVersion += 1;
    $('enqMapPanel').hidden = true;
    updateMapFeedback('Exact map pin saved. You can change or remove it anytime.');
  }

  function removeConfirmedPin() {
    cancelGpsRequest();
    state.map.operation += 1;
    state.map.searchVersion += 1;
    state.map.busy = false;
    state.map.confirmedPin = null;
    state.map.pendingPin = null;
    state.map.detectedCity = null;
    $('enqMapPanel').hidden = true;
    $('enqCityMismatchBox').hidden = true;
    $('enqMapDetectedAddress').textContent = '';
    const label = $('enqLocationSummaryLabel');
    const removeBtn = $('enqRemovePinBtn');
    const openBtn = $('enqOpenMapBtn');
    if (label) label.textContent = 'No map pin selected. You can skip this step.';
    if (removeBtn) removeBtn.hidden = true;
    if (openBtn) openBtn.textContent = 'Select on Map';
    updateMapFeedback('');
  }

  async function runMapSearch() {
    const input = $('enqMapSearchInput');
    const box = $('enqMapSearchResults');
    const q = (input?.value || '').trim();
    if (!box || q.length < 3) return;
    const version = ++state.map.searchVersion;
    const current = () => version === state.map.searchVersion && state.step === 2 && !$('enqMapPanel').hidden;
    box.replaceChildren();
    box.hidden = false;
    const loading = document.createElement('div');
    loading.className = 'enq-listbox-empty';
    loading.textContent = 'Searching address...';
    box.appendChild(loading);
    try {
      const res = await fetch(`/api/v1/public-enquiry/geocode?q=${encodeURIComponent(q)}`);
      const json = await res.json();
      if (!current()) return;
      const results = Array.isArray(json?.data?.results) ? json.data.results : [];
      box.replaceChildren();
      if (!results.length) {
        const empty = document.createElement('div');
        empty.className = 'enq-listbox-empty';
        empty.textContent = 'No matching address found.';
        box.appendChild(empty);
        return;
      }
      results.forEach((r) => {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'enq-map-result-btn';
        btn.textContent = r.formattedAddress;
        btn.addEventListener('click', async () => {
          if (state.map.busy) return;
          const operation = ++state.map.operation;
          state.map.busy = true;
          box.hidden = true;
          cancelGpsRequest();
          updateMapFeedback('');
          try {
            await ensureMapInitialized(r.latitude, r.longitude);
            if (operation !== state.map.operation) return;
            await setPendingPin(r.latitude, r.longitude, null, 'search_select');
          } finally { if (operation === state.map.operation) state.map.busy = false; }
        });
        box.appendChild(btn);
      });
    } catch {
      if (!current()) return;
      box.replaceChildren();
      const err = document.createElement('div');
      err.className = 'enq-listbox-empty';
      err.textContent = 'Address search unavailable right now.';
      box.appendChild(err);
    }
  }

  function setGpsBusy(busy) {
    state.map.gpsBusy = busy;
    for (const id of ['enqUseGpsBtn', 'enqRecenterMapBtn', 'enqRetryGpsBtn', 'enqConfirmPinBtn']) {
      const btn = $(id);
      if (btn) btn.disabled = busy;
    }
  }

  function clearGpsHelp() {
    const help = $('enqGpsHelp');
    if (help) help.hidden = true;
  }

  function cancelGpsRequest() {
    state.map.gpsRequest += 1;
    setGpsBusy(false);
    clearGpsHelp();
  }

  function showGpsHelp(message) {
    updateMapFeedback(message);
    const help = $('enqGpsHelp');
    if (help) help.hidden = false;
  }

  function requestCurrentGps() {
    if (state.map.gpsBusy || state.map.busy) return;
    clearGpsHelp();
    if (!navigator.geolocation || window.isSecureContext === false) {
      updateMapFeedback('Location is unavailable in this browser. Open this page in a secure browser, or choose a pin or enter your address manually.');
      return;
    }
    const request = ++state.map.gpsRequest;
    setGpsBusy(true);
    updateMapFeedback('Requesting your current location. Allow location access if your browser asks.');
    const fail = (error) => {
      if (request !== state.map.gpsRequest) return;
      setGpsBusy(false);
      const message = error?.code === 1
        ? 'Location permission is blocked. Enable device Location and allow location access for this website in your browser settings, then tap Try Again.'
        : error?.code === 3
          ? 'Location took too long. Turn on device Location (GPS), enable precise location if available, and tap Try Again.'
          : 'Current location is unavailable. Turn on device Location (GPS), allow browser location access, and tap Try Again.';
      showGpsHelp(message);
    };
    try {
      navigator.geolocation.getCurrentPosition(
        async (pos) => {
          if (request !== state.map.gpsRequest) return;
          const lat = pos.coords.latitude;
          const lng = pos.coords.longitude;
          const acc = pos.coords.accuracy;
          try {
            const available = await ensureMapInitialized(lat, lng);
            if (request !== state.map.gpsRequest) return;
            await setPendingPin(lat, lng, acc, 'current_location');
            if (request !== state.map.gpsRequest) return;
            updateMapFeedback(available
              ? 'Current location detected. Check the pin and confirm your service location.'
              : 'Current coordinates detected. You can confirm them even though the interactive map is unavailable.');
          } catch {
            fail({ code: 2 });
          } finally {
            if (request === state.map.gpsRequest) setGpsBusy(false);
          }
        },
        fail,
        { enableHighAccuracy: true, timeout: 20000, maximumAge: 0 }
      );
    } catch {
      fail({ code: 2 });
    }
  }

  /* ========================================================================
     Turnstile Loading (only when configured)
     ======================================================================== */
  function initTurnstile(siteKey) {
    if (!siteKey || state.step !== 2) return;
    const container = $('turnstileWidget');
    if (!container) return;
    container.hidden = false;

    const renderWidget = () => {
      if (state.step !== 2 || !window.turnstile || state.turnstileWidgetId !== null) return;
      state.turnstileWidgetId = window.turnstile.render(container, {
        sitekey: siteKey,
        theme: 'light',
        size: 'flexible',
        action: 'public_service_enquiry',
        callback: (token) => { state.turnstileToken = token || ''; },
        'expired-callback': () => { state.turnstileToken = ''; },
        'error-callback': () => { state.turnstileToken = ''; },
      });
    };

    if (window.turnstile) {
      renderWidget();
      return;
    }
    if (document.querySelector('script[data-enq-turnstile]')) return;
    const script = document.createElement('script');
    script.dataset.enqTurnstile = 'true';
    script.onerror = () => { script.remove(); $('enqSubmitStatus').textContent = 'Security verification could not load. Please retry.'; };
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';
    script.async = true;
    script.defer = true;
    script.onload = renderWidget;
    document.head.appendChild(script);
  }

  async function refreshConfig() {
    try {
      const json = await fetchJsonWithTimeout('/api/v1/public-enquiry/config', { cache: 'no-store' });
      const cfg = json?.data || null;
      if (!cfg) return;
      state.config = cfg;

      // Apply admin-configured branding logo
      const logo = $('enqBrandLogo');
      if (logo && cfg.branding?.headerLogo) {
        logo.src = cfg.branding.headerLogo;
      }

      // Header phone link
      const phoneLink = $('enqHeaderPhone');
      if (phoneLink && cfg.contact?.phone) {
        phoneLink.href = `tel:${cfg.contact.phone}`;
        const textSpan = phoneLink.querySelector('.enq-header-phone-text');
        if (textSpan) textSpan.textContent = cfg.contact.phone;
      }

      // Pre-fill editable default city (NOT marked as user-confirmed!)
      if (cfg.defaultCity && !state.selectedCity && !state.cityEdited && !$('enqCityInput')?.value.trim()) {
        applyCitySelection(cfg.defaultCity, { confirmedByUser: false, triggerToast: false });
      }

      // Anti-bot configuration
      if (cfg.security?.turnstileSiteKey) {
        initTurnstile(cfg.security.turnstileSiteKey);
      } else if (cfg.security?.challengeToken) {
        state.turnstileToken = cfg.security.challengeToken;
      }
    } catch {
      // Keep page usable even if config request hiccups
    }
  }

  /* ========================================================================
     Form Validation & Submission
     ======================================================================== */
  function showStep(step, { focus = true } = {}) {
    state.step = Math.max(1, Math.min(2, step));
    if (state.step !== 2) {
      state.citySearchVersion += 1;
      state.localitySearchVersion += 1;
      closeListbox('enqCityListbox', 'enqCityInput');
      closeListbox('enqLocalityListbox', 'enqLocalityInput');
      cancelGpsRequest();
      state.map.operation += 1;
      state.map.searchVersion += 1;
      state.map.busy = false;
    }
    document.querySelectorAll('[data-enq-step]').forEach(el => {
      el.hidden = Number(el.dataset.enqStep) !== state.step;
    });
    document.querySelectorAll('[data-enq-progress]').forEach(el => {
      const n = Number(el.dataset.enqProgress);
      el.classList.toggle('is-complete', n < state.step);
      if (n === state.step) el.setAttribute('aria-current', 'step');
      else el.removeAttribute('aria-current');
    });
    $('enqJourney').hidden = false;
    $('enqStepNav').hidden = false;
    $('enqBackBtn').hidden = state.step === 1;
    $('enqNextBtn').hidden = state.step === 2;
    $('enqStepStatus').textContent = 'Step ' + state.step + ' of 2: ' + ['Service and contact', 'Location and submit'][state.step - 1];
    if (focus) {
      const legend = document.querySelector('[data-enq-step="' + state.step + '"] legend');
      if (legend) {
        legend.setAttribute('tabindex', '-1');
        legend.focus({ preventScroll: true });
        legend.scrollIntoView({ block: 'start' });
      }
    }
    if (state.step === 2 && state.config?.security?.turnstileSiteKey) {
      initTurnstile(state.config.security.turnstileSiteKey);
    }
  }

  function validateForm(onlyStep = null) {
    let valid = true;
    let firstInvalid = null;
    showBannerError('');

    if (onlyStep === null || onlyStep === 1) {
      if (!state.selectedService || !['car', 'solar', 'both'].includes(state.selectedService)) {
        setFieldError('errServiceChoice', null, 'Please select Car Care, Solar Care, or Both.');
        valid = false;
        firstInvalid = firstInvalid || document.querySelector('input[name="serviceChoice"]');
      } else {
        setFieldError('errServiceChoice', null, '');
      }
      // Optional Solar numeric validation only when shown & non-empty
      const wantsSolar = state.selectedService === 'solar' || state.selectedService === 'both';
      const panelEl = $('enqPanelCount');
      const kwEl = $('enqKwLoad');
      setFieldError('errPanelCount', panelEl, '');
      setFieldError('errKwLoad', kwEl, '');
      if (wantsSolar) {
        const pRaw = (panelEl?.value || '').trim();
        if (pRaw !== '' || panelEl?.validity.badInput) {
          const pNum = Number(pRaw);
          if (!Number.isInteger(pNum) || pNum < 1 || pNum > 100000 || panelEl.validity.badInput) {
            setFieldError('errPanelCount', panelEl, 'Enter a whole number of panels from 1 to 100,000.');
            valid = false;
            firstInvalid = firstInvalid || panelEl;
          }
        }
        const kRaw = (kwEl?.value || '').trim();
        if (kRaw !== '' || kwEl?.validity.badInput) {
          const kNum = Number(kRaw);
          if (!Number.isFinite(kNum) || kNum < 0.1 || kNum > 100000 || kwEl.validity.badInput) {
            setFieldError('errKwLoad', kwEl, 'Enter a capacity from 0.1 to 100,000 kW.');
            valid = false;
            firstInvalid = firstInvalid || kwEl;
          }
        }
      }

      const nameEl = $('enqName');
      const nameVal = (nameEl?.value || '').trim();
      if (!nameVal || nameVal.length < 2) {
        setFieldError('errName', nameEl, 'Please enter your full name (at least 2 characters).');
        valid = false;
        firstInvalid = firstInvalid || nameEl;
      } else {
        setFieldError('errName', nameEl, '');
      }

      const phoneEl = $('enqPhone');
      const phoneRaw = (phoneEl?.value || '').trim();
      if (!phoneRaw || !isValidIndianMobile(phoneRaw)) {
        setFieldError('errPhone', phoneEl, 'Please enter a valid 10-digit Indian mobile number.');
        valid = false;
        firstInvalid = firstInvalid || phoneEl;
      } else {
        setFieldError('errPhone', phoneEl, '');
      }
    }
    if (onlyStep === null || onlyStep === 2) {
      const emailEl = $('enqEmail');
      const emailVal = (emailEl?.value || '').trim();
      if (emailVal && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(emailVal)) {
        setFieldError('errEmail', emailEl, 'Please enter a valid email address.');
        valid = false;
        firstInvalid = firstInvalid || emailEl;
      } else {
        setFieldError('errEmail', emailEl, '');
      }

      // Reject unrecognised typed city text instead of saving garbage
      const cityInput = $('enqCityInput');
      const cityText = (cityInput?.value || '').trim();
      if (cityText && (!state.selectedCity || cityText !== state.selectedCity.displayLabel)) {
        setFieldError('errCity', cityInput, 'Please pick a city from the suggestions or clear the city field.');
        valid = false;
        firstInvalid = firstInvalid || cityInput;
      } else {
        setFieldError('errCity', cityInput, '');
      }
    }
    if (firstInvalid && typeof firstInvalid.focus === 'function') {
      const step = Number(firstInvalid.closest('[data-enq-step]')?.dataset.enqStep);
      if (step && step !== state.step) showStep(step, { focus: false });
      firstInvalid.focus({ preventScroll: true });
      firstInvalid.scrollIntoView({ block: 'center' });
    }
    return valid;
  }

  function buildPayload() {
    const svc = state.selectedService;
    const wantsCar = svc === 'car' || svc === 'both';
    const wantsSolar = svc === 'solar' || svc === 'both';

    const checkedSeater = document.querySelector('input[name="seaterType"]:checked');
    const pRaw = ($('enqPanelCount')?.value || '').trim();
    const kRaw = ($('enqKwLoad')?.value || '').trim();
    const pin = state.map.confirmedPin;

    const leadSource = ($('enqLeadSource')?.value || '').trim().toLowerCase() || null;
    const otherSourceName = leadSource === 'other'
      ? (($('enqOtherSourceName')?.value || '').trim().slice(0, 120) || null)
      : null;

    const payload = {
      serviceChoice: svc,
      name: ($('enqName')?.value || '').trim(),
      phone: normalizePhoneDigits($('enqPhone')?.value || ''),
      email: ($('enqEmail')?.value || '').trim() || null,
      cityId: state.selectedCity ? state.selectedCity.cityId : null,
      cityConfirmedByUser: Boolean(state.selectedCity && state.cityConfirmedByUser),
      locality: ($('enqLocalityInput')?.value || '').trim() || null,
      localityId: state.selectedLocalityId || null,
      addressLine: ($('enqAddressLine')?.value || '').trim() || null,
      latitude: pin ? pin.latitude : null,
      longitude: pin ? pin.longitude : null,
      locationAccuracyM: pin ? pin.locationAccuracyM : null,
      locationSource: pin ? pin.locationSource : null,
      leadSource,
      otherSourceName,
      notes: ($('enqNotes')?.value || '').trim() || null,
      website: ($('enqWebsite')?.value || '').trim(),
      idempotencyKey: state.idempotencyKey,
      turnstileToken: state.turnstileToken || '',
      campaignAttribution: state.campaign,
    };

    if (wantsCar) {
      payload.seaterType = checkedSeater ? checkedSeater.value : null;
      payload.registrationNo = ($('enqRegNo')?.value || '').trim().toUpperCase() || null;
    }
    if (wantsSolar) {
      payload.panelCount = pRaw !== '' ? Number(pRaw) : null;
      payload.kwLoad = kRaw !== '' ? Number(kRaw) : null;
    }
    return payload;
  }

  function renderSuccess(enquiry) {
    const form = $('enquiryForm');
    const success = $('enqSuccessView');
    if (form) form.hidden = true;
    if (success) success.hidden = false;

    const isExpansion = enquiry.coverageStatus === 'expansion_interest';
    const titleEl = $('successTitle');
    const msgEl = $('successMessage');
    const badgeEl = $('successStatusBadge');
    if (titleEl) {
      titleEl.textContent = isExpansion ? 'Interest registered!' : 'Enquiry received!';
    }
    if (msgEl) {
      msgEl.textContent = isExpansion
        ? `Thank you for your interest in bringing CWP services to ${enquiry.cityName || 'your city'}.`
        : 'Our team will contact you to discuss your service requirements.';
    }
    if (badgeEl) {
      badgeEl.textContent = isExpansion ? 'Expansion Interest' : 'Enquiry Received';
      badgeEl.classList.toggle('is-expansion', isExpansion);
    }
    if ($('successRef')) $('successRef').textContent = enquiry.enquiryRef || '—';
    if ($('successService')) $('successService').textContent = enquiry.serviceLabel || SERVICE_LABELS[enquiry.serviceChoice] || '—';

    const cityRow = $('successCityRow');
    const cityVal = $('successCity');
    if (enquiry.cityName) {
      if (cityRow) cityRow.hidden = false;
      if (cityVal) cityVal.textContent = enquiry.stateName ? `${enquiry.cityName}, ${enquiry.stateName}` : enquiry.cityName;
    } else if (cityRow) {
      cityRow.hidden = true;
    }

    const waBtn = $('successWhatsappBtn');
    if (waBtn) {
      waBtn.href = enquiry.whatsappUrl || 'https://wa.me/917054007733';
      waBtn.onclick = () => {
        try {
          fetch('/api/v1/public-enquiry/whatsapp-click', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ enquiryRef: enquiry.enquiryRef }),
            keepalive: true,
          }).catch(() => {});
        } catch {}
      };
    }

    titleEl?.focus({ preventScroll: true });
    success?.scrollIntoView({ block: 'start' });
  }

  async function handleSubmit(e) {
    e.preventDefault();
    if (state.submitting) return;
    if (state.step < 2) {
      if (validateForm(state.step)) showStep(state.step + 1);
      return;
    }
    if (!validateForm()) return;
    if (state.map.gpsBusy || state.map.busy || (!$('enqMapPanel').hidden && state.map.pendingPin)) {
      showBannerError('Please confirm or skip your map location before submitting.');
      return;
    }
    if (state.config?.security?.turnstileSiteKey && !state.turnstileToken) {
      initTurnstile(state.config.security.turnstileSiteKey);
      showBannerError('Please complete the security verification before submitting.');
      return;
    }

    state.submitting = true;
    const form = $('enquiryForm');
    form.setAttribute('aria-busy', 'true');
    $('enqBackBtn').disabled = true;
    document.querySelector('[data-enq-step="2"]').inert = true;
    $('enqSubmitStatus').textContent = 'Sending your enquiry. Please keep this page open.';
    const submitBtn = $('enqSubmitBtn');
    const origText = submitBtn ? submitBtn.textContent : 'Submit Service Enquiry';
    if (submitBtn) {
      submitBtn.disabled = true;
      submitBtn.textContent = 'Submitting...';
    }

    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 30000);
      let res, json;
      try {
        res = await fetch('/api/v1/public-enquiry/submit', {
        signal: controller.signal,
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(buildPayload()),
      });
        json = await res.json().catch(() => ({}));
      } finally { clearTimeout(timeout); }
      if (!res.ok || json.success !== true || !json.data?.enquiry) {
        const msg = json?.error?.message || json?.error || 'Could not confirm your enquiry. Your details are still on this page — please retry.';
        showBannerError(typeof msg === 'string' ? msg : 'Could not confirm your enquiry. Please retry.');
        if (json?.error?.code === 'CAPTCHA_INVALID' || json?.error?.code === 'CAPTCHA_REPLAY' || json?.error?.code === 'CAPTCHA_REQUIRED') {
          if (window.turnstile && state.turnstileWidgetId !== null) {
            window.turnstile.reset(state.turnstileWidgetId);
            state.turnstileToken = '';
          } else {
            await refreshConfig();
          }
        }
        return;
      }
      renderSuccess(json.data.enquiry);
    } catch {
      showBannerError('Network error. Your details are still on screen — please retry submitting.');
      state.turnstileToken = '';
      if (window.turnstile && state.turnstileWidgetId !== null) {
        window.turnstile.reset(state.turnstileWidgetId);
      } else {
        await refreshConfig();
      }
    } finally {
      state.submitting = false;
      form.removeAttribute('aria-busy');
      $('enqBackBtn').disabled = false;
      document.querySelector('[data-enq-step="2"]').inert = false;
      $('enqSubmitStatus').textContent = '';
      if (submitBtn) {
        submitBtn.disabled = false;
        submitBtn.textContent = origText;
      }
      updateCoverageUi({ triggerToast: false });
    }
  }

  function resetFormForNewEnquiry() {
    $('enquiryForm')?.reset();
    state.selectedService = '';
    state.idempotencyKey = generateIdempotencyKey();
    state.lastToastCityId = null;
    state.cityEdited = false;
    state.citySearchVersion += 1;
    state.localitySearchVersion += 1;
    removeConfirmedPin();
    $('enqMapPanel').hidden = true;
    $('enqCityMismatchBox').hidden = true;
    $('enqMapSearchResults').hidden = true;
    $('enqMapSearchResults').replaceChildren();
    $('enqMapDetectedAddress').textContent = '';
    for (const [err, id] of [['errName','enqName'],['errPhone','enqPhone'],['errEmail','enqEmail'],['errPanelCount','enqPanelCount'],['errKwLoad','enqKwLoad']]) setFieldError(err, $(id), '');
    updateSeaterPills('');
    selectService('');
    const otherWrap = $('enqOtherSourceWrap');
    const otherInput = $('enqOtherSourceName');
    if (otherWrap) otherWrap.hidden = true;
    if (otherInput) otherInput.value = '';
    const addrDisc = $('enqAddressDisclosure');
    const notesDisc = $('enqNotesDisclosure');
    if (addrDisc) addrDisc.open = false;
    if (notesDisc) notesDisc.open = false;
    showBannerError('');
    if (state.config?.defaultCity) {
      applyCitySelection(state.config.defaultCity, { confirmedByUser: false, triggerToast: false });
    } else {
      clearCity();
    }
    if (window.turnstile && state.turnstileWidgetId !== null) {
      window.turnstile.reset(state.turnstileWidgetId);
      state.turnstileToken = '';
    } else {
      refreshConfig();
    }
    $('enqSuccessView').hidden = true;
    $('enquiryForm').hidden = false;
    showStep(1);
  }

  function bindEvents() {
    // Service category cards
    document.querySelectorAll('.enq-service-card').forEach((card) => {
      const val = card.getAttribute('data-service');
      const input = card.querySelector('input[type="radio"]');
      card.addEventListener('click', () => selectService(val));
      input?.addEventListener('change', () => selectService(val));
    });

    // Seating pills
    document.querySelectorAll('.enq-pill input[type="radio"]').forEach((input) => {
      input.addEventListener('change', () => updateSeaterPills(input.value));
    });

    // Inline error clearing on input
    $('enqName')?.addEventListener('input', () => setFieldError('errName', $('enqName'), ''));
    $('enqPhone')?.addEventListener('input', () => setFieldError('errPhone', $('enqPhone'), ''));
    $('enqEmail')?.addEventListener('input', () => setFieldError('errEmail', $('enqEmail'), ''));
    $('enqPanelCount')?.addEventListener('input', () => setFieldError('errPanelCount', $('enqPanelCount'), ''));
    $('enqKwLoad')?.addEventListener('input', () => setFieldError('errKwLoad', $('enqKwLoad'), ''));

    // City combobox
    const cityInput = $('enqCityInput');
    const clearBtn = $('enqCityClearBtn');
    cityInput?.addEventListener('input', () => {
      const val = cityInput.value;
      state.cityEdited = true;
      state.citySearchVersion += 1;
      closeListbox('enqCityListbox', 'enqCityInput');
      if (clearBtn) clearBtn.hidden = !val;
      if (state.selectedCity && val !== state.selectedCity.displayLabel) {
        state.selectedCity = null;
        state.cityConfirmedByUser = false;
        state.selectedLocalityId = null;
        updateCoverageUi({ triggerToast: false });
      }
      setFieldError('errCity', cityInput, '');
      searchCitiesDebounced(val, state.citySearchVersion);
    });
    cityInput?.addEventListener('keydown', (e) => {
      const list = $('enqCityListbox');
      if (!list || list.hidden) return;
      if (e.key === 'Escape') { state.citySearchVersion += 1; closeListbox('enqCityListbox', 'enqCityInput'); return; }
      if (e.key === 'Enter') e.preventDefault();
      if (!state.citySuggestions.length) return;
      if (e.key === 'ArrowDown') {
        e.preventDefault();
        state.activeCityIndex = (state.activeCityIndex + 1) % state.citySuggestions.length;
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        state.activeCityIndex = state.activeCityIndex <= 0 ? state.citySuggestions.length - 1 : state.activeCityIndex - 1;
      } else if (e.key === 'Enter' && state.activeCityIndex >= 0) {
        e.preventDefault();
        applyCitySelection(state.citySuggestions[state.activeCityIndex], { confirmedByUser: true, triggerToast: true });
        return;
      } else if (e.key === 'Escape') {
        closeListbox('enqCityListbox', 'enqCityInput');
        return;
      } else {
        return;
      }
      list.querySelectorAll('.enq-listbox-item').forEach((item, idx) => {
        const active = idx === state.activeCityIndex;
        item.classList.toggle('is-active', active);
        item.setAttribute('aria-selected', active ? 'true' : 'false');
        if (active) cityInput.setAttribute('aria-activedescendant', item.id);
      });
    });
    cityInput?.addEventListener('blur', () => {
      state.citySearchVersion += 1;
      setTimeout(() => closeListbox('enqCityListbox', 'enqCityInput'), 150);
    });
    clearBtn?.addEventListener('click', () => {
      clearCity();
      cityInput?.focus();
    });

    // Locality autocomplete (Varanasi master only)
    const locInput = $('enqLocalityInput');
    locInput?.addEventListener('input', () => {
      state.selectedLocalityId = null;
      state.localitySearchVersion += 1;
      closeListbox('enqLocalityListbox', 'enqLocalityInput');
      searchLocalitiesDebounced(locInput.value, state.localitySearchVersion);
    });
    locInput?.addEventListener('keydown', (e) => {
      const list = $('enqLocalityListbox');
      if (!list || list.hidden) return;
      if (e.key === 'Escape') { state.localitySearchVersion += 1; closeListbox('enqLocalityListbox', 'enqLocalityInput'); return; }
      if (e.key === 'Enter') e.preventDefault();
      const options = state.localitySuggestions;
      if (!options.length) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); state.activeLocalityIndex = (state.activeLocalityIndex + 1) % options.length; }
      else if (e.key === 'ArrowUp') { e.preventDefault(); state.activeLocalityIndex = state.activeLocalityIndex <= 0 ? options.length - 1 : state.activeLocalityIndex - 1; }
      else if (e.key === 'Enter' && state.activeLocalityIndex >= 0) {
        const loc = options[state.activeLocalityIndex];
        state.localitySearchVersion += 1;
        locInput.value = loc.name;
        state.selectedLocalityId = loc.localityId || null;
        closeListbox('enqLocalityListbox', 'enqLocalityInput');
        return;
      } else return;
      list.querySelectorAll('.enq-listbox-item').forEach((item, idx) => {
        const active = idx === state.activeLocalityIndex;
        item.classList.toggle('is-active', active);
        item.setAttribute('aria-selected', String(active));
        if (active) locInput.setAttribute('aria-activedescendant', item.id);
      });
    });
    locInput?.addEventListener('blur', () => {
      state.localitySearchVersion += 1;
      setTimeout(() => closeListbox('enqLocalityListbox', 'enqLocalityInput'), 150);
    });

    // Map controls
    $('enqOpenMapBtn')?.addEventListener('click', async () => {
      if (state.map.gpsBusy || state.map.busy) return;
      const operation = ++state.map.operation;
      state.map.busy = true;
      const pin = state.map.confirmedPin;
      const available = await ensureMapInitialized(pin?.latitude ?? state.selectedCity?.lat, pin?.longitude ?? state.selectedCity?.lng);
      if (operation !== state.map.operation) return;
      state.map.busy = false;
      state.map.pendingPin = pin ? { ...pin } : null;
      state.map.detectedCity = null;
      $('enqCityMismatchBox').hidden = true;
      $('enqMapDetectedAddress').textContent = pin ? (pin.formattedAddress || 'Previously selected location') : (available ? 'Tap the map or move the pin to select your service location, or use Recenter to My Location.' : 'You can use your current location or enter your address manually.');
    });
    $('enqUseGpsBtn')?.addEventListener('click', requestCurrentGps);
    $('enqRecenterMapBtn')?.addEventListener('click', requestCurrentGps);
    $('enqRetryGpsBtn')?.addEventListener('click', requestCurrentGps);
    $('enqRemovePinBtn')?.addEventListener('click', removeConfirmedPin);
    $('enqConfirmPinBtn')?.addEventListener('click', confirmPendingPin);
    $('enqSkipMapBtn')?.addEventListener('click', () => {
      cancelGpsRequest();
      state.map.operation += 1;
      state.map.searchVersion += 1;
      state.map.busy = false;
      state.map.pendingPin = null;
      state.map.detectedCity = null;
      $('enqCityMismatchBox').hidden = true;
      $('enqMapPanel').hidden = true;
      updateMapFeedback('');
    });
    $('enqMapSearchInput')?.addEventListener('input', () => {
      state.map.searchVersion += 1;
      $('enqMapSearchResults').hidden = true;
    });
    $('enqMapSearchBtn')?.addEventListener('click', runMapSearch);
    $('enqMapSearchInput')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        runMapSearch();
      }
    });
    $('enqUseDetectedCityBtn')?.addEventListener('click', () => {
      if (state.map.detectedCity) {
        applyCitySelection(state.map.detectedCity, { confirmedByUser: true, triggerToast: true });
      }
      $('enqCityMismatchBox').hidden = true;
    });
    $('enqKeepSelectedCityBtn')?.addEventListener('click', () => {
      $('enqCityMismatchBox').hidden = true;
    });

    // Optional lead source & conditional Other text input
    const leadSourceEl = $('enqLeadSource');
    const otherSourceWrap = $('enqOtherSourceWrap');
    const otherSourceInput = $('enqOtherSourceName');
    leadSourceEl?.addEventListener('change', () => {
      const isOther = leadSourceEl.value === 'other';
      if (otherSourceWrap) otherSourceWrap.hidden = !isOther;
      if (!isOther && otherSourceInput) otherSourceInput.value = '';
    });

    // Step navigation keeps the original controls mounted and values intact.
    $('enqNextBtn')?.addEventListener('click', () => {
      if (!state.submitting && validateForm(state.step)) showStep(state.step + 1);
    });
    $('enqBackBtn')?.addEventListener('click', () => {
      if (!state.submitting) { showBannerError(''); showStep(state.step - 1); }
    });
    // Submit & Done
    $('enquiryForm')?.addEventListener('submit', handleSubmit);
    $('successDoneBtn')?.addEventListener('click', resetFormForNewEnquiry);
  }

  document.addEventListener('DOMContentLoaded', () => {
    bindEvents();
    showStep(1, { focus: false });
    if (state.campaign.preselectedService) {
      selectService(state.campaign.preselectedService);
    }
    refreshConfig();
  });
})();

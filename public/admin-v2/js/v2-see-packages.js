/**
 * CWP Admin V2 — Master Packages Catalogue Module (BRD v1.0 Canonical)
 * STRICTLY SCOPED to window.CWP_ADMIN_V2.seePackages
 * Connected to canonical /api actions (getPackages, savePackage, deletePackage). Zero dead /api/see/ endpoints.
 */

(function (window) {
  'use strict';
  window.CWP_ADMIN_V2 = window.CWP_ADMIN_V2 || {};

  const state = {
    initialized: false,
    packages: [],
    services: [],
    addons: [],
    frequencies: [
      { id: 'daily', name: 'Daily' },
      { id: 'alternate', name: 'Alternate Days' },
      { id: 'weekly', name: 'Weekly' },
      { id: 'biweekly', name: 'Bi-Weekly' },
      { id: 'monthly', name: 'Monthly' },
      { id: 'one_time', name: 'One-Time' }
    ],
    pricingConfig: {},
    loading: false,
    editing: null,
    readOnly: false,
    lastMainServiceId: ''
  };

  const $ = id => document.getElementById(id);
  const esc = value => String(value == null ? '' : value).replace(/[&<>"']/g, ch => ({ '&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;' }[ch]));

  function notify(message, type = 'info') {
    if (window.CWP_ADMIN_V2.toast?.show) window.CWP_ADMIN_V2.toast.show(message, type);
    else if (window.CWP_ADMIN_V2.toast?.[type]) window.CWP_ADMIN_V2.toast[type](message);
  }

  function visibleService(service) {
    if (!service) return false;
    return service.status === 'active' || service.is_active !== false;
  }

  function isCarServiceCategory(cat) {
    return ['dcc', 'car_wash', 'detailing', 'daily_car_cleaning', 'car_washing'].includes(String(cat || '').toLowerCase());
  }

  function getSelectedServiceIds() {
    const ids = new Set();
    const mainId = $('v2SeePackageMainService')?.value;
    if (mainId) ids.add(String(mainId));
    document.querySelectorAll('#v2SeePackageBenefitsList [data-field="serviceId"]').forEach(sel => {
      if (sel.value) ids.add(String(sel.value));
    });
    return Array.from(ids);
  }

  function hasSelectedCarService() {
    const selectedIds = getSelectedServiceIds();
    if (!selectedIds.length) return true;
    return selectedIds.some(id => {
      const svc = state.services.find(s => String(s.id) === id)
        || state.editing?.items?.find(it => String(it.service_id || it.serviceId) === id);
      const cat = svc?.category || svc?.service_category_id || svc?.service_category || '';
      return isCarServiceCategory(cat);
    });
  }

  function syncPricingVisibility() {
    const needsCarPricing = hasSelectedCarService();
    const baseField = $('v2SeePackageBasePriceField');
    const p5pField = $('v2SeePackagePrice5PlusField');
    const solarNote = $('v2SeePackageSolarPricingNote');
    const baseInput = $('v2SeePackageBasePrice');
    const p5pInput = $('v2SeePackagePrice5Plus');

    if (baseField) baseField.style.display = needsCarPricing ? '' : 'none';
    if (p5pField) p5pField.style.display = needsCarPricing ? '' : 'none';
    if (solarNote) solarNote.style.display = needsCarPricing ? 'none' : '';
    if (baseInput) baseInput.required = needsCarPricing;
    if (p5pInput) p5pInput.required = needsCarPricing;
  }

  function render() {
    const body = $('v2SeePackagesBody');
    const stateEl = $('v2SeePackagesState');
    const table = $('v2SeePackagesTableWrap');
    if (!body || !stateEl || !table) return;

    const query = ($('v2SeePackagesSearch')?.value || '').trim().toLowerCase();
    const status = $('v2SeePackagesStatus')?.value || 'ALL';

    const filtered = state.packages.filter(pkg => {
      if (status !== 'ALL' && pkg.status !== status) return false;
      return !query || `${pkg.package_code || ''} ${pkg.name || ''} ${pkg.main_service_name || ''}`.toLowerCase().includes(query);
    });

    if (state.loading) {
      table.style.display = 'none';
      stateEl.style.display = 'block';
      stateEl.textContent = 'Loading packages…';
      return;
    }

    if (!filtered.length) {
      table.style.display = 'none';
      stateEl.style.display = 'block';
      stateEl.textContent = state.packages.length ? 'No packages match these filters.' : 'No package definitions are available.';
      return;
    }

    stateEl.style.display = 'none';
    table.style.display = 'block';

    body.innerHTML = filtered.map(pkg => {
      const itemsSummary = (pkg.items && pkg.items.length)
        ? pkg.items.map(it => `${esc(it.service_name || 'Service')} (${esc(it.frequency || 'incl.')} ×${it.quantity || 1})`).join(', ')
        : esc(pkg.main_service_name || '—');

      const hasP5 = pkg.price_5_seater != null;
      const hasP5p = pkg.price_5_plus_seater != null;
      let priceDisplay = 'Panel-Tier';
      if (hasP5 && hasP5p) {
        priceDisplay = `₹${Number(pkg.price_5_seater).toFixed(2)} / ₹${Number(pkg.price_5_plus_seater).toFixed(2)}`;
      } else if (hasP5) {
        priceDisplay = `₹${Number(pkg.price_5_seater).toFixed(2)}`;
      } else if (hasP5p) {
        priceDisplay = `₹${Number(pkg.price_5_plus_seater).toFixed(2)}`;
      }

      return `
        <tr>
          <td><span class="cwp-v2-cell-mono">${esc(pkg.package_code)}</span></td>
          <td><strong>${esc(pkg.name)}</strong>${pkg.description ? `<div class="cwp-v2-cell-secondary">${esc(pkg.description)}</div>` : ''}</td>
          <td>${esc(pkg.main_service_name || '—')}</td>
          <td><span title="${esc(itemsSummary)}" style="font-size:11.5px;">${esc(itemsSummary.length > 40 ? itemsSummary.slice(0, 37) + '…' : itemsSummary)}</span></td>
          <td>${esc(pkg.validity_days ?? pkg.validity_value ?? 30)} ${esc(pkg.validity_unit || 'days')}</td>
          <td class="is-numeric"><strong>${priceDisplay}</strong></td>
          <td>v${esc(pkg.version || 1)}</td>
          <td><span class="cwp-v2-badge ${pkg.status === 'active' ? 'cwp-v2-badge-success' : pkg.status === 'draft' ? 'cwp-v2-badge-info' : 'cwp-v2-badge-neutral'}">${esc(pkg.status)}</span></td>
          <td class="is-sticky-action">
            <button type="button" class="cwp-v2-btn cwp-v2-btn-tertiary cwp-v2-btn-sm" data-package-details="${esc(pkg.id)}">Details</button>
            <button type="button" class="cwp-v2-btn cwp-v2-btn-secondary cwp-v2-btn-sm" data-package-edit="${esc(pkg.id)}" ${pkg.status === 'retired' ? 'disabled' : ''}>Edit</button>
            ${pkg.status === 'draft' ? `<button type="button" class="cwp-v2-btn cwp-v2-btn-primary cwp-v2-btn-sm" data-package-activate="${esc(pkg.id)}" style="background:#16a34a; border-color:#16a34a;">Activate</button>` : ''}
          </td>
        </tr>`;
    }).join('');

    const badge = $('v2BadgeSeePackages');
    if (badge) badge.textContent = String(state.packages.filter(pkg => pkg.status === 'active').length);
  }

  async function load() {
    state.loading = true;
    render();
    try {
      const api = window.CWP_ADMIN_V2.api;
      const [packageResponse, serviceResponse, addonResponse] = await Promise.all([
        api.request('getPackages'),
        api.request('getServices'),
        api.request('getAddons')
      ]);

      const rawPkgs = (packageResponse && (packageResponse.packages || packageResponse.catalog)) || [];
      state.packages = rawPkgs.map(pkg => ({
        ...pkg,
        package_code: pkg.package_code || pkg.code || String(pkg.id || '').slice(0, 8).toUpperCase(),
        main_service_name: pkg.main_service_name || (pkg.items && pkg.items[0] && (pkg.items[0].service_name || pkg.items[0].name)) || 'Multi-Service',
        benefit_count: pkg.benefit_count ?? (Array.isArray(pkg.items) ? pkg.items.reduce((a, it) => a + Number(it.quantity || 1), 0) : 1),
        validity_days: pkg.validity_days ?? pkg.validity_value ?? 30,
        validity_value: pkg.validity_days ?? pkg.validity_value ?? 30,
        validity_unit: 'days',
        base_price: pkg.price_5_seater ?? null,
        price_5_seater: pkg.price_5_seater ?? null,
        price_5_plus_seater: pkg.price_5_plus_seater != null ? pkg.price_5_plus_seater : null,
        status: pkg.is_active === false ? 'retired' : 'active',
        version: pkg.version || 1
      }));

      const allServices = (serviceResponse && serviceResponse.services) || [];
      state.services = allServices.map(s => ({
        ...s,
        service_code: s.service_code || s.code || String(s.category || '').toUpperCase(),
        status: s.is_active === false ? 'retired' : 'active'
      })).filter(visibleService);

      state.addons = (addonResponse && (addonResponse.addons || addonResponse.addonList)) || [];
      render();
    } catch (error) {
      state.packages = [];
      state.loading = false;
      render();
      if ($('v2SeePackagesState')) {
        $('v2SeePackagesState').textContent = `Could not load package catalogue: ${error.message}`;
      }
      notify(`Could not load packages: ${error.message}`, 'error');
    } finally {
      state.loading = false;
      render();
    }
  }

  function populateServices(selectedId = '', selectedService = null) {
    const select = $('v2SeePackageMainService');
    if (!select) return;
    const existingService = selectedId && !state.services.some(service => String(service.id) === String(selectedId)) && selectedService && visibleService({ ...selectedService, status: 'active' })
      ? `<option value="${esc(selectedId)}">${esc(selectedService.name)} (${esc(selectedService.service_code)})</option>` : '';
    select.innerHTML = `<option value="">Select primary service…</option>${existingService}` + state.services.map(service => `<option value="${esc(service.id)}">${esc(service.name)} (${esc(service.service_code)})</option>`).join('');
    if (selectedId) select.value = selectedId;
  }

  function selectOptions(items, selected, label, emptyLabel) {
    const existing = state.editing?.items?.find(item => String(item.service_id || item.serviceId) === String(selected));
    const fallback = existing ? { id: selected, name: existing.service_name, service_code: existing.service_code } : null;
    const options = selected && !items.some(item => String(item.id) === String(selected)) && fallback ? [fallback, ...items] : items;
    return `<option value="">${esc(emptyLabel)}</option>` + options.map(item => `<option value="${esc(item.id)}" ${String(item.id) === String(selected || '') ? 'selected' : ''}>${esc(label(item))}</option>`).join('');
  }

  function renderBenefits(items = []) {
    const list = $('v2SeePackageBenefitsList');
    if (!list) return;
    const rows = items.length ? items : [{ serviceId: '', benefitType: 'primary', quantity: 1, frequencyId: 'one_time' }];
    list.innerHTML = rows.map((item, index) => {
      const serviceId = item.serviceId || item.service_id || '';
      const frequencyId = item.frequencyId || item.frequency || '';
      return `<div class="cwp-v2-see-package-item" data-benefit-row>
        <div class="cwp-v2-see-package-item-header">
          <h4 class="cwp-v2-see-package-item-title">Included Service ${index + 1}</h4>
          <button type="button" class="cwp-v2-btn cwp-v2-btn-tertiary cwp-v2-btn-sm" data-remove-benefit aria-label="Remove service ${index + 1}" ${rows.length === 1 ? 'disabled' : ''}>Remove</button>
        </div>
        <div class="cwp-v2-see-package-item-fields">
          <div class="cwp-v2-field">
            <label class="cwp-v2-field-label"><span class="cwp-v2-field-label-text">Service <span class="cwp-v2-req-star">*</span></span></label>
            <select class="cwp-v2-select" data-field="serviceId" required>${selectOptions(state.services, serviceId, service => `${service.name} (${service.service_code || service.category})`, 'Select a service…')}</select>
          </div>
          <div class="cwp-v2-field">
            <label class="cwp-v2-field-label"><span class="cwp-v2-field-label-text">Quantity per cycle <span class="cwp-v2-req-star">*</span></span></label>
            <div class="cwp-v2-input-box"><input class="cwp-v2-input" type="number" min="1" step="1" data-field="quantity" value="${esc(item.quantity ?? 1)}" required></div>
          </div>
          <div class="cwp-v2-field">
            <label class="cwp-v2-field-label"><span class="cwp-v2-field-label-text">Frequency</span></label>
            <select class="cwp-v2-select" data-field="frequencyId">
              <option value="">None / One-Time</option>
              ${state.frequencies.map(f => `<option value="${esc(f.id)}" ${String(frequencyId) === String(f.id) ? 'selected' : ''}>${esc(f.name)}</option>`).join('')}
            </select>
          </div>
        </div>
      </div>`;
    }).join('');
  }

  function readAllBenefitRows() {
    return Array.from($('v2SeePackageBenefitsList')?.querySelectorAll('[data-benefit-row]') || []).map(row => ({
      serviceId: row.querySelector('[data-field="serviceId"]')?.value || '',
      quantity: Number(row.querySelector('[data-field="quantity"]')?.value || 1),
      frequencyId: row.querySelector('[data-field="frequencyId"]')?.value || null
    }));
  }

  function readBenefits() {
    return readAllBenefitRows().filter(b => b.serviceId);
  }

  function clearFormError() { const el = $('v2SeePackageFormError'); if (el) { el.hidden = true; el.textContent = ''; } }
  function showFormError(message) { const el = $('v2SeePackageFormError'); if (el) { el.hidden = false; el.textContent = message; } }

  function setReadOnly(readOnly) {
    state.readOnly = readOnly;
    $('v2SeePackageForm')?.querySelectorAll('input,select,textarea').forEach(el => {
      el.disabled = readOnly || (el.id === 'v2SeePackageCode' && Boolean(state.editing));
    });
    $('v2SeePackageForm')?.querySelectorAll('button:not([data-overlay-close])').forEach(button => {
      button.disabled = readOnly;
    });
    const save = $('v2SeePackageSave');
    if (save) save.hidden = readOnly;
  }

  function setEditorData(pkg = null, readOnly = false) {
    state.editing = pkg;
    clearFormError();
    $('v2SeePackageModalTitle').textContent = readOnly ? 'Package Details' : pkg ? 'Edit Package' : 'New Package';
    $('v2SeePackageId').value = pkg?.id || '';
    $('v2SeePackageCode').value = pkg?.package_code || (pkg?.id ? String(pkg.id).slice(0, 8).toUpperCase() : '');
    $('v2SeePackageName').value = pkg?.name || '';
    $('v2SeePackageStatus').value = pkg?.status === 'retired' ? 'retired' : (pkg?.status || 'active');
    $('v2SeePackageValidity').value = pkg?.validity_days ?? pkg?.validity_value ?? 30;
    $('v2SeePackageValidityUnit').value = 'days';
    $('v2SeePackageBasePrice').value = pkg?.price_5_seater ?? '';
    const p5pField = $('v2SeePackagePrice5Plus');
    if (p5pField) p5pField.value = pkg?.price_5_plus_seater != null ? pkg.price_5_plus_seater : (pkg?.price_5_seater ?? '');
    $('v2SeePackageDetails').value = pkg?.description || pkg?.details || '';

    const firstItemSvcId = pkg?.items?.[0]?.service_id || pkg?.items?.[0]?.serviceId || '';
    populateServices(firstItemSvcId, null);
    state.lastMainServiceId = $('v2SeePackageMainService').value;

    const benefits = (pkg?.items || []).map(item => ({
      serviceId: item.service_id || item.serviceId,
      service_name: item.service_name,
      quantity: Number(item.quantity || 1),
      frequencyId: item.frequency || null
    }));

    const firstItemSvc = state.services.find(s => String(s.id) === String(firstItemSvcId));
    const defaultFirstFreq = (firstItemSvc && firstItemSvc.category === 'dcc') ? 'daily' : 'one_time';
    renderBenefits(benefits.length ? benefits : [{ serviceId: firstItemSvcId, quantity: 1, frequencyId: defaultFirstFreq }]);
    syncPricingVisibility();
    setReadOnly(readOnly);
    window.CWP_ADMIN_V2.overlay?.open('v2SeePackageModal');
  }

  async function openEditor(id = null, readOnly = false) {
    if (!id) {
      if (!state.services.length) await load();
      setEditorData(null, false);
      return;
    }
    let pkg = state.packages.find(p => String(p.id) === String(id));
    if (!pkg) {
      await load();
      pkg = state.packages.find(p => String(p.id) === String(id));
    }
    if (pkg) {
      setEditorData(pkg, readOnly);
    } else {
      notify(`Could not find package with ID: ${id}`, 'error');
    }
  }

  async function save(event) {
    event.preventDefault();
    clearFormError();
    if (state.readOnly) return;

    const id = $('v2SeePackageId').value;
    try {
      const name = $('v2SeePackageName').value.trim();
      if (!name) throw new Error('Package name is required.');

      const validityDays = parseInt($('v2SeePackageValidity').value, 10);
      if (!Number.isInteger(validityDays) || validityDays <= 0) {
        throw new Error('Validity days must be a positive whole number (> 0).');
      }

      const needsCarPricing = hasSelectedCarService();
      let p5 = null;
      let p5Plus = null;
      if (needsCarPricing) {
        p5 = parseFloat($('v2SeePackageBasePrice').value);
        if (isNaN(p5) || p5 < 0) {
          throw new Error('5-Seater Price must be a valid number >= 0.');
        }

        const p5PlusInput = $('v2SeePackagePrice5Plus')?.value;
        p5Plus = (p5PlusInput !== undefined && p5PlusInput !== null && p5PlusInput !== '')
          ? parseFloat(p5PlusInput)
          : p5;

        if (isNaN(p5Plus) || p5Plus < 0) {
          throw new Error('5+ Seater Price must be a valid number >= 0.');
        }
      }

      const benefits = readBenefits();
      if (!benefits.length || !benefits[0].serviceId) {
        throw new Error('Please select at least one included service for this package.');
      }

      const items = benefits.map(b => ({
        serviceId: b.serviceId,
        quantity: Math.max(1, Number(b.quantity || 1)),
        frequency: b.frequencyId || null,
        durationMonths: null
      }));

      const isRetired = $('v2SeePackageStatus').value === 'retired';
      const api = window.CWP_ADMIN_V2.api;

      await api.request('savePackage', {
        packageData: {
          id: id || null,
          name,
          description: $('v2SeePackageDetails').value.trim() || null,
          validity_days: validityDays,
          price_5_seater: p5,
          price_5_plus_seater: p5Plus,
          is_active: !isRetired,
          items
        }
      });

      notify(id ? 'Package updated successfully.' : 'Package created successfully.', 'success');
      window.CWP_ADMIN_V2.overlay?.close('v2SeePackageModal');
      await load();
    } catch (error) {
      showFormError(error.message || 'Package could not be saved.');
    }
  }

  function bind() {
    $('v2SeePackagesRefresh')?.addEventListener('click', load);
    $('v2SeePackagesCreate')?.addEventListener('click', () => openEditor());
    $('v2SeePackagesSearch')?.addEventListener('input', render);
    $('v2SeePackagesStatus')?.addEventListener('change', render);
    $('v2SeePackageForm')?.addEventListener('submit', save);
    $('v2SeePackageBenefitAdd')?.addEventListener('click', () => {
      renderBenefits([...readAllBenefitRows(), { serviceId: '', quantity: 1, frequencyId: 'one_time' }]);
      syncPricingVisibility();
    });
    $('v2SeePackageMainService')?.addEventListener('change', event => {
      const first = $('v2SeePackageBenefitsList')?.querySelector('[data-benefit-row]');
      const firstService = first?.querySelector('[data-field="serviceId"]');
      if (firstService && (!firstService.value || firstService.value === state.lastMainServiceId)) {
        firstService.value = event.target.value;
      }
      state.lastMainServiceId = event.target.value;
      syncPricingVisibility();
    });
    $('v2SeePackageBenefitsList')?.addEventListener('change', event => {
      if (event.target.matches('[data-field="serviceId"]')) {
        syncPricingVisibility();
      }
    });
    $('v2SeePackageBenefitsList')?.addEventListener('click', event => {
      if (event.target.closest('[data-remove-benefit]')) {
        const rows = readAllBenefitRows();
        if (rows.length > 1) {
          const rowEl = event.target.closest('[data-benefit-row]');
          const allRowEls = Array.from($('v2SeePackageBenefitsList').querySelectorAll('[data-benefit-row]'));
          const idx = allRowEls.indexOf(rowEl);
          if (idx >= 0) {
            renderBenefits(rows.filter((_, i) => i !== idx));
            syncPricingVisibility();
          }
        }
      }
    });
    $('v2SeePackagesBody')?.addEventListener('click', async event => {
      const activate = event.target.closest('[data-package-activate]');
      if (activate) {
        const id = activate.getAttribute('data-package-activate');
        const targetPkg = state.packages.find(p => String(p.id) === String(id));
        if (targetPkg) {
          try {
            activate.disabled = true;
            await window.CWP_ADMIN_V2.api.request('savePackage', {
              packageData: {
                id: targetPkg.id,
                name: targetPkg.name,
                description: targetPkg.description || null,
                validity_days: targetPkg.validity_days || targetPkg.validity_value || 30,
                price_5_seater: targetPkg.price_5_seater,
                price_5_plus_seater: targetPkg.price_5_plus_seater,
                is_active: true,
                status: 'active',
                items: (targetPkg.items || []).map(it => {
                  const cat = String(it.service_category || it.category || '').toLowerCase();
                  const fallbackFreq = cat === 'dcc' ? 'daily' : 'one_time';
                  const rawFreq = it.frequency || fallbackFreq;
                  const safeFreq = (cat && cat !== 'dcc' && (rawFreq === 'daily' || rawFreq === 'alternate')) ? 'one_time' : rawFreq;
                  return {
                    serviceId: it.service_id || it.serviceId,
                    quantity: it.quantity || 1,
                    frequency: safeFreq
                  };
                })
              }
            });
            notify('Package activated successfully.', 'success');
            await load();
          } catch (e) {
            notify(`Failed to activate package: ${e.message}`, 'error');
            activate.disabled = false;
          }
        }
        return;
      }
      const details = event.target.closest('[data-package-details]');
      const edit = event.target.closest('[data-package-edit]');
      if (details) openEditor(details.getAttribute('data-package-details'), true);
      else if (edit && !edit.disabled) openEditor(edit.getAttribute('data-package-edit'), false);
    });
    window.addEventListener('cwp-v2:tab-changed', event => {
      if (event.detail?.tab === 'seePackages') load();
    });
  }

  function init() {
    if (!state.initialized) {
      bind();
      state.initialized = true;
    }
    if (document.getElementById('v2View_seePackages')?.classList.contains('is-active')) {
      load();
    }
  }

  async function previewPricingQuote(payload) {
    const csrfMatch = document.cookie.match(/(?:^|;\s*)cwp_csrf=([^;]+)/);
    const headers = { 'Content-Type': 'application/json' };
    if (csrfMatch) headers['X-CSRF-Token'] = decodeURIComponent(csrfMatch[1]);
    const res = await fetch('/api/v1/catalogue/pricing/quote', {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: JSON.stringify(payload || {})
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error((json.error && json.error.message) || 'Failed to preview pricing quote');
    }
    return json.data && json.data.quote;
  }

  async function publishPackageVersion(versionId, { supersedeOverlapping = false } = {}) {
    const csrfMatch = document.cookie.match(/(?:^|;\s*)cwp_csrf=([^;]+)/);
    const headers = { 'Content-Type': 'application/json' };
    if (csrfMatch) headers['X-CSRF-Token'] = decodeURIComponent(csrfMatch[1]);
    const res = await fetch(`/api/v1/catalogue/packages/${encodeURIComponent(versionId)}/publish`, {
      method: 'POST',
      credentials: 'same-origin',
      headers,
      body: JSON.stringify({ supersedeOverlapping })
    });
    const json = await res.json();
    if (!res.ok || !json.success) {
      throw new Error((json.error && json.error.message) || 'Failed to publish package version');
    }
    return json.data && json.data.version;
  }

  window.CWP_ADMIN_V2.seePackages = { init, load, openEditor, previewPricingQuote, publishPackageVersion };
})(window);

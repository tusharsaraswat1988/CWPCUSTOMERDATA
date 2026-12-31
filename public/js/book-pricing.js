(function () {
  'use strict';
  // Public indicative pricing: CWP_SOLAR_BUSINESS_MODEL_AND_PRICING_DESIGN.md.
  function quoteSolar(panels) {
    if (!Number.isSafeInteger(panels) || panels < 1 || panels > 100000) return null;
    if (panels > 100) return { custom: true };
    const rate = panels <= 30 ? 60 : 50;
    const base = Math.max(800, panels * rate);
    return { rate, base, plans: [
      { title: 'One-time cleaning', visits: 1, days: 30, discount: 0 },
      { title: '6-month AMC', visits: 2, days: 180, discount: 7.5 },
      { title: '12-month AMC', visits: 4, days: 365, discount: 15 }
    ].map(plan => {
      const regular = base * plan.visits;
      const total = Math.round(regular * (100 - plan.discount)) / 100;
      return { ...plan, regular, total, savings: regular - total };
    }) };
  }
  function estimatePanels(kw, watts) {
    if (!Number.isFinite(kw) || kw < 0.1 || kw > 100000 || !Number.isFinite(watts) || watts <= 0) return null;
    return Math.ceil(kw * 1000 / watts);
  }
  if (typeof module !== 'undefined' && module.exports) module.exports = { quoteSolar, estimatePanels };
  if (typeof document === 'undefined') return;
  const byId = id => document.getElementById(id);
  const dialog = byId('bookPricingDialog');
  if (!dialog) return;
  const mode = byId('bookSolarMode'), panels = byId('bookCalcPanels'), kw = byId('bookCalcKw'), watts = byId('bookCalcWatt');
  const result = byId('bookCalcResult');
  const money = n => n.toLocaleString('en-IN', { style: 'currency', currency: 'INR', minimumFractionDigits: 0, maximumFractionDigits: 2 });
  let opener = null;
  let initialized = false;
  function add(parent, tag, text, cls) {
    const node = document.createElement(tag);
    node.textContent = text;
    if (cls) node.className = cls;
    parent.appendChild(node);
    return node;
  }
  function render() {
    const byKw = mode.value === 'kw';
    byId('bookCalcPanelWrap').hidden = byKw;
    byId('bookCalcKwWrap').hidden = !byKw;
    byId('bookCalcWattWrap').hidden = !byKw;
    result.replaceChildren();
    const n = byKw ? estimatePanels(kw.valueAsNumber, Number(watts.value)) : panels.valueAsNumber;
    // A capacity estimate may exceed the actual-panel input bound; still offer a custom quote.
    const quote = byKw && Number.isSafeInteger(n) && n > 100 ? { custom: true } : quoteSolar(n);
    if (!quote) { add(result, 'p', 'Enter a valid ' + (byKw ? 'capacity (0.1–100,000 kW).' : 'whole panel count (1–100,000).')); return; }
    add(result, 'p', (byKw ? 'Estimated: ' : '') + n.toLocaleString('en-IN') + ' panels', 'book-price-count');
    if (quote.custom) { add(result, 'p', 'Site visit required — request a custom quotation.'); return; }
    add(result, 'p', money(quote.rate) + '/panel base rate' + (n * quote.rate < 800 ? ' · ₹800 minimum base visit applied' : ''));
    quote.plans.forEach(plan => {
      const row = add(result, 'div', '', 'book-price-plan');
      const info = add(row, 'div', '');
      add(info, 'strong', plan.title);
      add(info, 'small', plan.visits + (plan.visits === 1 ? ' cleaning' : ' cleanings') + ' · ' + plan.days + ' days');
      const amount = add(row, 'div', '', 'book-price-total');
      add(amount, 'strong', money(plan.total));
      add(amount, 'small', 'Total package');
      if (plan.discount) add(row, 'small', 'Save ' + money(plan.savings) + ' (' + plan.discount + '%) vs individual visits', 'book-price-saving');
    });
  }
  function openPricing(view, trigger) {
    if (!dialog.open) {
      opener = trigger;
      if (!initialized) {
        const existingPanels = byId('enqPanelCount');
        const existingKw = byId('enqKwLoad');
        if (existingPanels && existingPanels.value) panels.value = existingPanels.value;
        else if (existingKw && existingKw.value) { kw.value = existingKw.value; mode.value = 'kw'; }
        initialized = true;
      }
      dialog.showModal();
    }
    const solar = view === 'solar';
    byId('bookCarRates').hidden = solar;
    byId('bookSolarRates').hidden = !solar;
    byId('bookPricingTitle').textContent = solar ? 'Solar calculator' : 'Plans & rates';
    if (solar) render();
    byId('bookPricingClose').focus();
  }
  document.querySelectorAll('[data-book-pricing]').forEach(button => button.addEventListener('click', () => openPricing(button.dataset.bookPricing, button)));
  [mode, panels, kw, watts].forEach(input => input.addEventListener('input', render));
  byId('bookPricingClose').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => { if (opener) opener.focus(); });
})();

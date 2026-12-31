const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const js = fs.readFileSync(path.join(__dirname, '../public/js/book.js'), 'utf8');
const results = [];
const e = (v = '') => ({ value: v, hidden: false, open: false, validity: { badInput: false }, textContent: '', disabled: false, setAttribute(k, v) { this[k] = v }, removeAttribute(k) { delete this[k] }, focus() {}, scrollIntoView() {}, replaceChildren() {}, classList: { toggle() {}, add() {} } });

async function run() {
  const els = {
    enqName: e('Test User'),
    enqPhone: e('9876543210'),
    enqEmail: e(''),
    enqCityInput: e(''),
    enqPanelCount: e(''),
    enqKwLoad: e(''),
    enqMapPanel: e(),
    enqCityMismatchBox: e(),
    enqSubmitBtn: e(),
    enquiryForm: e(),
    enqSuccessView: e(),
    enqGpsHelp: e(),
    enqMoreDetails: e(),
    formErrorBanner: e(),
  };
  els.enqMapPanel.hidden = true;
  els.enqCityMismatchBox.hidden = true;
  const radio = e('');
  const doc = {
    getElementById: id => els[id] ?? (els[id] = e()),
    querySelector: q => q.includes('serviceChoice') ? radio : null,
    querySelectorAll: () => [],
    addEventListener() {},
  };
  let calls = [], mode = 'network';
  const fetch = async (url, opts) => {
    if (url.endsWith('/config')) return { ok: true, json: async () => ({ data: {} }) };
    calls.push({ url, body: JSON.parse(opts.body) });
    if (mode === 'network') throw Error('offline');
    return { ok: true, json: async () => ({ success: true, data: { enquiry: { enquiryRef: 'TEST-REF', serviceChoice: 'car', coverageStatus: 'operational' } } }) };
  };
  const context = { document: doc, window: { location: { search: '', pathname: '/book' } }, URLSearchParams, AbortController, fetch, setTimeout, clearTimeout };
  const exposed = js.replace(/\}\)\(\);\s*$/, 'return {state,validateForm,handleSubmit,removeConfirmedPin,confirmPendingPin,refreshConfig,normalizePhoneDigits,stripVisibleCountryPrefix,isValidIndianMobile,selectService};})();');
  const api = vm.runInNewContext(exposed, context);
  const test = (name, value) => { assert.ok(value, name); results.push(name); };

  // Phone normalization & visible +91 stripping
  test('stripVisibleCountryPrefix removes +91', api.stripVisibleCountryPrefix('+91 98765-43210') === '98765-43210');
  test('stripVisibleCountryPrefix removes 0091', api.stripVisibleCountryPrefix('0091 98765 43210') === '98765 43210');
  test('stripVisibleCountryPrefix removes 12-digit 91', api.stripVisibleCountryPrefix('919876543210') === '9876543210');
  test('phone normalize +91 space/hyphen', api.normalizePhoneDigits('+91 98765-43210') === '9876543210' && api.isValidIndianMobile('+91 98765-43210'));
  test('phone normalize 0091 prefix', api.normalizePhoneDigits('0091 98765 43210') === '9876543210' && api.isValidIndianMobile('0091 98765 43210'));
  test('phone normalize leading 0', api.normalizePhoneDigits('098765-43210') === '9876543210' && api.isValidIndianMobile('098765-43210'));
  test('phone normalize invalid length rejected', !api.isValidIndianMobile('+91 98765 4321'));

  // Single-page validation
  test('service required', !api.validateForm());
  api.selectService('solar');
  els.enqPanelCount.value = '100001';
  test('solar upper bound', !api.validateForm());
  els.enqPanelCount.value = '12';
  els.enqKwLoad.value = '5.5';
  test('valid solar single-page form', api.validateForm());

  els.enqPhone.value = '123';
  test('invalid phone rejected', !api.validateForm());
  els.enqPhone.value = '9876543210';

  els.enqCityInput.value = 'Invalid city';
  test('unconfirmed city rejected', !api.validateForm());
  els.enqCityInput.value = '';

  els.enqEmail.value = 'bad-email';
  els.enqMoreDetails.open = false;
  test('invalid email auto-opens disclosure', !api.validateForm() && els.enqMoreDetails.open === true);
  els.enqEmail.value = '';

  // Map pin guards
  api.selectService('car');
  api.state.map.pendingPin = { latitude: 25, longitude: 82, resolving: true };
  api.confirmPendingPin();
  test('unresolved pin blocked', !api.state.map.confirmedPin);
  api.state.map.pendingPin.resolving = false;
  els.enqCityMismatchBox.hidden = false;
  api.confirmPendingPin();
  test('city mismatch blocks confirmation', !api.state.map.confirmedPin);
  api.removeConfirmedPin();
  test('remove clears pin and closes map', !api.state.map.pendingPin && els.enqMapPanel.hidden && els.enqCityMismatchBox.hidden);

  // Submission, failure retention, retry idempotency, success, duplicate block
  const evt = { preventDefault() {} };
  const key = api.state.idempotencyKey;
  api.state.map.busy = true;
  await api.handleSubmit(evt);
  test('busy map blocks submission', calls.length === 0);
  api.state.map.busy = false;

  await api.handleSubmit(evt);
  test('network failure retains form', els.enqName.value === 'Test User' && !els.enquiryForm.hidden);
  test('failure unlocks submit button', !api.state.submitting && !els.enqSubmitBtn.disabled);
  test('failure feedback displayed', els.formErrorBanner.textContent.includes('Network error'));

  mode = 'success';
  await api.handleSubmit(evt);
  test('retry uses same idempotency key', calls.length === 2 && calls.every(x => x.body.idempotencyKey === key));
  test('server-confirmed success', els.enquiryForm.hidden && !els.enqSuccessView.hidden && els.successRef.textContent === 'TEST-REF');
  api.state.submitting = true;
  await api.handleSubmit(evt);
  test('duplicate submit blocked', calls.length === 2);

  console.log(results.length + ' regression checks passed');
}
run().catch(err => { console.error(err); process.exitCode = 1; });

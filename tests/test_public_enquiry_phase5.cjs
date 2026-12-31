const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const path = require('node:path');
const js = fs.readFileSync(path.join(__dirname, '../public/js/book.js'), 'utf8');
const results = [];
const e = (v = '', step = 1) => ({ value: v, hidden: false, validity: { badInput: false }, dataset: { enqStep: String(step) }, textContent: '', disabled: false, setAttribute(k, v) { this[k] = v }, removeAttribute(k) { delete this[k] }, focus() {}, scrollIntoView() {}, closest() { return this }, replaceChildren() {}, classList: { toggle() {}, add() {} } });
async function run() {
  const els = { enqName: e('Test User', 1), enqPhone: e('9876543210', 1), enqEmail: e('', 2), enqCityInput: e('', 2), enqPanelCount: e('', 1), enqKwLoad: e('', 1), enqMapPanel: e(), enqCityMismatchBox: e(), enqSubmitBtn: e(), enquiryForm: e(), enqSuccessView: e(), enqGpsHelp: e() };
  els.enqMapPanel.hidden = true; els.enqCityMismatchBox.hidden = true;
  const steps = [e('', 1), e('', 2)], radio = e('', 1);
  const doc = { getElementById: id => els[id] ?? (els[id] = e()), querySelector: q => q.includes('serviceChoice') ? radio : q === '[data-enq-step="2"]' ? steps[1] : null, querySelectorAll: q => q === '[data-enq-step]' ? steps : [], addEventListener() {} };
  let calls = [], mode = 'network';
  const fetch = async (url, opts) => { if (url.endsWith('/config')) return { ok: true, json: async () => ({ data: {} }) }; calls.push({ url, body: JSON.parse(opts.body) }); if (mode === 'network') throw Error('offline'); return { ok: true, json: async () => ({ success: true, data: { enquiry: { enquiryRef: 'TEST-REF', serviceChoice: 'car', coverageStatus: 'operational' } } }) } };
  const context = { document: doc, window: { location: { search: '', pathname: '/book' } }, URLSearchParams, AbortController, fetch, setTimeout, clearTimeout };
  const exposed = js.replace(/\}\)\(\);\s*$/, 'return {state,showStep,validateForm,handleSubmit,removeConfirmedPin,confirmPendingPin,refreshConfig,normalizePhoneDigits,isValidIndianMobile};})();');
  const api = vm.runInNewContext(exposed, context);
  const test = (name, value) => { assert.ok(value, name); results.push(name); };

  test('phone normalize +91 space/hyphen', api.normalizePhoneDigits('+91 98765-43210') === '9876543210' && api.isValidIndianMobile('+91 98765-43210'));
  test('phone normalize 0091 prefix', api.normalizePhoneDigits('0091 98765 43210') === '9876543210' && api.isValidIndianMobile('0091 98765 43210'));
  test('phone normalize leading 0', api.normalizePhoneDigits('098765-43210') === '9876543210' && api.isValidIndianMobile('098765-43210'));
  test('phone normalize invalid length rejected', !api.isValidIndianMobile('+91 98765 4321'));

  api.showStep(1, { focus: false });
  test('initial 2-step visibility', !steps[0].hidden && steps[1].hidden);
  test('service required', !api.validateForm(1));
  api.state.selectedService = 'solar';
  els.enqPanelCount.value = '100001';
  test('solar upper bound', !api.validateForm(1));
  els.enqPanelCount.value = '12';
  els.enqKwLoad.value = '5.5';
  test('valid service and contact on step 1', api.validateForm(1));

  els.enqPhone.value = '123';
  test('invalid phone caught on step 1', !api.validateForm(1));
  els.enqPhone.value = '9876543210';

  api.showStep(2, { focus: false });
  test('step 2 visibility', steps[0].hidden && !steps[1].hidden);
  api.showStep(1, { focus: false });
  test('back retains values', els.enqPanelCount.value === '12' && els.enqName.value === 'Test User');

  api.showStep(2, { focus: false });
  test('blank optional city valid', api.validateForm());
  els.enqCityInput.value = 'Invalid city';
  test('unconfirmed city rejected', !api.validateForm(2));
  els.enqCityInput.value = '';
  els.enqEmail.value = 'not-an-email';
  test('invalid optional email rejected on step 2', !api.validateForm(2));
  els.enqEmail.value = '';

  els.enqPhone.value = '123';
  test('final validation returns to step 1', !api.validateForm() && api.state.step === 1);
  els.enqPhone.value = '9876543210';
  api.showStep(2, { focus: false });

  api.state.selectedService = 'car';
  api.state.map.pendingPin = { latitude: 25, longitude: 82, resolving: true };
  api.confirmPendingPin();
  test('unresolved pin blocked', !api.state.map.confirmedPin);
  api.state.map.pendingPin.resolving = false;
  els.enqCityMismatchBox.hidden = false;
  api.confirmPendingPin();
  test('city mismatch blocks confirmation', !api.state.map.confirmedPin);
  api.removeConfirmedPin();
  test('remove clears pin and closes map', !api.state.map.pendingPin && els.enqMapPanel.hidden && els.enqCityMismatchBox.hidden);

  const evt = { preventDefault() {} }, key = api.state.idempotencyKey;
  api.state.map.busy = true;
  await api.handleSubmit(evt);
  test('busy map blocks submission', calls.length === 0);
  api.state.map.busy = false;

  await api.handleSubmit(evt);
  test('network failure retains form', els.enqName.value === 'Test User' && !els.enquiryForm.hidden);
  test('failure unlocks controls', !api.state.submitting && !steps[1].inert && !els.enqSubmitBtn.disabled);
  test('failure feedback', els.formErrorBanner.textContent.includes('Network error'));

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

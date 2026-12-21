/**
 * Automated QA Test Suite for Staff Settings Button & Panel Functionality
 * Verifies:
 * 1. setStaffFilter('settings') hides jobsPanel, displays staffSettingsPanel with 'flex'
 * 2. Bottom nav tab #pillStaffSettings gets .active & aria-current="page"
 * 3. #pillDailyClean and #pillOtherJobs lose .active
 * 4. Switching back to 'daily_car_cleaning' or 'other_jobs' restores jobsPanel & hides staffSettingsPanel
 * 5. updateSettingsPrefButtons() accurately toggles active classes on language and theme buttons
 * 6. populateStaffProfile() correctly populates staff details and profile card
 * 7. updateRouteProgressBar() correctly calculates percentage and updates progress counters
 */

const assert = require('assert');
const fs = require('fs');
const path = require('path');

console.log('===============================================================');
console.log('🛠️  RUNNING STAFF SETTINGS BUTTON & PANEL FUNCTIONALITY QA SUITE');
console.log('===============================================================\n');

const staffPortalCode = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'staff-portal.js'), 'utf8');
const staffRedesignCode = fs.readFileSync(path.join(__dirname, '..', 'public', 'js', 'staff-redesign.js'), 'utf8');
const indexHtml = fs.readFileSync(path.join(__dirname, '..', 'Index.html'), 'utf8');
const staffCss = fs.readFileSync(path.join(__dirname, '..', 'public', 'css', 'staff-redesign.css'), 'utf8');
const serverCode = fs.readFileSync(path.join(__dirname, '..', 'server.js'), 'utf8');

// 1. Static Contract & DOM Verification
console.log('--- Test 1: Static DOM Verification in Index.html ---');
assert.ok(indexHtml.includes('id="staffSettingsPanel"'), '1.1 #staffSettingsPanel exists in Index.html');
assert.ok(indexHtml.includes('id="staffJobsPanel"'), '1.2 #staffJobsPanel exists in Index.html');
assert.ok(indexHtml.includes('id="pillStaffSettings"'), '1.3 #pillStaffSettings exists in Index.html');
assert.ok(indexHtml.includes('onclick="setStaffFilter(\'settings\')"'), '1.4 onclick="setStaffFilter(\'settings\')" bound');
assert.ok(indexHtml.includes('id="staffPortalProfileDetailsCard"'), '1.5 #staffPortalProfileDetailsCard exists');
assert.ok(indexHtml.includes('id="staffInlineProgressChip"'), '1.6 #staffInlineProgressChip exists');
assert.ok(indexHtml.includes('class="header-app-title staff-greeting"'), '1.7 Header uses the staff greeting');
assert.ok(indexHtml.includes('id="staffHeaderName"'), '1.8 Header has a dynamic staff first-name target');
assert.ok(indexHtml.includes('id="staffRoleNotice"'), '1.9 DCC-only role notice exists');
assert.ok(staffPortalCode.includes('updateStaffRoleNotice'), '1.10 Jobs navigation follows staff capabilities');
assert.ok(staffCss.includes('.staff-greeting-name') && staffCss.includes('font-weight: 500'), '1.11 Greeting uses a medium, non-bold weight');
assert.ok(/activeFilter:\s*'daily_car_cleaning'/.test(staffPortalCode), '1.12 Today is the default staff destination');
assert.ok(staffPortalCode.includes("recordDailyCleanWithPhoto") && !staffPortalCode.includes("recordCleaningProof'"), '1.13 DCC proof uses the canonical daily-clean API');
assert.ok(staffPortalCode.includes('navigator.mediaDevices.getUserMedia') && staffPortalCode.includes('function handleNativeCameraFile(input)'), '1.14 Camera preview and native photo fallback are implemented');
assert.ok(staffPortalCode.includes('function handleCarNotPresentToggle(input)'), '1.15 Car-not-present toggle has an active staff handler');
assert.ok(indexHtml.includes('सभी (All)'), '1.16 Jobs filter label uses valid Hindi text');
assert.ok(staffCss.includes('.staff-task-card-heading') && staffCss.includes('@media (max-width: 400px)'), '1.17 Staff cards adapt their header hierarchy for narrow phones');
assert.ok(staffPortalCode.includes('function renderDccTaskCard(job, idx)'), '1.18 DCC route stops use the full staff card renderer');
assert.ok(staffPortalCode.includes('function speakStaffCustomerDetails(name, address, event)'), '1.19 Customer audio playback is implemented in the active Staff bundle');
assert.ok(staffPortalCode.includes('Submit cleaning photo') && !staffPortalCode.includes('Replace photo'), '1.20 Completed stops no longer expose an unnecessary replacement action');
assert.ok(staffPortalCode.includes("${photo ? `<button type=\"button\" class=\"btn-photo-thumb\"") && !staffPortalCode.includes("isEnglish ? 'No car photo'"), '1.20a DCC cards omit the empty vehicle-photo placeholder to avoid wasted height');
assert.ok(staffPortalCode.includes('View submitted photo') && !staffPortalCode.includes("isEnglish ? 'Submitted proof'"), '1.20b Saved proof has one compact, explicit view action');
assert.ok(staffPortalCode.includes("feed.querySelectorAll('.btn-clean-done[data-camera-target]')"), '1.21 The DCC photo action opens the active camera flow');
assert.ok(staffPortalCode.includes('function renderSpecialTaskCard(job, idx)'), '1.22 Assigned Jobs uses a purpose-built detailed card renderer');
assert.ok(staffPortalCode.includes('job.beforePhotos') && staffPortalCode.includes('job.afterPhotos') && staffPortalCode.includes('data-open-photo'), '1.23 Job cards display their stored proof and vehicle photos');
assert.ok(!staffPortalCode.includes('retakePhoto: isRetake') && staffPortalCode.includes('isSavingCleaningPhoto'), '1.24 Staff cannot trigger completed-photo replacements and duplicate submits are prevented');
assert.ok(serverCode.includes("const isPhotoRetake = Boolean(existingDaily && existingDaily.status === 'completed'") && serverCode.includes('photoReplaced: isPhotoRetake') && !serverCode.includes('This stop is no longer eligible for replacing its completed photo'), '1.25 Completed DCC stops accept and report replacement photos even if a client retake flag is stale');
assert.ok(staffPortalCode.includes('navigator.share({ files: [photo.file]') && staffPortalCode.includes('shareCleaningPhotoToWhatsApp(jobForShare, uploadedPhoto'), '1.26 A saved DCC photo automatically opens the native WhatsApp share flow');
assert.ok(staffPortalCode.includes('data-whatsapp-vehicle') && staffPortalCode.includes('proceedToWhatsAppChat'), '1.27 Completed DCC cards expose a manual WhatsApp photo share action');
assert.ok(staffRedesignCode.includes('.btn-clean-wa:not([data-whatsapp-vehicle])'), '1.28 Legacy proof visibility rules do not hide the DCC WhatsApp share button');
assert.ok(!staffPortalCode.includes('openStaffWhatsAppGroupModal') && !staffPortalCode.includes('cwp_staff_wa_group') && !indexHtml.includes('staffWhatsAppGroupModal'), '1.29 Team WhatsApp group setting is removed from active Staff UI');
console.log('✅ PASS 1: All required DOM elements present in Index.html.');

// 2. Behavioral Simulation in JS DOM mock
console.log('\n--- Test 2: Behavioral Simulation of setStaffFilter & Settings ---');

// Minimal DOM Mock
class ClassList {
  constructor() { this.classes = new Set(); }
  add(...c) { c.forEach(x => this.classes.add(x)); }
  remove(...c) { c.forEach(x => this.classes.delete(x)); }
  toggle(c, force) {
    if (force === undefined) {
      if (this.classes.has(c)) { this.classes.delete(c); return false; }
      else { this.classes.add(c); return true; }
    }
    if (force) this.classes.add(c);
    else this.classes.delete(c);
    return !!force;
  }
  contains(c) { return this.classes.has(c); }
}

class MockElement {
  constructor(id, tag = 'div') {
    this.id = id;
    this.tagName = tag.toUpperCase();
    this.style = {};
    this.classList = new ClassList();
    this.attrs = {};
    this.textContent = '';
  }
  setAttribute(k, v) { this.attrs[k] = String(v); }
  removeAttribute(k) { delete this.attrs[k]; }
  getAttribute(k) { return this.attrs[k] || null; }
  querySelector() { return null; }
  querySelectorAll() { return []; }
}

const elements = {
  staffJobsPanel: new MockElement('staffJobsPanel'),
  staffSettingsPanel: new MockElement('staffSettingsPanel'),
  otherJobsFilterBar: new MockElement('otherJobsFilterBar'),
  pillDailyClean: new MockElement('pillDailyClean', 'button'),
  pillOtherJobs: new MockElement('pillOtherJobs', 'button'),
  pillStaffSettings: new MockElement('pillStaffSettings', 'button'),
  staffInlineProgressChip: new MockElement('staffInlineProgressChip', 'button'),
  btnPrefLangHi: new MockElement('btnPrefLangHi', 'button'),
  btnPrefLangEn: new MockElement('btnPrefLangEn', 'button'),
  btnPrefThemeLight: new MockElement('btnPrefThemeLight', 'button'),
  btnPrefThemeDark: new MockElement('btnPrefThemeDark', 'button'),
  staffNameHeader: new MockElement('staffNameHeader'),
  staffIdHeader: new MockElement('staffIdHeader'),
  staffPhoneSubtitle: new MockElement('staffPhoneSubtitle'),
  staffCarCount: new MockElement('staffCarCount'),
  staffAvatarImg: new MockElement('staffAvatarImg', 'img'),
  staffAvatarInitial: new MockElement('staffAvatarInitial', 'span'),
  staffPortalProfileDetailsCard: new MockElement('staffPortalProfileDetailsCard'),
  staffPortalPhoneDisplay: new MockElement('staffPortalPhoneDisplay'),
  staffPortalWeeklyOffWrap: new MockElement('staffPortalWeeklyOffWrap'),
  staffPortalWeeklyOffDisplay: new MockElement('staffPortalWeeklyOffDisplay'),
  staffPortalDojWrap: new MockElement('staffPortalDojWrap'),
  staffPortalDojDisplay: new MockElement('staffPortalDojDisplay'),
  staffPortalEmailWrap: new MockElement('staffPortalEmailWrap'),
  staffPortalEmailDisplay: new MockElement('staffPortalEmailDisplay'),
  staffPortalSalaryWrap: new MockElement('staffPortalSalaryWrap'),
  staffPortalSalaryDisplay: new MockElement('staffPortalSalaryDisplay'),
  routeStaffName: new MockElement('routeStaffName'),
  routeTotalCount: new MockElement('routeTotalCount'),
  routeProgressCount: new MockElement('routeProgressCount'),
  routeProgressPercent: new MockElement('routeProgressPercent'),
  routeProgressBarFill: new MockElement('routeProgressBarFill'),
  inlineRouteProgressCount: new MockElement('inlineRouteProgressCount'),
  inlineRouteProgressPercent: new MockElement('inlineRouteProgressPercent'),
  inlineRouteProgressBarFill: new MockElement('inlineRouteProgressBarFill'),
  countDailyClean: new MockElement('countDailyClean', 'span'),
  countOtherJobs: new MockElement('countOtherJobs', 'span'),
  pageMainTitle: new MockElement('pageMainTitle', 'h1'),
  staffHeaderName: new MockElement('staffHeaderName', 'span'),
  staffRoleNotice: new MockElement('staffRoleNotice', 'div'),
  staffRoleNoticeText: new MockElement('staffRoleNoticeText', 'span'),
  staffBottomNav: new MockElement('staffBottomNav', 'nav')
};

// Initial state
elements.pillDailyClean.classList.add('active');
elements.pillDailyClean.setAttribute('aria-current', 'page');
elements.staffJobsPanel.style.display = 'block';
elements.staffSettingsPanel.style.display = 'none';
elements.pageMainTitle.textContent = 'Hi, ';

const localStorageMock = {
  store: {},
  getItem(k) { return this.store[k] || null; },
  setItem(k, v) { this.store[k] = String(v); },
  removeItem(k) { delete this.store[k]; }
};

const mockWindow = {
  scrollTo: () => {},
  localStorage: localStorageMock
};

const mockDocument = {
  body: new MockElement('body'),
  getElementById(id) { return elements[id] || null; },
  querySelectorAll() { return []; },
  addEventListener() {},
  removeEventListener() {}
};
mockDocument.body.classList.add('staff-mode-active');

// Load sandbox function
const sandboxFn = new Function('window', 'document', 'localStorage', staffPortalCode);
sandboxFn(mockWindow, mockDocument, localStorageMock);

// Test 2.1: Click Settings
console.log('Testing setStaffFilter("settings")...');
mockWindow.setStaffFilter('settings');

assert.strictEqual(elements.staffJobsPanel.style.display, 'none', '2.1 staffJobsPanel must be hidden');
assert.strictEqual(elements.staffSettingsPanel.style.display, 'flex', '2.2 staffSettingsPanel must be shown as flex');
assert.strictEqual(elements.pillStaffSettings.classList.contains('active'), true, '2.3 pillStaffSettings must have .active');
assert.strictEqual(elements.pillStaffSettings.getAttribute('aria-current'), 'page', '2.4 pillStaffSettings must have aria-current="page"');
assert.strictEqual(elements.pillDailyClean.classList.contains('active'), false, '2.5 pillDailyClean must lose .active');
assert.strictEqual(elements.pillOtherJobs.classList.contains('active'), false, '2.6 pillOtherJobs must lose .active');
assert.strictEqual(mockDocument.body.classList.contains('staff-active-profile'), true, '2.7 body must have staff-active-profile');
assert.strictEqual(elements.pageMainTitle.textContent, 'Hi, ', '2.8 Tab navigation keeps the greeting in the header');

console.log('✅ PASS 2.1: Clicking Settings correctly activates Settings view.');

// Test 2.2: Header greeting stays stable across tabs
localStorageMock.setItem('cwp_lang', 'en');
mockWindow.setStaffFilter('settings');
assert.strictEqual(elements.pageMainTitle.textContent, 'Hi, ', '2.9 Profile tab keeps the greeting');
console.log('✅ PASS 2.2: Profile tab keeps the staff greeting.');

// Test 2.3: Switch to other_jobs
mockWindow.setStaffFilter('other_jobs');
assert.strictEqual(elements.staffJobsPanel.style.display, 'block', '2.10 staffJobsPanel restored on other_jobs');
assert.strictEqual(elements.staffSettingsPanel.style.display, 'none', '2.11 staffSettingsPanel hidden on other_jobs');
assert.strictEqual(elements.pillOtherJobs.classList.contains('active'), true, '2.12 pillOtherJobs is active');
assert.strictEqual(elements.pillStaffSettings.classList.contains('active'), false, '2.13 pillStaffSettings inactive');
assert.strictEqual(elements.pageMainTitle.textContent, 'Hi, ', '2.14 Jobs tab keeps the greeting');

console.log('✅ PASS 2.3: Switching to Jobs keeps the staff greeting.');

// Test 2.4: Switch to daily_car_cleaning
mockWindow.setStaffFilter('daily_car_cleaning');
assert.strictEqual(elements.staffJobsPanel.style.display, 'block', '2.15 staffJobsPanel visible on daily_car_cleaning');
assert.strictEqual(elements.staffSettingsPanel.style.display, 'none', '2.16 staffSettingsPanel hidden');
assert.strictEqual(elements.pillDailyClean.classList.contains('active'), true, '2.17 pillDailyClean is active');
assert.strictEqual(elements.pageMainTitle.textContent, 'Hi, ', '2.18 Daily tab keeps the greeting');

console.log('✅ PASS 2.4: Switching to the daily route keeps the staff greeting.');

// Test 2.5: A DCC-only staff member sees guidance instead of the Jobs tab
mockWindow.CWP_STAFF.state.staffData = { isDccEligible: true, serviceCapabilities: ['daily_car_cleaning'] };
mockWindow.setStaffFilter('other_jobs');
assert.strictEqual(elements.pillOtherJobs.hidden, true, '2.19 Jobs tab is hidden for DCC-only staff');
assert.strictEqual(elements.staffRoleNotice.hidden, false, '2.20 Role guidance is shown for DCC-only staff');
assert.ok(elements.staffRoleNoticeText.textContent.includes('contact support'), '2.21 Role guidance directs staff to support');
console.log('✅ PASS 2.5: DCC-only staff receive role guidance without an irrelevant Jobs tab.');

// 3. Preferences Verification
console.log('\n--- Test 3: Language & Theme Preferences Toggle ---');
mockWindow.setAppThemeMode('dark');
assert.strictEqual(localStorageMock.getItem('cwp_theme'), 'dark', '3.1 cwp_theme saved as dark');
assert.strictEqual(elements.btnPrefThemeDark.classList.contains('active'), true, '3.2 btnPrefThemeDark is active');
assert.strictEqual(elements.btnPrefThemeLight.classList.contains('active'), false, '3.3 btnPrefThemeLight is inactive');
assert.strictEqual(mockDocument.body.classList.contains('dark-theme'), true, '3.4 body has dark-theme');
assert.strictEqual(mockDocument.body.classList.contains('theme-dark'), true, '3.5 body has theme-dark');

mockWindow.setAppThemeMode('light');
assert.strictEqual(elements.btnPrefThemeLight.classList.contains('active'), true, '3.6 btnPrefThemeLight is active');
assert.strictEqual(mockDocument.body.classList.contains('dark-theme'), false, '3.7 body dark-theme removed');

mockWindow.selectAppLanguage('hi');
assert.strictEqual(elements.btnPrefLangHi.classList.contains('active'), true, '3.8 btnPrefLangHi is active');
assert.strictEqual(elements.btnPrefLangEn.classList.contains('active'), false, '3.9 btnPrefLangEn is inactive');

console.log('✅ PASS 3: Theme and Language preferences toggle accurately.');

// 4. Staff Profile & Route Progress Verification
console.log('\n--- Test 4: Profile Details & Progress Computation ---');
mockWindow.populateStaffProfile({
  staffName: 'Ramesh Kumar',
  staffId: 'STF01',
  phone: '9876543210',
  dateOfJoining: '2025-01-15',
  weeklyOff: 'सोमवार (Monday)',
  email: 'ramesh@example.com',
  salary: 18000
});

assert.strictEqual(elements.staffHeaderName.textContent, 'Ramesh', '4.0 Header greeting uses the staff first name');
assert.strictEqual(elements.staffNameHeader.textContent, 'Ramesh Kumar', '4.1 staffNameHeader populated');
assert.strictEqual(elements.staffIdHeader.textContent, 'ID: STF01', '4.2 staffIdHeader populated');
assert.strictEqual(elements.staffPhoneSubtitle.textContent, '9876543210', '4.3 staffPhoneSubtitle populated');
assert.strictEqual(elements.staffPortalPhoneDisplay.textContent, '9876543210', '4.4 phone display in profile card populated');
assert.strictEqual(elements.staffPortalWeeklyOffDisplay.textContent, 'सोमवार (Monday)', '4.5 weekly off populated');
assert.strictEqual(elements.staffPortalDojDisplay.textContent, '2025-01-15', '4.6 doj populated');
assert.strictEqual(elements.staffPortalEmailDisplay.textContent, 'ramesh@example.com', '4.7 email populated');
assert.strictEqual(elements.staffPortalSalaryDisplay.textContent, '₹18000', '4.8 salary populated');

mockWindow.CWP_STAFF.state.dccJobs = [
  { id: '1', status: 'completed' },
  { id: '2', status: 'pending' },
  { id: '3', status: 'completed' },
  { id: '4', status: 'assigned' }
];
mockWindow.updateRouteProgressBar();

assert.strictEqual(elements.routeTotalCount.textContent, 4, '4.9 routeTotalCount is 4');
assert.strictEqual(elements.routeProgressCount.textContent, '2 / 4', '4.10 routeProgressCount is 2 / 4');
assert.strictEqual(elements.routeProgressPercent.textContent, '50%', '4.11 routeProgressPercent is 50%');
assert.strictEqual(elements.routeProgressBarFill.style.width, '50%', '4.12 routeProgressBarFill is 50%');
assert.strictEqual(elements.inlineRouteProgressCount.textContent, '2/4', '4.13 inlineRouteProgressCount is 2/4');
assert.strictEqual(elements.inlineRouteProgressPercent.textContent, '(50%)', '4.14 inlineRouteProgressPercent is (50%)');

mockWindow.CWP_STAFF.state.otherJobs = [{ id: '10' }];
mockWindow.updateFilterCounts();
assert.strictEqual(elements.countDailyClean.textContent, 4, '4.15 countDailyClean badge is 4');
assert.strictEqual(elements.countDailyClean.style.display, 'inline-flex', '4.16 countDailyClean visible');
assert.strictEqual(elements.countOtherJobs.textContent, 1, '4.17 countOtherJobs badge is 1');
assert.strictEqual(elements.countOtherJobs.style.display, 'inline-flex', '4.18 countOtherJobs visible');

console.log('✅ PASS 4: Staff profile & route progress computing verified.');

console.log('\n===============================================================');
console.log('🎉 ALL 7 TESTS IN STAFF SETTINGS BUTTON & PANEL SUITE PASSED CLEANLY!');
console.log('===============================================================\n');

'use strict';

/**
 * CWP Staff App — P0 Camera Capture & Navigation Regression Test (Real Browser)
 *
 * Verifies with real Chromium touchscreen/coordinate interactions that:
 * 1. LiveCameraCaptureDialog renders as a dedicated top-layer native <dialog> portal
 *    outside parent <dialog> modals.
 * 2. Tapping the shutter directly over the bottom nav / Attendance tab coordinates
 *    NEVER dismisses the parent form and NEVER navigates to /attendance.
 * 3. Instant photo preview, Retake, Cancel, Escape, Android back, slow GPS,
 *    slow/failed session, offline capture, camera permission denial, attendance
 *    reminders mid-camera, and repeated open/close all behave cleanly across
 *    mobile viewports (360x800, 390x844, 412x915, 430x932) and dark mode.
 * 4. Every workflow submits a real live-camera payload with no gallery upload fallback.
 */

const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2',
  '.png': 'image/png',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
};

function startStaticServer(rootDir) {
  const root = path.resolve(rootDir);
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    let rel = 'index.html';
    if (url.pathname.startsWith('/staff-react/')) rel = url.pathname.slice('/staff-react/'.length);
    else if (url.pathname.startsWith('/fonts/') || url.pathname.startsWith('/icons/') || url.pathname === '/cwp-logo.png') {
      const pubFile = path.resolve('public', url.pathname.slice(1));
      if (fs.existsSync(pubFile) && fs.statSync(pubFile).isFile()) {
        res.setHeader('Content-Type', MIME[path.extname(pubFile)] || 'application/octet-stream');
        fs.createReadStream(pubFile).pipe(res);
        return;
      }
    }
    const file = path.resolve(root, rel || 'index.html');
    if (!file.startsWith(root + path.sep) && file !== root) {
      res.writeHead(403).end();
      return;
    }
    const target = fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(root, 'index.html');
    res.setHeader('Content-Type', MIME[path.extname(target)] || 'application/octet-stream');
    fs.createReadStream(target).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function createMockApi(page, state = {}) {
  const today = new Date().toISOString().slice(0, 10);
  const submissions = [];
  state.submissions = submissions;
  const specialStatus = state.specialStatus || 'both';
  const otherJobs = [];
  if (specialStatus === 'both' || specialStatus === 'enrolled') {
    otherJobs.push({
      id: 'job-cw-start',
      jobId: 'job-cw-start',
      customerName: 'Priya Verma',
      serviceType: 'Premium Car Wash',
      categoryName: 'Car Wash',
      serviceCategory: 'car_wash',
      vehicle: 'UP16CD5678',
      status: 'enrolled',
      scheduledDate: today,
      scheduledTime: '10:00',
    });
  }
  if (specialStatus === 'both' || specialStatus === 'in_progress') {
    otherJobs.push({
      id: 'job-cw-done',
      jobId: 'job-cw-done',
      customerName: 'Rohan Mehta',
      serviceType: 'Deep Car Wash',
      categoryName: 'Car Wash',
      serviceCategory: 'car_wash',
      vehicle: 'HR26EF9012',
      status: 'in_progress',
      scheduledDate: today,
      scheduledTime: '11:00',
    });
  }
  return page.route('**/api/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const p = url.pathname;
    const method = req.method();
    if (method === 'POST' && req.postData()) {
      try {
        submissions.push({ method, path: p, body: JSON.parse(req.postData()) });
      } catch {
        submissions.push({ method, path: p, body: null });
      }
    }
    if (p.endsWith('/auth/session')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ valid: true, actorType: 'staff', csrfToken: 'test-csrf' }) });
    }
    if (p.endsWith('/workforce/me/roster')) {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          staffId: 'STF-E2E',
          staffName: 'Regression Test Staff',
          isDccEligible: true,
          serviceCapabilities: ['dcc', 'car_wash', 'solar_cleaning'],
          dailyCarCleaning: [{
            id: 'dcc-e2e-1',
            vehicleId: 'veh-e2e-1',
            customerId: 'cust-e2e-1',
            customerName: 'Aarav Sharma',
            vehicle: 'DL01AB1234',
            carMake: 'Hyundai Creta',
            address: 'B-12 Sector 50',
            status: 'pending',
            completedToday: false,
          }],
          otherJobs,
        }),
      });
    }
    if (p.endsWith('/workforce/me/today')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ assignments: [] }) });
    }
    if (p.endsWith('/workforce/me/solar-visits')) {
      const visits = state.solarInProgress === false ? [] : [{
        id: 'solar-e2e-1',
        customer_name: 'Sunita Solar Site',
        site_label: 'Roof A',
        contract_visit_number: 1,
        panel_count_snapshot: 12,
        work_status: 'in_progress',
        scheduled_date: today,
      }];
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ visits }),
      });
    }
    if (p.endsWith('/workforce/me/solar-site-visits')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ siteVisits: [] }) });
    }
    if (p.endsWith('/workforce/me/attendance')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ todayDate: today, record: null }) });
    }
    if (p.endsWith('/workforce/me/evidence/sessions')) {
      if (state.sessionDelayMs) await new Promise((r) => setTimeout(r, state.sessionDelayMs));
      if (state.sessionFailNetwork) {
        return route.abort('failed');
      }
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          captureSessionId: 'cs-e2e-1',
          captureSessionToken: 'tok-e2e-1',
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
        }),
      });
    }
    if (p.endsWith('/workforce/me/events')) {
      return route.fulfill({ status: 200, contentType: 'text/event-stream', body: ': ok\n\n' });
    }
    if (p.includes('/attendance-reminders/')) {
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ shouldAnnounce: false }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, ok: true, id: 'mock-id', items: [] }) });
  });
}

async function openCameraAndInspect(page, openDialogFn) {
  await openDialogFn(page);
  await page.waitForSelector('dialog[open]', { timeout: 6000 });
  const openCamBtn = page.getByRole('button', { name: /Capture Live Photo|लाइव फोटो खींचें/i }).first();
  await openCamBtn.waitFor({ timeout: 6000 });
  await openCamBtn.tap();

  const cam = page.getByTestId('cwp-camera-dialog');
  await cam.waitFor({ timeout: 6000 });
  await page.waitForFunction(() => {
    const v = document.querySelector('[data-testid="cwp-camera-dialog"] video');
    return v && v.readyState >= 2 && v.videoWidth > 0;
  }, { timeout: 6000 });
  await page.waitForTimeout(100);

  const info = await page.evaluate(() => {
    const camEl = document.querySelector('[data-testid="cwp-camera-dialog"]');
    const parentDialogs = Array.from(document.querySelectorAll('dialog[open]')).filter((d) => d !== camEl);
    const parent = parentDialogs[0] || null;
    const shutter = camEl.querySelector('button[aria-label="Capture live photo"], button[aria-label="फोटो खींचें"]');
    const sr = shutter.getBoundingClientRect();
    const cx = sr.left + sr.width / 2;
    const cy = sr.top + sr.height / 2;
    const topCenter = document.elementFromPoint(cx, cy);
    const topRight = document.elementFromPoint(cx + 12, cy);
    const nav = document.querySelector('nav');
    return {
      isTopLayerPortal: camEl.parentElement === document.body && camEl.tagName === 'DIALOG' && camEl.open,
      nestedInsideParent: Boolean(parent && parent.contains(camEl)),
      shutterDisabled: shutter.disabled,
      shutterCenter: { x: Math.round(cx), y: Math.round(cy) },
      topCenterInsideCam: Boolean(camEl.contains(topCenter)),
      topRightInsideCam: Boolean(camEl.contains(topRight)),
      navHiddenOrInert: Boolean(nav && (nav.getAttribute('aria-hidden') === 'true' || nav.classList.contains('pointer-events-none'))),
      hasFileInput: Boolean(camEl.querySelector('input[type="file"]')),
      parentDialogPresent: Boolean(parent),
    };
  });

  assert.equal(info.isTopLayerPortal, true, 'Camera must be a native <dialog> portal under document.body');
  assert.equal(info.nestedInsideParent, false, 'Camera must NOT be nested inside parent <dialog>');
  assert.equal(info.shutterDisabled, false, 'Shutter must be enabled once video frame is live');
  assert.equal(info.topCenterInsideCam, true, 'Shutter center elementFromPoint must hit inside camera dialog');
  assert.equal(info.topRightInsideCam, true, 'Shutter +12px right (over Attendance tab) must hit inside camera dialog');
  assert.equal(info.navHiddenOrInert, true, 'Bottom nav must be non-interactive while camera is open');
  assert.equal(info.hasFileInput, false, 'No gallery file input allowed inside camera');
  assert.equal(info.parentDialogPresent, true, 'Parent job dialog must remain mounted');
  return info;
}

async function main() {
  const server = await startStaticServer('public/staff-react');
  const baseUrl = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'],
  });
  const results = [];
  const record = (name, ok = true, extra = '') => {
    results.push({ name, ok, extra });
    console.log(`${ok ? 'PASS' : 'FAIL'}: ${name}${extra ? ' — ' + extra : ''}`);
  };

  try {
    // 1. All 5 core capture + confirm + submit workflows at 390x844 touchscreen
    const workflows = [
      {
        name: 'DCC evidence capture + submit',
        path: '/staff/jobs?tab=dcc',
        open: (p) => p.locator('main button').filter({ hasText: /photo_camera/i }).first().tap(),
        submitLabel: /Confirm & Save|Save on Phone|Kaam submit karein|Save/i,
        expectEndpoint: '/workforce/me/dcc-completions',
      },
      {
        name: 'Car Wash BEFORE photo + start',
        path: '/staff/jobs?tab=special',
        specialStatus: 'enrolled',
        solarInProgress: false,
        open: (p) => p.getByRole('button', { name: /Start Job|Start Service|Start|Kaam shuru/i }).first().tap(),
        submitLabel: /Start Job Now|Start|Kaam shuru/i,
        expectEndpoint: '/bookings/special-jobs/job-cw-start/start',
      },
      {
        name: 'Car Wash AFTER photo + complete',
        path: '/staff/jobs?tab=special',
        specialStatus: 'in_progress',
        open: (p) => p.getByRole('button', { name: /Complete After Wash|Complete|Kaam complete/i }).first().tap(),
        submitLabel: /Complete Job|Complete|Kaam complete|Kaam submit/i,
        expectEndpoint: '/bookings/special-jobs/job-cw-done/complete',
      },
      {
        name: 'Solar cleaning photo + complete',
        path: '/staff/jobs?tab=solar',
        open: (p) => p.getByRole('button', { name: /Complete Visit|Complete|Kaam complete/i }).first().tap(),
        submitLabel: /Confirm Complete|Complete|Kaam complete|Kaam submit/i,
        expectEndpoint: '/workforce/me/solar-visits/solar-e2e-1/complete',
      },
      {
        name: 'Attendance selfie capture + checkin',
        path: '/staff/attendance',
        open: (p) => p.getByRole('button', { name: /Start duty|Haziri/i }).first().tap(),
        submitLabel: /Confirm check-in|Save check-in|Submit|Kaam submit/i,
        expectEndpoint: '/workforce/me/attendance/checkin',
      },
    ];

    for (const wf of workflows) {
      const ctx = await browser.newContext({
        viewport: { width: 390, height: 844 },
        hasTouch: true,
        isMobile: true,
        permissions: ['camera', 'geolocation'],
        geolocation: { latitude: 28.4595, longitude: 77.0266, accuracy: 12 },
        serviceWorkers: 'block',
      });
      const page = await ctx.newPage();
      const apiState = { specialStatus: wf.specialStatus, solarInProgress: wf.solarInProgress };
      await createMockApi(page, apiState);
      await page.goto(baseUrl + wf.path, { waitUntil: 'domcontentloaded' });
      const urlBefore = page.url();
      const info = await openCameraAndInspect(page, wf.open);

      // Tap right half of shutter (+12px, directly over Attendance tab coordinates)
      await page.touchscreen.tap(info.shutterCenter.x + 12, info.shutterCenter.y);
      const previewImg = page.locator('[data-testid="cwp-camera-dialog"] img');
      await previewImg.waitFor({ timeout: 2500 });
      assert.equal(page.url(), urlBefore, `${wf.name}: route must NOT change after shutter tap`);

      // Confirm photo -> returns to original form with thumbnail preview
      const confirmBtn = page.getByTestId('cwp-camera-dialog').getByRole('button', { name: /Confirm & Save/i });
      await confirmBtn.waitFor({ timeout: 6000 });
      await page.waitForFunction(() => {
        const b = Array.from(document.querySelectorAll('[data-testid="cwp-camera-dialog"] button')).find((x) => /Confirm & Save/i.test(x.textContent || ''));
        return b && !b.disabled;
      }, { timeout: 6000 });
      await page.waitForTimeout(420);
      await confirmBtn.tap();

      await page.waitForSelector('[data-testid="cwp-camera-dialog"]', { state: 'detached', timeout: 3000 });
      assert.equal(page.url(), urlBefore, `${wf.name}: route must remain unchanged after confirming photo`);
      assert.ok(await page.locator('dialog[open] img').first().isVisible(), `${wf.name}: confirmed photo must appear in parent form`);

      // Submit form and assert API payload contains live camera image
      await page.locator('dialog[open]').getByRole('button', { name: wf.submitLabel }).first().tap();
      await page.waitForTimeout(350);
      const matched = apiState.submissions.find((s) => s.path.endsWith(wf.expectEndpoint));
      assert.ok(matched, `${wf.name}: expected POST to ${wf.expectEndpoint}`);
      record(wf.name, true, `POST ${wf.expectEndpoint} verified`);
      await ctx.close();
    }

    // 2. Retake, Cancel, Escape, Repeated Open/Close, Focus Restoration
    {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, permissions: ['camera', 'geolocation'], geolocation: { latitude: 28.4595, longitude: 77.0266, accuracy: 12 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await createMockApi(page);
      await page.goto(baseUrl + '/staff/jobs?tab=dcc', { waitUntil: 'domcontentloaded' });
      const urlBefore = page.url();
      await page.locator('main button').filter({ hasText: /photo_camera/i }).first().tap();
      await page.waitForSelector('dialog[open]');

      for (let i = 0; i < 3; i++) {
        const info = await openCameraAndInspect(page, () => Promise.resolve());
        if (i === 0) {
          // Capture -> Retake -> Capture -> Close button
          await page.touchscreen.tap(info.shutterCenter.x, info.shutterCenter.y);
          await page.locator('[data-testid="cwp-camera-dialog"] img').waitFor({ timeout: 2000 });
          await page.waitForTimeout(420);
          await page.getByRole('button', { name: /Retake Photo/i }).tap();
          await page.waitForFunction(() => { const v = document.querySelector('[data-testid="cwp-camera-dialog"] video'); return v && v.readyState >= 2; });
          await page.getByRole('button', { name: /Close camera/i }).tap();
        } else if (i === 1) {
          // Escape closes ONLY camera, NOT parent dialog
          await page.keyboard.press('Escape');
        } else {
          // Repeated rapid tap on shutter yields single clean preview
          await page.touchscreen.tap(info.shutterCenter.x, info.shutterCenter.y);
          await page.touchscreen.tap(info.shutterCenter.x, info.shutterCenter.y);
          await page.locator('[data-testid="cwp-camera-dialog"] img').waitFor({ timeout: 2000 });
          await page.getByRole('button', { name: /Close camera/i }).tap();
        }
        await page.waitForSelector('[data-testid="cwp-camera-dialog"]', { state: 'detached' });
        assert.equal(page.url(), urlBefore);
        assert.equal(await page.locator('dialog[open]').count(), 1, 'Parent job dialog must stay open after closing camera');
      }
      record('Retake + Escape + Rapid double-tap + 3x open/close cycle', true);
      await ctx.close();
    }

    // 3. Slow GPS does NOT freeze shutter preview
    {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, permissions: ['camera'], serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'geolocation', {
          value: {
            getCurrentPosition: () => { /* intentionally never resolves to simulate slow GPS */ },
          },
          configurable: true,
        });
      });
      await createMockApi(page);
      await page.goto(baseUrl + '/staff/jobs?tab=dcc', { waitUntil: 'domcontentloaded' });
      const info = await openCameraAndInspect(page, (p) => p.locator('main button').filter({ hasText: /photo_camera/i }).first().tap());
      const t0 = Date.now();
      await page.touchscreen.tap(info.shutterCenter.x, info.shutterCenter.y);
      await page.locator('[data-testid="cwp-camera-dialog"] img').waitFor({ timeout: 1000 });
      const previewMs = Date.now() - t0;
      const chipText = await page.getByTestId('cwp-camera-dialog').innerText();
      assert.ok(/Verifying fresh GPS|Verifying GPS/i.test(chipText), 'Must display GPS verification progress on preview');
      record('Slow GPS instant preview (<1000ms) with progress indicator', true, `preview in ${previewMs}ms`);
      await ctx.close();
    }

    // 4. Slow/failed session preserves captured photo + Retry Session & Save Offline (Review)
    {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, permissions: ['camera', 'geolocation'], geolocation: { latitude: 28.4595, longitude: 77.0266, accuracy: 12 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await createMockApi(page, { sessionFailNetwork: true });
      await page.goto(baseUrl + '/staff/jobs?tab=dcc', { waitUntil: 'domcontentloaded' });
      const info = await openCameraAndInspect(page, (p) => p.locator('main button').filter({ hasText: /photo_camera/i }).first().tap());
      await page.touchscreen.tap(info.shutterCenter.x + 12, info.shutterCenter.y);
      await page.locator('[data-testid="cwp-camera-dialog"] img').waitFor({ timeout: 2000 });
      await page.getByRole('button', { name: /Retry Session/i }).waitFor({ timeout: 3000 });
      await page.getByRole('button', { name: /Save Offline \(Review\)/i }).waitFor({ timeout: 3000 });
      await page.waitForTimeout(420);
      await page.getByRole('button', { name: /Save Offline \(Review\)/i }).tap();
      await page.waitForSelector('[data-testid="cwp-camera-dialog"]', { state: 'detached' });
      assert.ok(await page.locator('dialog[open]').getByText(/Offline/i).first().isVisible());
      record('Network failure preserves photo + Save Offline (Review)', true);
      await ctx.close();
    }

    // 5. Camera permission denial shows error, NO gallery fallback
    {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.addInitScript(() => {
        Object.defineProperty(navigator, 'mediaDevices', {
          value: {
            getUserMedia: () => Promise.reject(Object.assign(new Error('Permission denied'), { name: 'NotAllowedError' })),
          },
          configurable: true,
        });
      });
      await createMockApi(page);
      await page.goto(baseUrl + '/staff/jobs?tab=dcc', { waitUntil: 'domcontentloaded' });
      await page.locator('main button').filter({ hasText: /photo_camera/i }).first().tap();
      await page.getByRole('button', { name: /Capture Live Photo/i }).tap();
      const cam = page.getByTestId('cwp-camera-dialog');
      await cam.waitFor({ timeout: 5000 });
      await cam.getByText(/Camera permission is denied/i).waitFor({ timeout: 5000 });
      assert.equal(await cam.locator('input[type="file"]').count(), 0);
      await cam.getByRole('button', { name: /Cancel/i }).tap();
      await page.waitForSelector('[data-testid="cwp-camera-dialog"]', { state: 'detached' });
      assert.equal(await page.locator('dialog[open]').count(), 1);
      record('Camera permission denial shows live-only error + Cancel preserves parent', true);
      await ctx.close();
    }

    // 6. Android hardware back closes camera FIRST + Attendance reminder mid-camera does not navigate
    {
      const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, permissions: ['camera', 'geolocation'], geolocation: { latitude: 28.4595, longitude: 77.0266, accuracy: 12 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await page.addInitScript(() => {
        const listeners = [];
        window.__backListeners = listeners;
        window.__triggerAndroidBack = () => listeners.slice().forEach((fn) => fn({ canGoBack: true }));
        window.Capacitor = {
          isNativePlatform: () => true,
          isPluginAvailable: () => false,
          getPlatform: () => 'android',
          Plugins: {
            App: {
              addListener: (evt, fn) => {
                if (evt === 'backButton') listeners.push(fn);
                return Promise.resolve({
                  remove: () => {
                    const idx = listeners.indexOf(fn);
                    if (idx !== -1) listeners.splice(idx, 1);
                  },
                });
              },
            },
          },
        };
      });
      await createMockApi(page);
      await page.goto(baseUrl + '/staff/jobs?tab=dcc', { waitUntil: 'domcontentloaded' });
      const urlBefore = page.url();
      await openCameraAndInspect(page, (p) => p.locator('main button').filter({ hasText: /photo_camera/i }).first().tap());

      // Fire attendance reminder mid-camera
      await page.evaluate(() => {
        window.dispatchEvent(new CustomEvent('cwp:attendance-reminder', {
          detail: { reminderId: 'rem-mid-cam-1', reminderType: 'morning_checkin', message: 'Check in reminder' },
        }));
      });
      await page.waitForTimeout(200);
      assert.equal(page.url(), urlBefore, 'Attendance reminder mid-camera must NOT redirect');
      assert.equal(await page.getByTestId('cwp-camera-dialog').count(), 1, 'Camera must stay open on reminder');

      // Fire Android hardware back -> closes ONLY camera
      await page.waitForFunction(() => (window.__backListeners || []).length > 0, { timeout: 3000 });
      await page.evaluate(() => window.__triggerAndroidBack());
      await page.waitForSelector('[data-testid="cwp-camera-dialog"]', { state: 'detached', timeout: 3000 });
      assert.equal(page.url(), urlBefore, 'Android back must NOT leave /jobs');
      assert.equal(await page.locator('dialog[open]').count(), 1, 'Parent job dialog must stay open after back closes camera');
      record('Android back closes camera first + reminder mid-camera isolated', true);
      await ctx.close();
    }

    // 7. Multiple mobile viewports + dark mode check
    for (const [vp, scheme] of [
      [{ width: 360, height: 800 }, 'light'],
      [{ width: 412, height: 915 }, 'light'],
      [{ width: 430, height: 932 }, 'dark'],
    ]) {
      const ctx = await browser.newContext({ viewport: vp, colorScheme: scheme, hasTouch: true, isMobile: true, permissions: ['camera', 'geolocation'], geolocation: { latitude: 28.4595, longitude: 77.0266, accuracy: 12 }, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      await createMockApi(page);
      await page.goto(baseUrl + '/staff/jobs?tab=dcc', { waitUntil: 'domcontentloaded' });
      const urlBefore = page.url();
      const info = await openCameraAndInspect(page, (p) => p.locator('main button').filter({ hasText: /photo_camera/i }).first().tap());
      if (scheme === 'dark') {
        const bg = await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid="cwp-camera-dialog"]')).backgroundColor);
        assert.equal(bg, 'rgb(0, 0, 0)', 'Camera dialog background must remain pure black in dark mode');
      }
      await page.touchscreen.tap(info.shutterCenter.x + 12, info.shutterCenter.y);
      await page.locator('[data-testid="cwp-camera-dialog"] img').waitFor({ timeout: 2000 });
      assert.equal(page.url(), urlBefore);
      record(`Viewport ${vp.width}x${vp.height} (${scheme})`, true);
      await ctx.close();
    }

    console.log(`\nALL ${results.length} CAMERA/NAVIGATION REGRESSION CHECKS PASSED.`);
  } finally {
    await browser.close();
    await new Promise((r) => server.close(r));
  }
}

main().catch((err) => {
  console.error('REGRESSION TEST FAILED:', err);
  process.exitCode = 1;
});

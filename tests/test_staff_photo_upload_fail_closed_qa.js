/**
 * Comprehensive QA Suite: Staff App Photo Upload & Job Push Fail-Closed Integrity
 * Verifies both backend services (offlineSyncService, server.js endpoints) and
 * the built React Staff PWA (/staff) in headless Chromium across all modes:
 * - DCC Online & Offline + Car Not Present
 * - Special Jobs (Accept -> Start -> 2-step Proof Upload -> Complete)
 * - Attendance Check-In
 * - Client-side image compression, invalid file rejection, and sync_failed recovery
 */
'use strict';

const assert = require('node:assert');
const http = require('node:http');
const path = require('node:path');
const fs = require('node:fs');
const { chromium } = require('playwright');

process.env.NODE_ENV = 'test';
delete process.env.DATABASE_URL;
delete process.env.NEON_DATABASE_URL;

const offlineSyncService = require('../services/offlineSyncService');
const repos = require('../db/repositories/index');
const db = require('../db/index');

const DIST_DIR = path.resolve(__dirname, '..', 'public', 'staff-react');
const TINY_PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';

async function runBackendUnitTests() {
  console.log('\n--- 1. Backend offlineSyncService Fail-Closed & Photo Upload Tests ---');

  // Monkey-patch repos & db cleanly for isolated unit verification
  const origStaffFindCode = repos.staff.findByStaffCode;
  const origMutFind = repos.dccDailyJobs.findByClientMutationId;
  const origVehFind = repos.vehicles.findById;
  const origRouteStop = repos.routes.findActiveStopByVehicleId;
  const origDccFindDateVeh = repos.dccDailyJobs.findByDateAndVehicle;
  const origPunchDcc = repos.dccDailyJobs.punchDccJob;
  const origJobFind = repos.serviceJobs.findById;
  const origJobComplete = repos.serviceJobs.completeJob;
  const origDbConfigured = db.isConfigured;

  let punchCalls = [];
  let completeCalls = [];

  try {
    db.isConfigured = () => false;
    repos.staff.findByStaffCode = async () => ({
      id: 'stf-uuid-1',
      staff_code: 'STF01',
      name: 'Ramesh',
      is_active: true,
      can_dcc: true,
      can_car_wash: true,
    });
    repos.dccDailyJobs.findByClientMutationId = async () => null;
    repos.vehicles.findById = async () => ({
      id: 'veh-1',
      customer_id: 'cust-1',
      location_id: 'loc-1',
    });
    repos.routes.findActiveStopByVehicleId = async () => ({
      id: 'stop-1',
      route_id: 'route-1',
      booking_id: null,
      staff_id: 'stf-uuid-1',
    });
    repos.dccDailyJobs.findByDateAndVehicle = async () => null;
    repos.dccDailyJobs.punchDccJob = async (arg) => {
      punchCalls.push(arg);
      return { inserted: true, idempotent: false, job: { id: 'dcc-log-1', ...arg } };
    };
    repos.serviceJobs.findById = async () => ({
      id: 'job-1',
      assigned_staff_id: 'stf-uuid-1',
      service_category: 'car_wash',
      status: 'in_progress',
      customer_id: 'cust-1',
      after_photos: [],
    });
    repos.serviceJobs.completeJob = async (id, opts) => {
      completeCalls.push({ id, opts });
      return { id, status: 'completed', after_photos: opts.afterPhotos };
    };

    // 1a. DCC offline completion WITH photoBase64 + uploadPhotoFn -> uploads & saves URL
    punchCalls = [];
    const resOkDcc = await offlineSyncService.processCompletionBatch({
      staffCodeOrId: 'STF01',
      uploadPhotoFn: async () => 'https://cdn.example.com/dcc-proof.jpg',
      completions: [{
        clientMutationId: 'mut-dcc-ok',
        vehicleId: 'veh-1',
        photoBase64: TINY_PNG_BASE64,
        mimeType: 'image/png',
        requirePhoto: true,
        status: 'completed',
      }],
    });
    assert.strictEqual(resOkDcc.syncedCount, 1);
    assert.strictEqual(punchCalls.length, 1);
    assert.strictEqual(punchCalls[0].photoUrl, 'https://cdn.example.com/dcc-proof.jpg');
    console.log('  PASS: 1a. offlineSyncService uploads DCC photo and stores returned URL');

    // 1b. DCC offline completion when uploadPhotoFn FAILS -> returns error & NEVER calls punchDccJob
    punchCalls = [];
    const resFailUpload = await offlineSyncService.processCompletionBatch({
      staffCodeOrId: 'STF01',
      uploadPhotoFn: async () => { throw new Error('Storage write failed'); },
      completions: [{
        clientMutationId: 'mut-dcc-fail',
        vehicleId: 'veh-1',
        photoBase64: TINY_PNG_BASE64,
        mimeType: 'image/png',
        requirePhoto: true,
        status: 'completed',
      }],
    });
    assert.strictEqual(resFailUpload.syncedCount, 0);
    assert.strictEqual(resFailUpload.results[0].status, 'error');
    assert.ok(/Storage write failed/.test(resFailUpload.results[0].error));
    assert.strictEqual(punchCalls.length, 0, 'Job must NEVER be punched when photo upload fails');
    console.log('  PASS: 1b. offlineSyncService fails closed when DCC photo upload throws');

    // 1c. Special job offline completion WITH photos[] -> uploads & stores afterPhotos
    completeCalls = [];
    const resOkSpec = await offlineSyncService.processCompletionBatch({
      staffCodeOrId: 'STF01',
      uploadPhotoFn: async () => 'https://cdn.example.com/after-wash.jpg',
      completions: [{
        clientMutationId: 'mut-spec-ok',
        jobId: 'job-1',
        photos: [{ base64: TINY_PNG_BASE64, mimeType: 'image/png' }],
        requirePhoto: true,
        status: 'completed',
      }],
    });
    assert.strictEqual(resOkSpec.syncedCount, 1);
    assert.strictEqual(completeCalls.length, 1);
    assert.deepStrictEqual(completeCalls[0].opts.afterPhotos, ['https://cdn.example.com/after-wash.jpg']);
    console.log('  PASS: 1c. offlineSyncService uploads Special Job photos[] and saves afterPhotos');

    // 1d. Special job offline completion with requirePhoto=true and NO photo -> rejected
    completeCalls = [];
    const resNoPhotoSpec = await offlineSyncService.processCompletionBatch({
      staffCodeOrId: 'STF01',
      uploadPhotoFn: async () => 'https://cdn.example.com/never.jpg',
      completions: [{
        clientMutationId: 'mut-spec-missing',
        jobId: 'job-1',
        requirePhoto: true,
        status: 'completed',
      }],
    });
    assert.strictEqual(resNoPhotoSpec.syncedCount, 0);
    assert.strictEqual(resNoPhotoSpec.results[0].status, 'error');
    assert.strictEqual(completeCalls.length, 0, 'Job must NEVER complete without required photo');
    console.log('  PASS: 1d. offlineSyncService rejects requirePhoto=true without photo');
  } finally {
    repos.staff.findByStaffCode = origStaffFindCode;
    repos.dccDailyJobs.findByClientMutationId = origMutFind;
    repos.vehicles.findById = origVehFind;
    repos.routes.findActiveStopByVehicleId = origRouteStop;
    repos.dccDailyJobs.findByDateAndVehicle = origDccFindDateVeh;
    repos.dccDailyJobs.punchDccJob = origPunchDcc;
    repos.serviceJobs.findById = origJobFind;
    repos.serviceJobs.completeJob = origJobComplete;
    db.isConfigured = origDbConfigured;
  }
}

function startStaticServer(port) {
  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.json': 'application/manifest+json; charset=utf-8',
    '.png': 'image/png',
    '.woff2': 'font/woff2',
  };
  const server = http.createServer((req, res) => {
    const pathname = (req.url || '/').split('?')[0];
    if (pathname === '/staff/manifest.json') {
      res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8' });
      return fs.createReadStream(path.join(DIST_DIR, 'manifest.json')).pipe(res);
    }
    if (pathname === '/staff/sw.js') {
      res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8', 'Service-Worker-Allowed': '/staff' });
      return fs.createReadStream(path.join(DIST_DIR, 'sw.js')).pipe(res);
    }
    if (pathname === '/staff' || pathname.startsWith('/staff/')) {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return fs.createReadStream(path.join(DIST_DIR, 'index.html')).pipe(res);
    }
    if (pathname.startsWith('/staff-react/')) {
      const file = path.join(DIST_DIR, pathname.slice('/staff-react/'.length));
      if (fs.existsSync(file) && fs.statSync(file).isFile()) {
        res.writeHead(200, { 'Content-Type': mime[path.extname(file)] || 'application/octet-stream' });
        return fs.createReadStream(file).pipe(res);
      }
    }
    res.writeHead(404);
    res.end('Not found');
  });
  return new Promise((resolve) => server.listen(port, () => resolve(server)));
}

async function runBrowserFlowTests() {
  console.log('\n--- 2. Staff PWA Browser E2E: All Photo & Job Modes ---');
  const PORT = 4179;
  const BASE_URL = `http://localhost:${PORT}/staff`;
  const server = await startStaticServer(PORT);
  let browser;

  try {
    const chromePaths = [
      'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
      'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
    ];
    const executablePath = chromePaths.find((p) => fs.existsSync(p));
    browser = await chromium.launch({ headless: true, ...(executablePath ? { executablePath } : {}) });
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();

    let loggedIn = false;
    let failDccUpload = true;
    let failProofUpload = true;
    let failAttendanceUpload = true;
    let failSyncNext = false;
    const apiLog = [];

    const dccJobs = [
      {
        id: 'dj-1',
        dccJobId: 'dj-1',
        vehicleId: 'veh-101',
        customerId: 'cust-1',
        customerName: 'Vikram Joshi',
        customerPhone: '9876501111',
        vehicle: 'MH12XY9999',
        carMake: 'Tata Nexon',
        carColor: 'White',
        parkingDetails: 'Basement B1 Slot 14',
        address: 'Aundh, Pune',
        status: 'pending',
        completedToday: false,
        stopOrder: 1,
      },
      {
        id: 'dj-stopped',
        dccJobId: 'dj-stopped',
        vehicleId: 'veh-109',
        customerId: 'cust-9',
        customerName: 'Paused Customer',
        vehicle: 'MH12SP0001',
        address: 'Kothrud, Pune',
        status: 'auto_generated',
        serviceStatus: 'stopped',
        isStopped: true,
        stoppedReason: 'Customer on vacation',
        completedToday: false,
        stopOrder: 2,
      },
    ];
    const otherJobs = [
      {
        id: 'sj-1',
        jobId: 'sj-1',
        customerId: 'cust-2',
        customerName: 'Sneha Kulkarni',
        serviceType: 'Full Foam Wash',
        vehicle: 'MH12ZZ7777',
        address: 'Baner, Pune',
        status: 'assigned',
      },
    ];

    await page.route('**/api/v1/workforce/me/today*', async (route) => {
      return route.fulfill({
        status: loggedIn ? 200 : 401,
        contentType: 'application/json',
        body: JSON.stringify(loggedIn ? { success: true, data: { profile: { zoneId: 'ZONE-1' }, attendance: null } } : { success: false }),
      });
    });

    await page.route('**/api', async (route) => {
      const body = route.request().postDataJSON() || {};
      const action = body.action;
      apiLog.push({ action, body });

      if (action === 'verifyStaffPin') {
        loggedIn = true;
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          headers: { 'Set-Cookie': 'cwp_stf_csrf=csrf-ok; Path=/' },
          body: JSON.stringify({
            success: true,
            csrfToken: 'csrf-ok',
            staffId: 'stf-1',
            staffCode: 'STF01',
            staffName: 'Ramesh Kumar',
            staffPhone: '9876543210',
            isDccEligible: true,
            serviceCapabilities: ['dcc', 'car_washing'],
          }),
        });
      }

      if (!loggedIn) {
        return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ success: false, unauthorized: true, error: 'Unauthorized' }) });
      }

      if (action === 'getStaffAttendanceStatus') {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, todayDate: '2026-12-17', record: null }) });
      }

      if (action === 'getStaffData') {
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            staffId: 'STF01',
            staffName: 'Ramesh Kumar',
            staffPhone: '9876543210',
            isDccEligible: true,
            serviceCapabilities: ['dcc', 'car_washing'],
            dailyCarCleaning: dccJobs,
            otherJobs,
          }),
        });
      }

      if (action === 'submitStaffCheckIn') {
        if (failAttendanceUpload) {
          return route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ success: false, error: 'Selfie upload error: storage unavailable' }) });
        }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, record: { checkin_at: new Date().toISOString() } }) });
      }

      if (action === 'recordDailyCleanWithPhoto') {
        if (failDccUpload) {
          return route.fulfill({ status: 400, contentType: 'application/json', body: JSON.stringify({ success: false, error: 'Photo upload failed: invalid image' }) });
        }
        const jobStatus = body.status || (body.isNotPresent ? 'car_not_available' : 'completed');
        dccJobs[0].status = jobStatus;
        dccJobs[0].completedToday = true;
        dccJobs[0].photoUrl = 'https://cdn.example.com/dcc.jpg';
        dccJobs[0].completedAt = new Date().toISOString();
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, photoUrl: 'https://cdn.example.com/dcc.jpg' }) });
      }

      if (action === 'enrollSpecialJob') {
        otherJobs[0].status = 'enrolled';
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) });
      }

      if (action === 'startSpecialJob') {
        otherJobs[0].status = 'in_progress';
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) });
      }

      if (action === 'uploadSpecialJobProofPhotos') {
        if (failProofUpload) {
          return route.fulfill({ status: 502, contentType: 'application/json', body: JSON.stringify({ success: false, error: 'Cloudinary photo upload failed' }) });
        }
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, afterPhotos: ['https://cdn.example.com/after.jpg'] }) });
      }

      if (action === 'completeSpecialJob') {
        otherJobs[0].status = 'completed';
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) });
      }

      if (action === 'syncCompletions') {
        const results = (body.completions || []).map((c) => {
          if (failSyncNext) {
            return { status: 'error', mutationId: c.clientMutationId, error: 'Photo upload failed on sync' };
          }
          return { status: 'synced', mutationId: c.clientMutationId, logId: 'log-sync-1' };
        });
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, results }) });
      }

      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true }) });
    });

    // Login
    await page.goto(BASE_URL, { waitUntil: 'networkidle' });
    await page.fill('input[type="tel"]', '9876543210');
    await page.fill('input[type="password"]', '123456');
    await page.click('button[type="submit"]');
    await page.waitForSelector('text=Vikram Joshi');

    // A. Attendance upload failure shows inline error and NEVER marks Checked In
    await page.click('a:has-text("Attendance")');
    await page.waitForSelector('text=Check-In Gate');
    await page.setInputFiles('input[type="file"]', {
      name: 'selfie.png',
      mimeType: 'image/png',
      buffer: Buffer.from(TINY_PNG_BASE64, 'base64'),
    });
    await page.waitForSelector('text=Ready ·');
    await page.click('button:has-text("Submit Check-In")');
    await page.waitForSelector('text=Selfie upload error: storage unavailable');
    const attStatusText = await page.locator('body').innerText();
    assert.ok(attStatusText.includes('Not Checked In'), 'Attendance must stay Not Checked In after photo error');
    console.log('  PASS: A. Attendance photo error shows inline alert and does not mark Checked In');

    // B. Jobs -> Stopped DCC guard + Parking/Color/Call + Invalid non-image rejected
    await page.click('a:has-text("Jobs")');
    await page.waitForSelector('text=Vikram Joshi');
    await page.waitForSelector('text=Basement B1 Slot 14');
    await page.waitForSelector('button:has-text("Service Stopped")');
    const stoppedDisabled = await page.locator('button:has-text("Service Stopped")').isDisabled();
    assert.strictEqual(stoppedDisabled, true, 'Stopped DCC job button must be disabled');
    await page.locator('button:has-text("Capture Proof")').first().click();
    await page.setInputFiles('#dcc-proof-form input[type="file"]', {
      name: 'notes.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('not an image', 'utf8'),
    });
    await page.waitForSelector('text=Unsupported file type');
    console.log('  PASS: B. Invalid non-image file shows immediate inline error inside dialog');

    // C. Jobs -> DCC valid image, server photo upload fails -> modal stays OPEN, inline error visible, job NOT pushed, NO WhatsApp auto-trigger!
    await page.setInputFiles('#dcc-proof-form input[type="file"]', {
      name: 'clean.png',
      mimeType: 'image/png',
      buffer: Buffer.from(TINY_PNG_BASE64, 'base64'),
    });
    await page.waitForSelector('text=Ready ·');
    await page.click('button:has-text("Confirm & Save")');
    await page.waitForSelector('dialog[open] >> text=Photo upload failed: invalid image');
    assert.strictEqual(dccJobs[0].completedToday, false, 'DCC job must NOT be marked completed when upload fails');
    assert.strictEqual(await page.locator('text=Send Proof to WhatsApp Group').count(), 0, 'WhatsApp dialog must NOT auto-open on upload failure');
    // Retry now with failDccUpload = false -> succeeds without re-picking photo and auto-opens WhatsApp share dialog!
    failDccUpload = false;
    await page.click('button:has-text("Confirm & Save")');
    await page.waitForSelector('text=Server confirmed');
    await page.waitForSelector('dialog[open] >> text=Send Proof to WhatsApp Group');
    const waDialogText = await page.locator('dialog[open]').innerText();
    assert.ok(waDialogText.includes('Status : Car Cleaned'), 'WhatsApp dialog must show Car Cleaned status caption');
    await page.click('dialog[open] button:has-text("Done")');
    await page.waitForSelector('button:has-text("WhatsApp")');
    await page.locator('button:has-text("WhatsApp")').first().click();
    await page.waitForSelector('dialog[open] >> text=Send Proof to WhatsApp Group');
    await page.click('dialog[open] button:has-text("Done")');
    console.log('  PASS: C. DCC upload error keeps modal open + photo preserved + no WhatsApp trigger; retry succeeds & opens WhatsApp share');

    // D. Special Jobs -> Accept -> Start -> Upload fails -> Complete NEVER called!
    await page.click('button:has-text("Service Jobs")');
    await page.waitForSelector('text=Sneha Kulkarni');
    const startButtonsBeforeAccept = await page.locator('button:has-text("Start Job")').count();
    assert.strictEqual(startButtonsBeforeAccept, 0, 'Start Job must not show before Accept Job');
    await page.click('button:has-text("Accept Job")');
    await page.waitForSelector('button:has-text("Start Job")');
    await page.click('button:has-text("Start Job")');
    await page.waitForSelector('button:has-text("Start Job Now")');
    await page.click('button:has-text("Start Job Now")');
    await page.waitForSelector('button:has-text("Complete")');

    await page.click('button:has-text("Complete")');
    await page.setInputFiles('#special-complete-form input[type="file"]', {
      name: 'after.png',
      mimeType: 'image/png',
      buffer: Buffer.from(TINY_PNG_BASE64, 'base64'),
    });
    await page.waitForSelector('text=Ready ·');
    await page.click('button:has-text("Upload & Complete")');
    await page.waitForSelector('dialog[open] >> text=Cloudinary photo upload failed');
    const completeCallsAfterFail = apiLog.filter((c) => c.action === 'completeSpecialJob');
    assert.strictEqual(completeCallsAfterFail.length, 0, 'completeSpecialJob MUST NOT be called when proof upload fails');
    assert.strictEqual(otherJobs[0].status, 'in_progress', 'Special job must stay in_progress on photo error');

    // Retry when upload succeeds -> completes with afterPhotoUrls!
    failProofUpload = false;
    await page.click('button:has-text("Upload & Complete")');
    await page.waitForSelector('text=completed', { timeout: 5000 });
    const completeCallsAfterSuccess = apiLog.filter((c) => c.action === 'completeSpecialJob');
    assert.strictEqual(completeCallsAfterSuccess.length, 1);
    assert.deepStrictEqual(completeCallsAfterSuccess[0].body.afterPhotoUrls, ['https://cdn.example.com/after.jpg']);
    console.log('  PASS: D. Special Job 2-step upload blocks completion on upload error and sends confirmed URLs on retry');

    // E. Offline sync failure recovery: Today doesn't mark Done Today, Jobs enables Retake Photo, and offline save does NOT auto-trigger WhatsApp
    dccJobs[0].status = 'pending';
    dccJobs[0].completedToday = false;
    dccJobs[0].photoUrl = null;
    await page.click('button:has-text("Daily Route")');
    await page.click('button:has-text("Refresh")');
    await page.waitForSelector('button:has-text("Capture Proof")');

    failSyncNext = true;
    await context.setOffline(true);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    await page.locator('button:has-text("Capture Proof")').first().click();
    await page.setInputFiles('#dcc-proof-form input[type="file"]', {
      name: 'offline.png',
      mimeType: 'image/png',
      buffer: Buffer.from(TINY_PNG_BASE64, 'base64'),
    });
    await page.waitForSelector('text=Ready ·');
    await page.click('button:has-text("Save Offline")');
    await page.waitForSelector('text=Waiting for sync');
    assert.strictEqual(await page.locator('text=Send Proof to WhatsApp Group').count(), 0, 'Offline save must NOT auto-open WhatsApp dialog');

    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await page.waitForSelector('text=Photo upload failed on sync', { timeout: 10000 });
    await page.waitForSelector('button:has-text("Retake Photo")');

    await page.click('a:has-text("Today")');
    await page.waitForSelector('text=0 / 1 (0%)');
    console.log('  PASS: E. sync_failed item is NOT counted as Done Today and exposes Retake Photo recovery');

    // F. Mobile navigator.share auto-trigger on online Car Not Available completion
    dccJobs[0].status = 'pending';
    dccJobs[0].completedToday = false;
    dccJobs[0].photoUrl = null;
    await page.click('a:has-text("Jobs")');
    await page.click('button:has-text("Refresh")');
    await page.waitForSelector('button:has-text("Retake & Save Proof")');
    await page.evaluate(() => {
      window.__waShares = [];
      Object.defineProperty(navigator, 'userAgent', {
        value: 'Mozilla/5.0 (Linux; Android 14; Pixel 7) AppleWebKit/537.36 Chrome/120.0.0.0 Mobile Safari/537.36',
        configurable: true,
      });
      navigator.canShare = (data) => Boolean(data && Array.isArray(data.files) && data.files.length > 0);
      navigator.share = async (data) => {
        window.__waShares.push({
          text: data.text || '',
          fileCount: Array.isArray(data.files) ? data.files.length : 0,
          fileType: data.files?.[0]?.type || '',
          fileName: data.files?.[0]?.name || '',
        });
      };
    });
    await page.locator('button:has-text("Retake & Save Proof")').first().click();
    await page.check('#dcc-proof-form input[type="checkbox"]');
    await page.setInputFiles('#dcc-proof-form input[type="file"]', {
      name: 'missing.png',
      mimeType: 'image/png',
      buffer: Buffer.from(TINY_PNG_BASE64, 'base64'),
    });
    await page.waitForSelector('text=Ready ·');
    await page.click('button:has-text("Confirm & Save")');
    await page.waitForSelector('text=Car Not Present');
    await page.waitForFunction(() => Array.isArray(window.__waShares) && window.__waShares.length === 1);
    const shareCalls = await page.evaluate(() => window.__waShares);
    assert.strictEqual(shareCalls[0].fileCount, 1, 'navigator.share must receive 1 proof image File');
    assert.ok(shareCalls[0].text.includes('Status : Car Not Available'), `Expected Car Not Available caption, got: ${shareCalls[0].text}`);
    assert.ok(shareCalls[0].text.includes('MH12XY9999'), 'Caption must include vehicle number');
    await page.waitForSelector('button:has-text("WhatsApp")');
    console.log('  PASS: F. Online Car Not Available auto-triggers native navigator.share with photo File & status caption');

    console.log('\nALL STAFF PHOTO UPLOAD FAIL-CLOSED QA CHECKS PASSED!');
  } finally {
    if (browser) await browser.close();
    server.close();
  }
}

(async () => {
  await runBackendUnitTests();
  await runBrowserFlowTests();
})().catch((err) => {
  console.error('\n❌ STAFF PHOTO FAIL-CLOSED QA FAILED:', err);
  process.exit(1);
});

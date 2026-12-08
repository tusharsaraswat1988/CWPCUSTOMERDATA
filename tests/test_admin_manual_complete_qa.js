'use strict';

const assert = require('assert');
const fs = require('fs');
const http = require('http');
const path = require('path');

process.env.NODE_ENV = 'test';
process.env.DATA_FILE = path.join(__dirname, `temp_manual_complete_${Date.now()}.json`);

const { server, createAdminSession, recordAdminSession } = require('../server');
const bookingService = require('../services/bookingService');

function postJson(port, bodyObj, headers = {}) {
  return new Promise((resolve, reject) => {
    const raw = JSON.stringify(bodyObj);
    const req = http.request(
      {
        hostname: '127.0.0.1',
        port,
        path: '/api',
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(raw),
          ...headers
        }
      },
      (res) => {
        let data = '';
        res.on('data', (chunk) => { data += chunk; });
        res.on('end', () => {
          try {
            resolve({ statusCode: res.statusCode, json: JSON.parse(data || '{}'), raw: data });
          } catch (_) {
            resolve({ statusCode: res.statusCode, json: {}, raw: data });
          }
        });
      }
    );
    req.on('error', reject);
    req.write(raw);
    req.end();
  });
}

async function run() {
  console.log('===============================================================');
  console.log('🧪 RUNNING ADMIN MANUAL COMPLETED ENTRY QA TESTS');
  console.log('===============================================================');

  let srv = null;
  try {
    // 1. Verify UI DOM & JS contracts
    const html = fs.readFileSync(path.join(__dirname, '../public/admin-v2/index.html'), 'utf8');
    const bookingsJs = fs.readFileSync(path.join(__dirname, '../public/admin-v2/js/v2-bookings.js'), 'utf8');
    const sjJs = fs.readFileSync(path.join(__dirname, '../public/admin-v2/js/v2-special-jobs.js'), 'utf8');

    assert(html.includes('id="v2BkCreateMarkCompleted"'), 'index.html missing v2BkCreateMarkCompleted');
    assert(html.includes('id="v2BkCreateAfterPhoto"'), 'index.html missing v2BkCreateAfterPhoto');
    assert(html.includes('id="v2SjStatusStaffWrap"'), 'index.html missing v2SjStatusStaffWrap');
    assert(html.includes('id="v2SjStatusDateWrap"'), 'index.html missing v2SjStatusDateWrap');
    assert(html.includes('id="v2SjStatusPhotoWrap"'), 'index.html missing v2SjStatusPhotoWrap');
    assert(html.includes('v2-bookings.js?v=2.3.17'), 'index.html missing bumped v2-bookings.js?v=2.3.17');
    assert(html.includes('v2-special-jobs.js?v=2.2.4'), 'index.html missing bumped v2-special-jobs.js?v=2.2.4');
    assert(bookingsJs.includes('markCompleted') && bookingsJs.includes('manual-complete'), 'v2-bookings.js missing manual-complete logic');
    assert(sjJs.includes('admin_complete') && sjJs.includes('adminManualOverride: true'), 'v2-special-jobs.js missing admin_complete logic');
    console.log('✅ PASS: 1. Admin V2 HTML/JS contracts & cache-busters verified');

    // 2. bookingService.createBooking with markCompleted: true (local fallback mode)
    bookingService.__resetLocalStore();
    const created = await bookingService.createBooking({
      customerId: 'cust_manual_1',
      serviceCategoryId: 'solar_cleaning',
      serviceType: 'Solar Panel Cleaning',
      panelCount: 8,
      scheduledDate: '2026-12-08',
      markCompleted: true,
      completionNotes: 'Staff cleaned 8 panels manually'
    }, 'admin');

    assert.strictEqual(created.success, true);
    assert.strictEqual(created.job.status, 'completed');
    assert.strictEqual(created.job.entitlement_consumed, true);
    assert(created.job.completed_at, 'completed_at should be set');
    assert.strictEqual(created.job.completion_notes, 'Staff cleaned 8 panels manually');
    console.log('✅ PASS: 2. bookingService.createBooking(markCompleted: true) creates completed job');

    // 3. HTTP Server API: admin login -> createServiceBooking(markCompleted) & completeSpecialJob(adminManualOverride)
    srv = await new Promise((resolve) => {
      const s = server.listen(0, '127.0.0.1', () => resolve(s));
    });
    const port = srv.address().port;

    const token = createAdminSession('admin');
    recordAdminSession(token);
    assert(token, 'Admin token should be issued');

    // 3a. Create a manual completed booking directly via createServiceBooking
    const manualCreateRes = await postJson(port, {
      action: 'createServiceBooking',
      bookingData: {
        customerId: 'cust_manual_1',
        serviceCategoryId: 'solar_cleaning',
        serviceType: 'Solar Panel Cleaning',
        panelCount: 8,
        scheduledDate: '2026-12-08',
        markCompleted: true,
        completionNotes: 'Direct manual entry by admin'
      }
    }, { Authorization: `Bearer ${token}` });
    assert.strictEqual(manualCreateRes.statusCode, 200, `manual createServiceBooking failed: ${manualCreateRes.raw}`);
    assert.strictEqual(manualCreateRes.json.booking.status, 'completed');
    console.log('✅ PASS: 3a. createServiceBooking(markCompleted: true) via HTTP returns completed booking');

    // 3b. Seed an assigned (non-in_progress) special job via assignSpecialJob
    const assignRes = await postJson(port, {
      action: 'assignSpecialJob',
      jobData: {
        customer_id: 'cust_manual_1',
        service_category: 'solar',
        assigned_staff_id: 'STF_OLD',
        after_photos: []
      }
    }, { Authorization: `Bearer ${token}` });
    assert.strictEqual(assignRes.statusCode, 200, `assignSpecialJob failed: ${assignRes.raw}`);
    const seededJobId = assignRes.json.job.id;

    // 3c. Strict completeSpecialJob without adminManualOverride -> must still reject 409
    const strictRes = await postJson(port, {
      action: 'completeSpecialJob',
      jobId: seededJobId,
      notes: 'Try strict'
    }, { Authorization: `Bearer ${token}` });
    assert.strictEqual(strictRes.statusCode, 409, `Expected 409 for strict completeSpecialJob on assigned job, got ${strictRes.statusCode}`);
    console.log('✅ PASS: 3b. Strict completeSpecialJob still rejects non-in_progress jobs (409)');

    // 3d. Admin manual completeSpecialJob WITH adminManualOverride: true -> succeeds without after-photo
    const manualRes = await postJson(port, {
      action: 'completeSpecialJob',
      jobId: seededJobId,
      adminManualOverride: true,
      staffId: 'STF_NEW',
      completedAt: '2026-12-08T12:00:00+05:30',
      completionNotes: 'Completed by staff yesterday'
    }, { Authorization: `Bearer ${token}` });
    assert.strictEqual(manualRes.statusCode, 200, `Expected 200 for adminManualOverride, got ${manualRes.statusCode}: ${manualRes.raw}`);
    assert.strictEqual(manualRes.json.success, true);
    assert.strictEqual(manualRes.json.job.status, 'completed');
    assert.strictEqual(manualRes.json.job.completion_notes, 'Completed by staff yesterday');
    console.log('✅ PASS: 3c. completeSpecialJob(adminManualOverride: true) completes scheduled job without photo');

    console.log('===============================================================');
    console.log('🎉 ALL ADMIN MANUAL COMPLETE QA TESTS PASSED!');
    console.log('===============================================================');
  } finally {
    if (srv) srv.close();
    if (fs.existsSync(process.env.DATA_FILE)) {
      fs.unlinkSync(process.env.DATA_FILE);
    }
  }
}

run().catch((err) => {
  console.error('❌ TEST FAILED:', err);
  process.exit(1);
});

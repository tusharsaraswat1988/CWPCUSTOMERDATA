'use strict';

/**
 * U9 — Comprehensive Chromium/Playwright Mobile & Desktop UX Verification
 * Runs against the real built public/admin-react bundle via local HTTP server
 * with mocked /api/v1/ai/* responses covering all owner UX flows at 6 viewports:
 *   320px, 360px, 390px, 768px, 1024px, 1440px
 *
 * Also checks HTTP serving of /icons/cwp-notification-badge-v1.png & icon-v1.png.
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const OP_ID = '66666666-6666-4666-8666-666666666666';
const OP_EXPIRED = '66666666-6666-4666-8666-666666666667';
const OP_DONE = '66666666-6666-4666-8666-666666666668';
const BU_ID = '33333333-3333-4333-8333-333333333333';
const CUST_ID = '55555555-5555-4555-8555-555555555555';
const VIEWPORTS = [
  { width: 320, height: 640 },
  { width: 360, height: 740 },
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1024, height: 768 },
  { width: 1440, height: 900 },
];

const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'public', 'admin-react');
const SHOT_DIR = path.join(__dirname, 'screenshots');
fs.mkdirSync(SHOT_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.json': 'application/json',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.ico': 'image/x-icon',
};

function startStaticServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      if (urlPath.startsWith('/icons/')) {
        const fp = path.join(ROOT, 'icons', path.basename(urlPath));
        if (fs.existsSync(fp)) {
          res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' });
          return fs.createReadStream(fp).pipe(res);
        }
        res.writeHead(404);
        return res.end('Not found');
      }
      if (urlPath === '/cwp-logo.png') {
        res.writeHead(200, { 'Content-Type': 'image/png' });
        return fs.createReadStream(path.join(ROOT, 'cwp-logo.png')).pipe(res);
      }
      if (urlPath === '/admin-sw.js') {
        res.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
        return fs.createReadStream(path.join(ROOT, 'admin-sw.js')).pipe(res);
      }
      if (urlPath === '/admin/manifest.json') {
        res.writeHead(200, { 'Content-Type': 'application/json' });
        return fs.createReadStream(path.join(ROOT, 'admin-manifest.json')).pipe(res);
      }
      if (urlPath.startsWith('/admin-react/')) {
        const rel = urlPath.slice('/admin-react/'.length);
        const fp = path.join(DIST, rel);
        if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
          res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' });
          return fs.createReadStream(fp).pipe(res);
        }
      }
      if (urlPath.startsWith('/admin/assets/')) {
        const rel = urlPath.slice('/admin/assets/'.length);
        const fp = path.join(DIST, 'assets', rel);
        if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
          res.writeHead(200, { 'Content-Type': MIME[path.extname(fp)] || 'application/octet-stream' });
          return fs.createReadStream(fp).pipe(res);
        }
      }
      if (urlPath === '/api/admin-realtime-stream') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
        res.write(': ok\n\n');
        return;
      }
      // SPA fallback for /admin/*
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return fs.createReadStream(path.join(DIST, 'index.html')).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

function buildMockReview(status = 'pending_approval', extra = {}) {
  const now = new Date();
  const isCompleted = status === 'completed';
  const isExpired = status === 'expired';
  const isRejected = status === 'rejected';
  return {
    operationId: extra.operationId || OP_ID,
    summary: 'Update existing customer profile',
    changes: [{ label: 'Mobile', value: '9888811111 → 9999911111' }],
    risk: 'medium',
    riskTier: 'R2',
    policyVersion: 'v1',
    reversible: true,
    materialSideEffects: [],
    businessUnitId: BU_ID,
    businessUnitName: 'CWP Detailers',
    agentName: 'ChatGPT',
    occurredAt: new Date(now.getTime() - 2 * 60_000).toISOString(),
    expiresAt: new Date(now.getTime() + (isExpired ? -60_000 : 45 * 60_000)).toISOString(),
    proposalExpired: isExpired,
    approvalExpired: false,
    status: isRejected || isExpired ? 'blocked' : status,
    locked: false,
    approvalEnabled: status === 'pending_approval',
    canExecuteAfterApproval: status === 'pending_approval',
    executionEnabled: false,
    reminderMeta: {
      reminderCount: extra.reminderCount || 0,
      maxReminders: 3,
      cooldownSeconds: 120,
      cooldownUntil: null,
      canRemind: status === 'pending_approval',
    },
    businessReview: {
      template: 'customer_update',
      title: 'Update Customer Mobile Number',
      categoryLabel: 'Customer Management',
      businessUnitName: 'CWP Detailers',
      status,
      statusLabel: isCompleted ? 'Successfully completed' : isExpired ? 'Expired' : isRejected ? 'Rejected by owner' : 'Awaiting approval',
      riskLabel: 'Moderate impact',
      riskExplanation: 'Moderate-impact change affecting customer contact details.',
      reversibleLabel: 'Changes can be updated later',
      entity: { name: 'Rahul Sharma', code: 'CUST-105', type: 'Customer', status: 'Active', phone: '9888811111' },
      changes: [
        { fieldKey: 'phone', label: 'Mobile number', before: '9888811111', after: '9999911111', mode: 'replace' },
      ],
      noteChange: null,
      communication: null,
      impacts: ["The record's primary registered mobile number will change. Future reminders and lookups will use the new number."],
      warnings: [],
      staleSnapshot: false,
      targetMissing: false,
      requestMeta: {
        agentName: 'ChatGPT',
        occurredAt: new Date(now.getTime() - 2 * 60_000).toISOString(),
        occurredAtIst: '01 Jan 2027, 01:20 pm IST',
        expiresAt: new Date(now.getTime() + 45 * 60_000).toISOString(),
        expiresAtIst: '01 Jan 2027, 02:18 pm IST',
      },
    },
    businessReceipt: isCompleted
      ? {
          outcome: 'completed',
          outcomeLabel: 'Successfully Completed',
          headline: 'Update Customer Mobile Number',
          summary: 'Customer record updated successfully in CWP Detailers.',
          entityName: 'Rahul Sharma',
          entityCode: 'CUST-105',
          customerId: CUST_ID,
          customerCode: 'CUST-105',
          agentName: 'ChatGPT',
          authorizationMode: 'Owner passkey approval',
          executedAtIst: '01 Jan 2027, 01:25 pm IST',
          dataChanged: true,
          changedItems: [{ label: 'Mobile number', value: '9999911111' }],
          nextActionLabel: 'Open Customer CUST-105',
        }
      : null,
    technicalDetails: {
      operationId: extra.operationId || OP_ID,
      capabilityKey: 'crm.customers.update',
      riskTier: 'R2',
      policyVersion: 'v1',
      actionDigestPrefix: 'abcdef123456',
      status: isRejected || isExpired ? 'blocked' : status,
    },
  };
}

async function run() {
  const { server, baseUrl } = await startStaticServer();
  const browser = await chromium.launch();
  const pageErrors = [];
  let opStatus = 'pending_approval';
  let remindCalls = 0;

  try {
    // Verify notification icon HTTP serving
    const ctx0 = await browser.newContext();
    const badgeResp = await ctx0.request.get(`${baseUrl}/icons/cwp-notification-badge-v1.png`);
    assert.equal(badgeResp.status(), 200);
    assert.ok((badgeResp.headers()['content-type'] || '').includes('image/png'));
    const iconResp = await ctx0.request.get(`${baseUrl}/icons/cwp-notification-icon-v1.png`);
    assert.equal(iconResp.status(), 200);
    assert.ok((iconResp.headers()['content-type'] || '').includes('image/png'));
    await ctx0.close();
    console.log('PASS HTTP check for versioned CWP notification badge & icon');

    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.route('**/api/v1/**', async (route) => {
      const url = new URL(route.request().url());
      const p = url.pathname;
      const method = route.request().method();
      const ok = (data) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });

      if (p === '/api/v1/auth/session') {
        return ok({
          valid: true,
          csrfToken: 'test-csrf',
          actorType: 'admin',
          username: 'owner',
          role: 'superadmin',
          isSuperadmin: true,
          permissions: ['*', 'org.read', 'admin.users.manage'],
        });
      }
      if (p === '/api/v1/notifications') return ok({ notifications: [], unreadCount: 0 });
      if (p === '/api/v1/ai/security') return ok({ locked: false, executionEnabled: true, updated_at: new Date().toISOString() });
      if (p === '/api/v1/ai/overview') return ok({ gatewayMode: 'read_and_approved_crm', agentCounts: [], capabilityCounts: [], operationCounts: [], requirementCounts: [] });
      if (p === '/api/v1/ai/approvals/pending-count') {
        return ok({ pendingCount: opStatus === 'pending_approval' ? 1 : 0, pendingSingleCount: opStatus === 'pending_approval' ? 1 : 0, pendingBatchCount: 0, locked: false });
      }
      if (p === '/api/v1/ai/approvals' && method === 'GET') {
        return ok({
          approvals: [
            {
              id: OP_ID,
              capability_key: 'crm.customers.update',
              business_title: 'Update Customer Mobile Number',
              business_summary: 'Update existing customer profile',
              entity_name: 'Rahul Sharma',
              entity_code: 'CUST-105',
              change_preview: 'Change mobile number',
              provider_name: 'ChatGPT',
              business_unit: 'CWP Detailers',
              occurred_at: new Date(Date.now() - 120_000).toISOString(),
              expires_at: new Date(Date.now() + 2700_000).toISOString(),
              status: opStatus === 'rejected' ? 'blocked' : opStatus,
              effective_status: opStatus,
              can_remind: opStatus === 'pending_approval',
              reminder_count: remindCalls,
              max_reminders: 3,
              business_receipt: opStatus === 'completed' ? buildMockReview('completed').businessReceipt : null,
            },
            {
              id: OP_EXPIRED,
              capability_key: 'crm.customers.update',
              business_title: 'Update Customer Email',
              entity_name: 'Priya Verma',
              entity_code: 'CUST-108',
              change_preview: 'Change email address',
              provider_name: 'ChatGPT',
              business_unit: 'CWP Detailers',
              occurred_at: new Date(Date.now() - 7200_000).toISOString(),
              status: 'blocked',
              effective_status: 'expired',
              latest_event_kind: 'approval_expired',
            },
            {
              id: OP_DONE,
              capability_key: 'crm.customers.create',
              business_title: 'Create New Customer',
              entity_name: 'Amit Kumar',
              entity_code: 'CUST-112',
              provider_name: 'ChatGPT',
              business_unit: 'CWP Detailers',
              occurred_at: new Date(Date.now() - 3600_000).toISOString(),
              finished_at: new Date(Date.now() - 3500_000).toISOString(),
              status: 'completed',
              effective_status: 'completed',
              business_receipt: buildMockReview('completed', { operationId: OP_DONE }).businessReceipt,
            },
          ],
          limit: 100,
        });
      }
      if (p === `/api/v1/ai/approvals/${OP_ID}/review`) return ok(buildMockReview(opStatus));
      if (p === `/api/v1/ai/approvals/${OP_EXPIRED}/review`) return ok(buildMockReview('expired', { operationId: OP_EXPIRED }));
      if (p === `/api/v1/ai/approvals/${OP_ID}/remind` && method === 'POST') {
        remindCalls++;
        return ok({ status: 'queued', deliveryStatus: 'provider_accepted', message: 'Reminder notification accepted by push provider. Physical delivery depends on your device connection.', reminderNumber: remindCalls });
      }
      if (p === `/api/v1/ai/approvals/${OP_ID}/reject` && method === 'POST') {
        opStatus = 'rejected';
        return ok({ rejected: true });
      }
      if (p === `/api/v1/ai/activity/${OP_ID}/events`) return ok({ events: [] });
      if (p === '/api/v1/ai/batches') {
        return ok({
          enabled: false,
          maxBatchSize: 10,
          batches: [
            {
              id: '99999999-9999-4999-8999-999999999999',
              item_count: 2,
              execution_mode: 'atomic',
              effective_risk_tier: 'R2',
              status: 'pending_approval',
              created_at: new Date().toISOString(),
              items: [],
              businessPresentation: {
                executionModeLabel: 'All changes must succeed together.',
                executionModeShort: 'All together',
                statusLabel: 'Awaiting approval',
                completedCount: 0,
                failedCount: 0,
                skippedCount: 0,
                items: [
                  { seq: 1, operationId: OP_ID, title: 'Update Customer Mobile Number', entityName: 'Rahul Sharma', entityCode: 'CUST-105', statusLabel: 'Pending', itemStatus: 'pending' },
                ],
              },
            },
          ],
        });
      }
      if (p.startsWith('/api/v1/ai/')) return ok({});
      return ok({});
    });

    // 1. Mobile Approval Screen (/admin/approve/:id) at 390px
    await page.goto(`${baseUrl}/admin/approve/${OP_ID}`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: 'Update Customer Mobile Number' }).waitFor({ timeout: 10_000 });
    const mainText = await page.locator('main').innerText();
    assert.ok(mainText.includes('Rahul Sharma'), 'Customer name must appear');
    assert.ok(mainText.includes('CUST-105'), 'Customer code must appear');
    assert.ok(mainText.includes('9888811111') && mainText.includes('9999911111'), 'Before/after mobile must appear');
    assert.ok(!mainText.includes(OP_ID), 'Raw operation UUID must NOT appear in collapsed primary view');
    assert.ok(!mainText.includes(BU_ID), 'Raw BU UUID must NOT appear in collapsed primary view');
    assert.ok(!mainText.includes('crm.customers.update'), 'Raw capability key must NOT appear in collapsed primary view');

    await page.screenshot({ path: path.join(SHOT_DIR, 'u3_mobile_approval_390.png'), fullPage: true });

    // Expand Technical Details
    await page.getByText('Technical Details').click();
    assert.ok((await page.locator('main').innerText()).includes('crm.customers.update'), 'Technical details should show capability key when expanded');

    // Remind Me button feedback
    await page.getByRole('button', { name: 'Remind Me' }).click();
    await page.getByText(/accepted by push provider/i).waitFor({ timeout: 5_000 });

    // Responsive overflow check across all 6 viewports on Mobile Approval page
    for (const vp of VIEWPORTS) {
      await page.setViewportSize(vp);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      assert.equal(overflow, false, `Horizontal overflow detected on /admin/approve at ${vp.width}x${vp.height}`);
    }
    console.log('PASS [U3] Mobile Approval screen UX, business language, Technical Details, Remind Me & 6-viewport responsiveness');

    // 2. Approval Inbox (/admin/ai-intelligence?tab=approvals) + Global Header Indicator
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${baseUrl}/admin/ai-intelligence?tab=approvals`, { waitUntil: 'networkidle' });
    await page.getByText('Approval Inbox').first().waitFor({ timeout: 10_000 });
    await page.getByText('Rahul Sharma').first().waitFor({ timeout: 5_000 });
    await page.getByText('All changes must succeed together.').waitFor({ timeout: 5_000 });
    // Global pending approval pill visible in Admin header
    const headerPill = page.getByRole('link', { name: /1 pending AI approval/i });
    await headerPill.waitFor({ timeout: 5_000 });
    await page.screenshot({ path: path.join(SHOT_DIR, 'u4_approval_inbox_390.png'), fullPage: true });

    // Check History tab & Expired filtering
    await page.getByRole('tab', { name: 'History' }).click();
    await page.getByText('Priya Verma').first().waitFor({ timeout: 5_000 });
    await page.getByText('Amit Kumar').first().waitFor({ timeout: 5_000 });

    // Responsive overflow check across all 6 viewports on Approval Inbox
    for (const vp of VIEWPORTS) {
      await page.setViewportSize(vp);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      assert.equal(overflow, false, `Horizontal overflow detected on Approval Inbox at ${vp.width}x${vp.height}`);
    }
    await page.setViewportSize({ width: 1280, height: 800 });
    await page.getByRole('tab', { name: /Pending/i }).click();
    await page.screenshot({ path: path.join(SHOT_DIR, 'u4_approval_inbox_1280.png'), fullPage: true });

    // Reject flow via mobile approval page updates state & shows Rejected screen
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${baseUrl}/admin/approve/${OP_ID}`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Reject Request' }).click();
    await page.getByRole('button', { name: 'Confirm Reject' }).click();
    await page.getByText('Rejected by Owner').first().waitFor({ timeout: 5_000 });

    assert.equal(pageErrors.length, 0, `Unexpected page errors: ${pageErrors.join('; ')}`);
    console.log('PASS [U4/U5/U9] Approval Inbox, global header indicator, history filters, batch language, reject flow & 6-viewport checks');
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

'use strict';

/**
 * Playwright Mobile & Desktop Verification for Batch Approval Gateway UX:
 * - /admin/approve-batch/:batchId (standalone mobile screen)
 * - /admin/ai-intelligence?tab=approvals (integrated Pending + History Inbox)
 * Viewports: 320, 360, 390, 412, 768, 1440 px
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { chromium } = require('playwright');

const BATCH_ID = '77777777-7777-4777-8777-777777777777';
const OP1 = '66666666-6666-4666-8666-666666666601';
const OP2 = '66666666-6666-4666-8666-666666666602';
const VIEWPORTS = [
  { width: 320, height: 640 },
  { width: 360, height: 740 },
  { width: 390, height: 844 },
  { width: 412, height: 915 },
  { width: 768, height: 1024 },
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
      if (urlPath.startsWith('/admin/assets/') || urlPath.startsWith('/admin-react/assets/')) {
        const rel = urlPath.replace(/^\/admin(?:-react)?\/assets\//, '');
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
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      return fs.createReadStream(path.join(DIST, 'index.html')).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, baseUrl: `http://127.0.0.1:${server.address().port}` });
    });
  });
}

function buildMockBatchReview(status = 'pending_approval') {
  const now = Date.now();
  return {
    batchId: BATCH_ID,
    status,
    effectiveStatus: status,
    statusLabel: status === 'rejected' ? 'Rejected by owner' : 'Awaiting approval',
    source: 'mcp',
    purpose: 'Add follow-up notes for two morning wash customers',
    executionMode: 'atomic',
    executionModeShort: 'All together',
    executionModeLabel: 'All changes must succeed together.',
    effectiveRiskTier: 'R2',
    riskLabel: 'Moderate impact',
    itemCount: 2,
    completedCount: 0,
    failedCount: 0,
    skippedCount: 0,
    businessUnitName: 'CWP Detailers',
    agentName: 'ChatGPT',
    createdAt: new Date(now - 90_000).toISOString(),
    expiresAt: new Date(now + 480_000).toISOString(),
    locked: false,
    digestValid: true,
    epochValid: true,
    expired: false,
    hasBlockedOrStale: false,
    approvalEnabled: status === 'pending_approval',
    reminderMeta: { reminderCount: 0, maxReminders: 3, cooldownUntil: null, canRemind: status === 'pending_approval' },
    items: [
      {
        seq: 1,
        operationId: OP1,
        itemStatus: 'pending',
        riskTier: 'R1',
        businessReview: {
          title: 'Update Customer Notes',
          businessUnitName: 'CWP Detailers',
          entity: { name: 'Rohan Mehta', code: 'CUST-201', type: 'Customer', status: 'Active' },
          changes: [{ fieldKey: 'notes', label: 'Notes', before: 'Prefers morning slot', after: 'Prefers morning slot\nCall Friday 9am', mode: 'append', modeLabel: 'Appends to existing notes (existing text preserved)' }],
          noteChange: { mode: 'append', modeLabel: 'Appends to existing notes (existing text preserved)', existingNotes: 'Prefers morning slot', addedText: 'Call Friday 9am', proposedNotes: 'Prefers morning slot\nCall Friday 9am' },
          impacts: ['Existing notes will be preserved and new text appended.'],
          warnings: [],
        },
      },
      {
        seq: 2,
        operationId: OP2,
        itemStatus: 'pending',
        riskTier: 'R2',
        businessReview: {
          title: 'Update Customer Notes',
          businessUnitName: 'CWP Detailers',
          entity: { name: 'Neha Kapoor', code: 'CUST-209', type: 'Customer', status: 'Active' },
          changes: [{ fieldKey: 'notes', label: 'Notes', before: 'Old note', after: 'Replaced VIP follow-up', mode: 'replace', modeLabel: 'Replaces existing notes' }],
          noteChange: { mode: 'replace', modeLabel: 'Replaces existing notes', existingNotes: 'Old note', proposedNotes: 'Replaced VIP follow-up', warning: 'Existing notes will be overwritten by the new text below.' },
          impacts: ['Existing notes will be replaced with the proposed text.'],
          warnings: ['Existing notes will be overwritten by the new text below.'],
        },
      },
    ],
    technicalDetails: {
      batchId: BATCH_ID,
      batchDigestPrefix: '9a8b7c6d5e4f',
      executionMode: 'atomic',
      effectiveRiskTier: 'R2',
      source: 'mcp',
    },
  };
}

async function run() {
  const { server, baseUrl } = await startStaticServer();
  const browser = await chromium.launch();
  const pageErrors = [];
  const consoleErrors = [];
  let batchStatus = 'pending_approval';

  try {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    const page = await context.newPage();
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => { if (msg.type() === 'error') consoleErrors.push(msg.text()); });

    await page.route('**/api/v1/**', async (route) => {
      const p = new URL(route.request().url()).pathname;
      const method = route.request().method();
      const ok = (data) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data }) });
      if (p === '/api/v1/auth/session') {
        return ok({ valid: true, csrfToken: 't', actorType: 'admin', username: 'owner', role: 'superadmin', isSuperadmin: true, permissions: ['*', 'org.read', 'admin.users.manage'] });
      }
      if (p === '/api/v1/notifications') return ok({ notifications: [], unreadCount: 0 });
      if (p === '/api/v1/ai/approvals/pending-count') return ok({ pendingCount: batchStatus === 'pending_approval' ? 1 : 0, pendingSingleCount: 0, pendingBatchCount: batchStatus === 'pending_approval' ? 1 : 0, locked: false });
      if (p === `/api/v1/ai/batches/${BATCH_ID}/review`) return ok(buildMockBatchReview(batchStatus));
      if (p === `/api/v1/ai/batches/${BATCH_ID}/remind` && method === 'POST') {
        return ok({ status: 'queued', deliveryStatus: 'provider_accepted', message: 'Batch reminder notification accepted by push provider.' });
      }
      if (p === `/api/v1/ai/batches/${BATCH_ID}/reject` && method === 'POST') {
        batchStatus = 'rejected';
        return ok({ rejected: true, status: 'rejected' });
      }
      if (p === '/api/v1/ai/batches') {
        return ok({
          enabled: true,
          maxBatchSize: 10,
          batches: [{
            id: BATCH_ID,
            item_count: 2,
            execution_mode: 'atomic',
            effective_risk_tier: 'R2',
            source: 'mcp',
            purpose: 'Add follow-up notes for two morning wash customers',
            status: batchStatus,
            effective_status: batchStatus,
            can_remind: batchStatus === 'pending_approval',
            reminder_count: 0,
            max_reminders: 3,
            created_at: new Date().toISOString(),
            expires_at: new Date(Date.now() + 480_000).toISOString(),
            items: [],
            businessPresentation: {
              executionModeShort: 'All together',
              executionModeLabel: 'All changes must succeed together.',
              statusLabel: batchStatus === 'rejected' ? 'Rejected by owner' : 'Awaiting approval',
              purpose: 'Add follow-up notes for two morning wash customers',
              completedCount: 0,
              failedCount: 0,
              skippedCount: 0,
              items: [
                { seq: 1, operationId: OP1, title: 'Update Customer Notes', entityName: 'Rohan Mehta', entityCode: 'CUST-201', statusLabel: 'Pending', itemStatus: 'pending' },
                { seq: 2, operationId: OP2, title: 'Update Customer Notes', entityName: 'Neha Kapoor', entityCode: 'CUST-209', statusLabel: 'Pending', itemStatus: 'pending' },
              ],
            },
          }],
        });
      }
      if (p === '/api/v1/ai/approvals') return ok({ approvals: [], limit: 100 });
      return ok({});
    });

    // 1. Mobile Batch Approval page across all 6 viewports
    await page.goto(`${baseUrl}/admin/approve-batch/${BATCH_ID}`, { waitUntil: 'networkidle' });
    await page.getByRole('heading', { name: 'Review 2 requested updates' }).waitFor({ timeout: 10_000 });
    const text = await page.locator('main').innerText();
    assert.ok(text.includes('Rohan Mehta') && text.includes('Neha Kapoor'), 'Customer names must appear');
    assert.ok(text.includes('All together'), 'Execution mode must appear');
    assert.ok(!text.includes(BATCH_ID), 'Raw batch UUID must stay collapsed');
    assert.ok(!text.includes('9a8b7c6d5e4f'), 'Digest prefix must stay collapsed');

    for (const vp of VIEWPORTS) {
      await page.setViewportSize(vp);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      assert.equal(overflow, false, `Horizontal overflow on /admin/approve-batch at ${vp.width}x${vp.height}`);
    }
    await page.setViewportSize({ width: 390, height: 844 });
    await page.screenshot({ path: path.join(SHOT_DIR, 'batch_mobile_approval_390.png'), fullPage: true });

    // Remind Me button works
    await page.getByRole('button', { name: 'Remind Me' }).click();
    await page.getByText(/accepted by push provider/i).waitFor({ timeout: 5_000 });

    // 2. Integrated Approval Inbox counts batch as 1 pending approval
    await page.goto(`${baseUrl}/admin/ai-intelligence?tab=approvals`, { waitUntil: 'networkidle' });
    await page.getByText('Pending Batch Approvals').waitFor({ timeout: 10_000 });
    await page.getByText('2 Operations').first().waitFor({ timeout: 5_000 });
    await page.getByRole('link', { name: /1 pending AI approval/i }).waitFor({ timeout: 5_000 });
    for (const vp of VIEWPORTS) {
      await page.setViewportSize(vp);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth + 1);
      assert.equal(overflow, false, `Horizontal overflow on Approval Inbox (with batch) at ${vp.width}x${vp.height}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.screenshot({ path: path.join(SHOT_DIR, 'batch_inbox_1440.png'), fullPage: true });

    // 3. Reject Batch flow on mobile screen
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${baseUrl}/admin/approve-batch/${BATCH_ID}`, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Reject Batch' }).click();
    await page.getByRole('button', { name: 'Confirm Reject' }).click();
    await page.getByText('Rejected by Owner').first().waitFor({ timeout: 5_000 });

    assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join('; ')}`);
    assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join('; ')}`);
    console.log('PASS Batch Mobile & Desktop Browser Verification (6 viewports, 0 overflow, 0 errors, remind + reject + badge count = 1)');
  } finally {
    await browser.close();
    server.close();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

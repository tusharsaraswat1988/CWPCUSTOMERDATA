const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

// Serve only the built Admin bundle. All API responses are browser fixtures.
async function main() {
  const root = path.resolve('public/admin-react');
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const relative = url.pathname.startsWith('/admin-react/')
      ? url.pathname.slice('/admin-react/'.length) : 'index.html';
    const file = path.resolve(root, relative || 'index.html');
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404).end();
      return;
    }
    const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png' };
    res.setHeader('Content-Type', types[path.extname(file)] || 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch();
    for (const colorScheme of ['light', 'dark']) for (const viewport of [{ width: 1440, height: 900 }, { width: 768, height: 900 }, { width: 390, height: 844 }]) {
      const page = await browser.newPage({ viewport, colorScheme });
      let duesRequests = 0;
      let staffRequests = 0;
      let submittedPayment;
      let verified = false;
      const verificationRequests = [];
      await page.route('**/api/v1/**', async route => {
        const pathname = new URL(route.request().url()).pathname;
        let body = {};
        let status = 200;
        if (pathname === '/api/v1/auth/session') {
          body = { valid: true, actorType: 'admin', role: 'superadmin', isSuperadmin: true, permissions: ['finance.payment.record'] };
        } else if (pathname === '/api/v1/finance/bootstrap') {
          body = { businessUnits: [{ id: 'bu', name: 'Main' }],
            receivingAccounts: [{ id: 'bank', business_unit_id: 'bu', account_type: 'bank', name: 'Bank' }] };
        } else if (pathname === '/api/v1/finance/payments/payment-demo/verify') {
          const payload = route.request().postDataJSON();
          verificationRequests.push(payload);
          if (verificationRequests.length === 1) {
            status = 409;
            body = { error: { message: 'Invoice balance changed. Review allocation.' } };
          } else { verified = true; body = { payment: { id: 'payment-demo', verification_status: 'confirmed' } }; }
        } else if (pathname === '/api/v1/finance/payments' && route.request().method() === 'GET') {
          body = { payments: verified ? [] : [{
            id: 'payment-demo', receipt_number: 'DEMO', customer_name: 'Example',
            amount: 100, verification_status: 'pending_verification',
            requested_allocations: [{ invoiceId: 'invoice-demo', amount: 100 }],
          }] };
        } else if (pathname === '/api/v1/finance/payments' && route.request().method() === 'POST') {
          submittedPayment = route.request().postDataJSON();
          body = { payment: { receipt_number: 'DEMO', verification_status: 'pending_verification' } };
        } else if (pathname === '/api/v1/workforce/staff') {
          staffRequests++;
          body = { staff: [] };
        } else if (pathname === '/api/v1/finance/customers/demo/dues') {
          duesRequests++;
          if (duesRequests === 1) { status = 404; body = { error: 'Unavailable' }; }
          else body = { canonicalInvoices: [], legacyUninvoicedBookings: [] };
        }
        await route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
      });
      await page.goto('http://127.0.0.1:' + server.address().port + '/admin/record-payment?customerId=demo&customerName=Example&buId=bu');
      await page.getByRole('alert').filter({ hasText: 'Customer dues could not be loaded' }).waitFor();
      assert.equal(await page.getByText('No pending due amount for this customer', { exact: false }).count(), 0);
      await page.getByRole('alert').getByRole('button', { name: 'Retry' }).click();
      await page.getByText('No pending due amount for this customer', { exact: false }).waitFor();
      assert.equal(duesRequests, 2);
      assert.equal(staffRequests, 0);
      const staffResponse = page.waitForResponse(response => response.url().includes('/api/v1/workforce/staff'));
      await page.getByRole('button', { name: 'Field Staff (Cash / Staff Acct)' }).click();
      await staffResponse;
      assert.equal(staffRequests, 1);
      await page.getByRole('button', { name: 'Office / Direct' }).click();
      await page.getByLabel('Payment Mode', { exact: true }).selectOption('upi');
      await page.getByLabel('Amount (INR) *').fill('100');
      await page.getByText('Bank and UPI payments wait in the Verify Queue', { exact: false }).waitFor();
      await page.getByRole('button', { name: 'Record Payment', exact: true }).click();
      await page.getByText('Payment recorded:', { exact: false }).waitFor();
      assert.equal(submittedPayment.paymentMode, 'upi');
      assert.equal(submittedPayment.confirmImmediately, false);
      await page.goto('http://127.0.0.1:' + server.address().port + '/admin/finance?tab=verification');
      await page.getByRole('button', { name: 'Confirm', exact: true }).first().click();
      await page.getByText('Requested allocations', { exact: true }).waitFor();
      await page.getByText('Invoice invoice-demo', { exact: false }).waitFor();
      await page.getByRole('button', { name: 'Confirm Payment', exact: true }).click();
      await page.getByRole('alert').filter({ hasText: 'Invoice balance changed' }).first().waitFor();
      await page.getByLabel('Leave the full payment as unallocated customer credit').check();
      await page.getByRole('button', { name: 'Confirm Payment', exact: true }).click();
      await page.getByText('Verification queue is clear', { exact: false }).waitFor();
      assert.deepEqual(verificationRequests[1].allocations, []);
      verified = false;
      await page.reload();
      await page.getByLabel('Verification Note (applied on direct confirm/reject)').fill('Fixture payment rejected');
      await page.getByRole('button', { name: 'Reject', exact: true }).first().click();
      await page.getByText('Verification queue is clear', { exact: false }).waitFor();
      assert.equal(verificationRequests[2].decision, 'reject');
      assert.equal(verificationRequests[2].reason, 'Fixture payment rejected');
      await page.close();
      console.log('Payment dues retry passed at ' + viewport.width + 'px ' + colorScheme);
    }
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(error => { console.error(error); process.exitCode = 1; });

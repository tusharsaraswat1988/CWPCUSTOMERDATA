'use strict';
const assert = require('node:assert/strict');
const http = require('node:http'), fs = require('node:fs'), path = require('node:path');
const { chromium } = require('playwright');
async function main() {
  const root = path.resolve('public/staff-react');
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const rel = url.pathname.startsWith('/staff-react/') ? url.pathname.slice('/staff-react/'.length) : 'index.html';
    const file = path.resolve(root, rel || 'index.html');
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404).end(); return; }
    res.setHeader('Content-Type', { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2' }[path.extname(file)] || 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  let browser;
  try {
    browser = await chromium.launch();
    for (const colorScheme of ['light', 'dark']) for (const width of [390, 768, 1440]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme, serviceWorkers: 'block' });
      await page.route('**/api/**', async route => {
        const pathname = new URL(route.request().url()).pathname;
        let data = {};
        if (pathname.endsWith('/auth/session')) data = { valid: true, actorType: 'staff', csrfToken: 'demo-csrf' };
        if (pathname.endsWith('/roster')) data = { staffId: 'demo', staffName: 'Example Staff', isDccEligible: true, serviceCapabilities: ['dcc', 'car_wash'], dailyCarCleaning: [], otherJobs: [] };
        if (pathname.endsWith('/today')) data = { assignments: [] };
        if (pathname.endsWith('/attendance')) data = { todayDate: new Date().toISOString().slice(0, 10), record: null };
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
      });
      await page.goto('http://127.0.0.1:' + server.address().port + '/staff/today');
      await page.getByText("Today's duty", { exact: false }).first().waitFor();
      await page.getByRole('link', { name: /Work/ }).click();
      await page.getByText('No cleaning work assigned today.', { exact: false }).first().waitFor();
      assert.ok(page.url().includes('/jobs'));
      await page.close();
      console.log('Staff Today and Jobs rendered at ' + width + 'px ' + colorScheme);
    }
  } finally {
    if (browser) await browser.close();
    await new Promise(resolve => server.close(resolve));
  }
}
main().catch(err => { console.error(err); process.exitCode = 1; });

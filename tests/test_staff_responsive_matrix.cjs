'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const WIDTHS = [320, 360, 375, 390, 412, 430, 768];
const SHOT_DIR = path.resolve('screenshots/staff-phase2');

async function main() {
  fs.mkdirSync(SHOT_DIR, { recursive: true });
  const root = path.resolve('public/staff-react');
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const rel = url.pathname.startsWith('/staff-react/') ? url.pathname.slice('/staff-react/'.length) : 'index.html';
    const file = path.resolve(root, rel || 'index.html');
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404).end();
      return;
    }
    const ext = path.extname(file);
    res.setHeader('Content-Type', { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.png': 'image/png', '.svg': 'image/svg+xml' }[ext] || 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  let browser;
  try {
    browser = await chromium.launch();
    const todayIst = new Date().toISOString().slice(0, 10);
    const mockRoster = {
      staffId: 'STF-RESP-01',
      staffName: 'Rajesh Kumar Sharma',
      staffPhone: '9876543210',
      designationName: 'Field Specialist',
      isDccEligible: true,
      serviceCapabilities: ['dcc', 'car_wash', 'detailing', 'solar'],
      weeklyOff: 'Sunday',
      dailyCarCleaning: [
        {
          vehicleId: 'veh-1',
          customerName: 'Shri Venkateshwara Residential Complex Management Committee',
          customerPhone: '9876543211',
          vehicle: 'UP65AB1234',
          carMake: 'Hyundai Creta SX(O) Panoramic',
          address: 'Tower B-14, Basement Level 2, Pillar 48, Near Gate 3, Lanka Main Road, Varanasi',
          houseUnitDetails: 'Tower B-14, Flat 1204',
          locality: 'Lanka Main Road, Varanasi',
          status: 'pending',
        },
      ],
      otherJobs: [
        {
          jobId: 'job-1',
          customerName: 'Ananya Verma-Srivastava',
          customerPhone: '9876543212',
          vehicle: 'UP65CD5678',
          serviceType: 'Full Interior & Exterior Deep Cleaning Wash',
          serviceCategoryId: 'car_wash',
          status: 'assigned',
          scheduledDate: todayIst,
          scheduledTime: '10:30',
        },
      ],
    };

    const routeMock = async (page) => {
      await page.route('**/api/**', async (route) => {
        const pathname = new URL(route.request().url()).pathname;
        let data = {};
        if (pathname.endsWith('/auth/session')) data = { valid: true, actorType: 'staff', csrfToken: 'demo-csrf' };
        else if (pathname.endsWith('/roster')) data = mockRoster;
        else if (pathname.endsWith('/today')) data = { assignments: [] };
        else if (pathname.endsWith('/attendance')) data = { todayDate: todayIst, record: { checkin_at: `${todayIst}T02:30:00.000Z`, checkout_at: null } };
        else if (pathname.endsWith('/solar-visits')) data = { visits: [] };
        else if (pathname.endsWith('/pending-handovers')) data = { items: [], totalPendingAmount: 0 };
        else if (pathname.endsWith('/leave-requests')) data = { leaveRequests: [] };
        else if (pathname.endsWith('/tracking/me/config')) data = { config: { workHourStartIst: 6, workHourEndIst: 21, heartbeatIntervalSec: 60 } };
        else if (pathname.endsWith('/tracking/me/pings/pending')) data = { pings: [], onDuty: true };
        else if (pathname.endsWith('/events')) {
          await route.fulfill({ status: 200, contentType: 'text/event-stream', body: ': ok\n\n' });
          return;
        }
        await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) });
      });
    };

    let checks = 0;
    for (const width of WIDTHS) {
      const colorScheme = width === 360 || width === 412 ? 'dark' : 'light';
      const page = await browser.newPage({ viewport: { width, height: 844 }, colorScheme, serviceWorkers: 'block' });
      await routeMock(page);
      await page.goto(`http://127.0.0.1:${port}/staff/today`, { waitUntil: 'networkidle' });
      await page.waitForTimeout(350);

      for (const tab of ['/today', '/jobs', '/attendance', '/profile']) {
        if (tab !== '/today') {
          await page.goto(`http://127.0.0.1:${port}/staff${tab}`, { waitUntil: 'networkidle' });
          await page.waitForTimeout(250);
        }
        const overflow = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          clientWidth: document.documentElement.clientWidth,
        }));
        assert.ok(
          overflow.scrollWidth <= overflow.clientWidth + 2,
          `Horizontal overflow at ${width}px (${colorScheme}) on ${tab}: scrollWidth=${overflow.scrollWidth} > clientWidth=${overflow.clientWidth}`
        );
        checks += 1;

        if ((width === 320 && tab === '/jobs') || (width === 390 && tab === '/today') || (width === 412 && tab === '/profile') || (width === 768 && tab === '/attendance')) {
          const fname = `staff_${width}_${colorScheme}_${tab.slice(1)}.png`;
          await page.screenshot({ path: path.join(SHOT_DIR, fname), fullPage: false });
        }
      }
      console.log(`PASS ${width}px (${colorScheme}) — Today, Jobs, Attendance, Profile (0 overflow)`);
      await page.close();
    }

    // Hindi + 1.25x font-scale smoke check at 360px
    const hiPage = await browser.newPage({ viewport: { width: 360, height: 800 }, colorScheme: 'light', serviceWorkers: 'block' });
    await routeMock(hiPage);
    await hiPage.addInitScript(() => {
      try { localStorage.setItem('cwp_staff_lang', 'hi'); } catch {}
    });
    await hiPage.goto(`http://127.0.0.1:${port}/staff/profile`, { waitUntil: 'networkidle' });
    await hiPage.evaluate(() => { document.documentElement.style.fontSize = '20px'; });
    await hiPage.waitForTimeout(250);
    const hiOverflow = await hiPage.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    assert.ok(hiOverflow.scrollWidth <= hiOverflow.clientWidth + 2, `Hindi 1.25x font overflow at 360px: ${JSON.stringify(hiOverflow)}`);
    await hiPage.screenshot({ path: path.join(SHOT_DIR, 'staff_360_hi_largefont_profile.png'), fullPage: false });
    console.log('PASS 360px Hindi + large font scaling (0 overflow)');
    await hiPage.close();

    console.log(`ALL ${checks + 1} RESPONSIVE MATRIX CHECKS PASSED. Screenshots saved to ${SHOT_DIR}`);
  } finally {
    if (browser) await browser.close();
    await new Promise((resolve) => server.close(resolve));
  }
}

main().catch((err) => { console.error(err); process.exitCode = 1; });

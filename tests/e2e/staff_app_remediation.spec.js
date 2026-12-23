// @ts-check
const { test, expect } = require('@playwright/test');
const path = require('path');

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAYAAACNMs+9AAAAFUlEQVR42mNk+M9Qz0AEYBxVSF+FAAhKDveksOjmAAAAAElFTkSuQmCC';

function createMockStaffSession(page, {
  staffId = 'STF_E2E_01',
  staffName = 'Ravi Kumar',
  photoUrl = '',
  dccJobs = [],
  otherJobs = [],
  solarVisits = [],
  attendanceRecord = null,
  fuelPolicyStatus = { status: 'policy_not_configured', eligible: true, configured: false },
  outsideGeofenceOnPunch = false,
} = {}) {
  let currentPhotoUrl = photoUrl;
  let currentAttendance = attendanceRecord;
  let leaveRequests = [];
  let punchAttempts = 0;

  return page.route('**/api/v1/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const pathname = url.pathname;
    const method = req.method();

    if (pathname === '/api/v1/workforce/me/events' && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'text/event-stream',
        body: ': connected\n\n',
      });
    }

    if (pathname === '/api/v1/workforce/me/attendance' && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            todayDate: '2026-12-23',
            record: currentAttendance,
            geofenceStatus: {
              configured: true,
              status: 'configured',
              locationLabel: 'Varanasi HQ',
              message: 'Your attendance location is configured.',
            },
          },
        }),
      });
    }

    if (pathname === '/api/v1/workforce/me/attendance/checkin' && method === 'POST') {
      punchAttempts += 1;
      const body = JSON.parse(req.postData() || '{}');
      if (outsideGeofenceOnPunch && !body.outsideConfirmed) {
        return route.fulfill({
          status: 422,
          contentType: 'application/json',
          body: JSON.stringify({
            success: false,
            error: {
              code: 'OUTSIDE_GEOFENCE',
              message: 'You appear to be outside the permitted attendance area.',
              details: {
                requiresConfirmation: true,
                geofence: {
                  locationName: 'Varanasi HQ',
                  distanceMeters: 420,
                  radiusMeters: 100,
                },
              },
            },
          }),
        });
      }
      currentAttendance = {
        id: 'att-e2e-1',
        checkin_at: new Date().toISOString(),
        checkin_geofence_status: outsideGeofenceOnPunch ? 'outside' : 'inside',
        checkin_lat: body.latitude,
        checkin_lng: body.longitude,
      };
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { success: true, record: currentAttendance } }),
      });
    }

    if (pathname === '/api/v1/workforce/me/roster' && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            staffId,
            staffName,
            staffPhone: '9876543210',
            designationName: 'Field Technician',
            isDccEligible: true,
            serviceCapabilities: ['daily_car_cleaning', 'car_wash', 'solar'],
            weeklyOff: 'Sunday',
            businessUnitId: '11111111-1111-4111-8111-111111111111',
            photoUrl: currentPhotoUrl,
            dailyCarCleaning: dccJobs,
            otherJobs,
            totalCount: dccJobs.length + otherJobs.length,
            unchanged: false,
          },
        }),
      });
    }

    if (pathname === '/api/v1/workforce/me/today' && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: { profile: { zoneName: 'Lanka Zone' }, attendance: currentAttendance },
        }),
      });
    }

    if (pathname === '/api/v1/workforce/me/assignments' && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { assignments: [] } }),
      });
    }

    if (pathname === '/api/v1/workforce/me/solar-visits' && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { visits: solarVisits } }),
      });
    }

    if (pathname === '/api/v1/workforce/me/photo' && method === 'POST') {
      currentPhotoUrl = `data:image/png;base64,${TINY_PNG_BASE64}`;
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { photoUrl: currentPhotoUrl, staffId } }),
      });
    }

    if (pathname === '/api/v1/workforce/leave-requests' && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { leaveRequests } }),
      });
    }

    if (pathname === '/api/v1/workforce/leave-requests' && method === 'POST') {
      const body = JSON.parse(req.postData() || '{}');
      const created = {
        id: `lr-${leaveRequests.length + 1}`,
        leaveTypeCode: body.leaveTypeCode,
        startDate: body.startDate,
        endDate: body.endDate,
        reason: body.reason,
        status: 'pending',
      };
      leaveRequests = [created, ...leaveRequests];
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { leaveRequest: created } }),
      });
    }

    if (pathname === '/api/v1/workforce/me/history' && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            history: [
              {
                id: 'hist-1',
                source: 'service_jobs',
                serviceCategory: 'car_wash',
                serviceName: 'Foam Car Wash',
                status: 'completed',
                customerName: 'Suresh Verma',
                registrationNo: 'UP65CD4321',
                serviceDate: '2026-12-22',
                completedAt: '2026-12-22T11:30:00Z',
              },
            ],
            totalCount: 1,
            hasMore: false,
          },
        }),
      });
    }

    if (pathname === '/api/v1/payroll/fuel-claims' && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          success: true,
          data: {
            claims: [],
            policyStatus: fuelPolicyStatus,
          },
        }),
      });
    }

    if (pathname === '/api/v1/bookings/special-jobs/job-e2e-1/enroll' && method === 'POST') {
      if (otherJobs[0]) otherJobs[0].status = 'enrolled';
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { job: { id: 'job-e2e-1', status: 'enrolled' } } }),
      });
    }

    if (pathname === '/api/v1/workforce/me/push/vapid-key' && method === 'GET') {
      return route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ success: true, data: { publicKey: 'BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8' } }),
      });
    }

    return route.continue();
  });
}

test.describe('Staff App Remediation & Enhancement E2E', () => {
  test('PWA manifest, service worker, icons, and offline fallback are served properly', async ({ request }) => {
    const manifestRes = await request.get('/staff/manifest.json');
    expect(manifestRes.status()).toBe(200);
    const manifest = await manifestRes.json();
    expect(manifest.display).toBe('standalone');
    expect(manifest.scope).toBe('/staff');
    expect(manifest.icons.length).toBeGreaterThanOrEqual(4);

    const swRes = await request.get('/staff/sw.js');
    expect(swRes.status()).toBe(200);
    const swText = await swRes.text();
    expect(swText).toContain("addEventListener('push'");
    expect(swText).toContain("addEventListener('notificationclick'");
    expect(swText).toContain('/offline.html');
  });

  test('Mobile Staff App: zero overflow, zero console errors, outside-geofence confirm, leave UX, fuel policy, and EN/HI switching + persistence', async ({ page }) => {
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    const consoleErrors = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.setViewportSize({ width: 390, height: 844 });
    await page.context().grantPermissions(['geolocation']);
    await page.context().setGeolocation({ latitude: 25.35, longitude: 82.99 });

    await createMockStaffSession(page, { outsideGeofenceOnPunch: true });

    await page.goto('/staff/today');
    await expect(page.getByText('Ravi Kumar').first()).toBeVisible();
    await expect(page.getByText('No jobs assigned for today.').first()).toBeVisible();

    // Verify no horizontal overflow on Today
    const overflowToday = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflowToday).toBe(false);

    // Navigate to Attendance
    await page.getByRole('link', { name: 'Attendance' }).click();
    await expect(page.getByText("Today's Attendance")).toBeVisible();

    // Leave Request initially appears as a button, click opens form, Cancel closes it
    const reqLeaveBtn = page.getByRole('button', { name: 'Request Leave' });
    await expect(reqLeaveBtn).toBeVisible();
    await reqLeaveBtn.click();
    await expect(page.getByLabel('Leave Type')).toBeVisible();
    await page.getByRole('button', { name: 'Cancel' }).first().click();
    await expect(page.getByLabel('Leave Type')).not.toBeVisible();

    // Submit Leave Request with canonical CL
    await reqLeaveBtn.click();
    await page.getByPlaceholder('Brief reason for leave...').fill('Family function');
    await page.getByRole('button', { name: 'Submit Request' }).click();
    await expect(page.getByText('Family function')).toBeVisible();

    // Outside-geofence check-in flow
    const fileInput = page.locator('input[type="file"]').first();
    await fileInput.setInputFiles({
      name: 'selfie.png',
      mimeType: 'image/png',
      buffer: Buffer.from(TINY_PNG_BASE64, 'base64'),
    });

    await page.getByRole('button', { name: 'Submit Check-In' }).click();
    await expect(page.getByText('Outside Permitted Area')).toBeVisible();
    await page.getByRole('button', { name: 'Confirm & Submit' }).click();
    await expect(page.getByText('Checked In').first()).toBeVisible();

    // Navigate to Profile: Fuel policy not configured -> hidden (Section 5 UX), EN/HI switching + persistence
    await page.getByRole('link', { name: 'Profile' }).click();
    await expect(page.getByRole('button', { name: 'Submit Fuel Claim' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Change Photo|Upload Photo/i })).toHaveCount(0);

    // Switch to Hindi
    await page.getByRole('button', { name: /हिन्दी/i }).click();
    await expect(page.getByText('सेटिंग्स और ऐप')).toBeVisible();

    // Verify Hindi across all 4 routes (including Jobs -> History)
    await page.getByRole('link', { name: 'आज' }).click();
    await expect(page.getByText('आज की प्रगति')).toBeVisible();
    await page.getByRole('link', { name: 'कार्य' }).click();
    await expect(page.getByPlaceholder('ग्राहक, वाहन, पता खोजें...')).toBeVisible();
    await page.getByRole('tab', { name: 'इतिहास' }).click();
    await expect(page.getByText('पूर्ण किए गए कार्य')).toBeVisible();
    await page.getByRole('link', { name: 'हाज़िरी' }).click();
    await expect(page.getByText('आज की हाज़िरी')).toBeVisible();

    // Check zero nested interactive <a><button> and 320px responsiveness
    const nestedCount = await page.locator('a button, button a').count();
    expect(nestedCount).toBe(0);
    await page.setViewportSize({ width: 320, height: 640 });
    const overflow320 = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflow320).toBe(false);
    await page.setViewportSize({ width: 390, height: 844 });

    // Persist after reload
    await page.reload();
    await expect(page.getByText('आज की हाज़िरी')).toBeVisible();

    await page.screenshot({ path: path.join('screenshots', 'staff-hindi-mobile.png'), fullPage: true });

    const overflowHi = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    expect(overflowHi).toBe(false);

    expect(pageErrors).toEqual([]);
    const fatalErrors = consoleErrors.filter(
      (e) => !e.includes('422 (Unprocessable Entity)') && !e.includes('favicon')
    );
    expect(fatalErrors).toEqual([]);
  });

  test('Admin Portal remains English-only and unaffected by Staff localization', async ({ page }) => {
    await page.goto('/admin');
    await expect(page.getByText('CWP Admin Portal')).toBeVisible();
    await expect(page.getByText('Sign in with your administrator credentials')).toBeVisible();
  });

  test('Phase 2 E2E: Login EN/HI toggle, unified progress, special-job Accept, and offline PWA relaunch', async ({ page, context }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    // Clear auth to verify StaffLoginGate EN/HI toggle before login
    await page.goto('/staff');
    await expect(page.getByRole('button', { name: 'Sign In' })).toBeVisible();
    await page.getByRole('button', { name: 'हिन्दी' }).click();
    await expect(page.getByRole('button', { name: 'साइन इन करें' })).toBeVisible();
    await page.getByRole('button', { name: 'EN', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Sign In' })).toBeVisible();

    await createMockStaffSession(page, {
      dccJobs: [
        {
          id: 'veh-e2e-2',
          customerName: 'Amit Singh',
          registrationNo: 'UP65EF9999',
          apartmentName: 'Ganga Residency',
          todayStatus: 'pending',
          completedToday: false,
        },
      ],
      otherJobs: [
        {
          id: 'job-e2e-1',
          serviceType: 'Interior Deep Clean',
          customerName: 'Priya Nair',
          vehicle: 'UP65GH1111',
          status: 'assigned',
          scheduledTimeSlot: '11:00 AM',
        },
      ],
      solarVisits: [
        {
          id: 'sol-e2e-1',
          contractNumber: 'SOL-101',
          customerName: 'Rohan Solar',
          addressLine1: 'Sigra, Varanasi',
          status: 'scheduled',
          scheduledDate: '2026-12-23',
        },
      ],
    });

    await page.evaluate(() => {
      sessionStorage.setItem('cwp_react_staff_token', 'mock-e2e-token-2');
      sessionStorage.setItem(
        'cwp_react_staff_profile',
        JSON.stringify({
          staffId: 'STF_E2E_01',
          staffName: 'Ravi Kumar',
          designationName: 'Field Technician',
          serviceCapabilities: ['daily_car_cleaning', 'car_wash', 'solar'],
          isDccEligible: true,
        })
      );
    });

    await page.goto('/staff');
    // Unified progress across 1 DCC + 1 Special + 1 Solar = 0 / 3
    await expect(page.getByText('0 / 3')).toBeVisible();

    // Special-job Accept -> Enrolled
    await page.getByRole('link', { name: 'Jobs' }).click();
    await page.getByRole('tab', { name: /Service Jobs/i }).click();
    await expect(page.getByText('Interior Deep Clean')).toBeVisible();
    await page.getByRole('button', { name: 'Accept' }).click();
    await expect(page.getByText('Accepted').first()).toBeVisible();

    // Preload Attendance & Profile once online, then simulate standalone PWA offline relaunch
    await page.getByRole('link', { name: 'Attendance' }).click();
    await expect(page.getByText("Today's Attendance")).toBeVisible();
    await page.getByRole('link', { name: 'Profile' }).click();
    await expect(page.getByText('Ravi Kumar')).toBeVisible();
    await page.getByRole('link', { name: 'Today' }).click();

    await page.evaluate(async () => {
      if ('serviceWorker' in navigator) {
        await navigator.serviceWorker.ready;
        if (!navigator.serviceWorker.controller) {
          await new Promise((resolve) => {
            navigator.serviceWorker.addEventListener('controllerchange', resolve, { once: true });
            setTimeout(resolve, 2000);
          });
        }
      }
      sessionStorage.clear();
    });
    await context.setOffline(true);
    try {
      await page.reload();
      await expect(page.getByText("Today's Progress")).toBeVisible();
      await page.getByRole('link', { name: 'Jobs' }).click();
      await expect(page.getByText('Amit Singh')).toBeVisible();
      await page.getByRole('link', { name: 'Attendance' }).click();
      await expect(page.getByText("Today's Attendance")).toBeVisible();
      await page.getByRole('link', { name: 'Profile' }).click();
      await expect(page.getByText('Ravi Kumar')).toBeVisible();
    } finally {
      await context.setOffline(false);
    }
  });
});

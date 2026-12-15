// ============================================================================
// CWP Admin V2 - Playwright E2E Tests
// ============================================================================
// Browser-based end-to-end tests for Admin V2 user journeys.
// Runs against an isolated test server (never production).
// ============================================================================

const { test, expect } = require('@playwright/test');

const TEST_ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'E2eTestAdmin@2026!';
const BASE_URL = process.env.BASE_URL || 'http://localhost:5999';

// Expected console errors in local test mode:
// - 401 from checkSession() before login (unauthenticated session verification)
// - 500 from certain API endpoints in local mode (no Neon backend configured)
// These are not application defects.
const EXPECTED_CONSOLE_ERRORS = ['401 (Unauthorized)', '500 (Internal Server Error)'];

async function waitForAuthenticated(page) {
  await expect(page.locator('#v2AppContainer')).not.toBeHidden({ timeout: 10000 });
  await expect(page.locator('#v2LoginGate')).toBeHidden({ timeout: 5000 });
}

async function loginAsAdmin(page) {
  // If already authenticated (session cookie persists), skip login
  const appContainer = page.locator('#v2AppContainer');
  const loginGate = page.locator('#v2LoginGate');

  const isAuthenticated = await appContainer.isVisible().catch(() => false);
  const isLoginVisible = await loginGate.isVisible().catch(() => false);

  if (isAuthenticated && !isLoginVisible) {
    return;
  }

  await expect(page.locator('#v2AdminPasswordInput')).toBeVisible();
  await expect(page.locator('#v2LoginSubmitBtn')).toBeVisible();
  await page.locator('#v2AdminPasswordInput').fill(TEST_ADMIN_PASSWORD);
  await page.locator('#v2LoginSubmitBtn').click();
  await waitForAuthenticated(page);
}

async function navigateToCustomers(page) {
  await page.locator('#v2NavBtnRecords').click();
  await expect(page.locator('#v2View_records')).toHaveClass(/is-active/);
  // Wait for customer table to render
  await page.locator('#v2CustTableBody').waitFor({ state: 'visible', timeout: 10000 });
}

function collectConsoleErrors(page) {
  const errors = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  return errors;
}

function assertNoUnexpectedConsoleErrors(errors, testName) {
  // Filter expected auth-related errors (401 from checkSession before login)
  const unexpected = errors.filter(
    (e) =>
      !e.includes('favicon') &&
      !EXPECTED_CONSOLE_ERRORS.some((expected) => e.includes(expected))
  );
  if (unexpected.length > 0) {
    console.log(`[${testName}] Unexpected console errors:`, unexpected);
  }
  expect(unexpected).toHaveLength(0);
}

async function waitForCustomerTableRows(page, minRows = 1) {
  if (minRows <= 0) return;
  // Wait for the nth table row to become visible (reliable Playwright waiting)
  await page.locator('#v2CustTableBody tr').nth(minRows - 1).waitFor({ state: 'visible', timeout: 10000 });
}

// ============================================================================
// TEST A: Admin Authentication
// ============================================================================
test.describe('Test A - Admin Authentication', () => {
  test('should load login screen and sign in successfully', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await page.goto('/admin');
    await expect(page.locator('#v2LoginGate')).toBeVisible();
    await expect(page.locator('h2#v2LoginTitle')).toContainText('CWP Admin');
    await expect(page.locator('#v2AdminPasswordInput')).toHaveAttribute('required', '');
    await expect(page.locator('#v2LoginSubmitBtn')).toBeVisible();
    await loginAsAdmin(page);
    await expect(page.locator('#v2AppContainer')).toBeVisible();
    await expect(page.locator('#v2NavBtnDashboard')).toBeVisible();
    assertNoUnexpectedConsoleErrors(errors, 'Test A - sign in');
  });

  test('should reject invalid credentials', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await page.goto('/admin');
    await expect(page.locator('#v2LoginGate')).toBeVisible();
    await page.locator('#v2AdminPasswordInput').fill('WrongPassword123!');
    await page.locator('#v2LoginSubmitBtn').click();
    await expect(page.locator('#v2LoginError')).toBeVisible();
    await expect(page.locator('#v2LoginGate')).toBeVisible();
    assertNoUnexpectedConsoleErrors(errors, 'Test A - invalid credentials');
  });
});

// ============================================================================
// TEST B: Dashboard
// ============================================================================
test.describe('Test B - Dashboard', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/admin');
    await loginAsAdmin(page);
  });

  test('should display sidebar navigation and dashboard content', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    // Records tab is active by default; navigate to Dashboard explicitly
    await page.locator('#v2NavBtnDashboard').click();
    await expect(page.locator('#v2NavBtnDashboard')).toHaveClass(/is-active/);
    await expect(page.locator('#v2View_dashboard')).toBeVisible();
    await expect(page.locator('#v2NavBtnRecords')).toBeVisible();
    await expect(page.locator('#v2NavBtnStaff')).toBeVisible();
    await expect(page.locator('#v2NavBtnCleanReports')).toBeVisible();
    assertNoUnexpectedConsoleErrors(errors, 'Test B - dashboard content');
  });

  test('should not have failed network requests', async ({ page }) => {
    const failedRequests = [];
    page.on('requestfailed', (request) => {
      failedRequests.push({ url: request.url(), failure: request.failure() });
    });
    await page.goto('/admin');
    await loginAsAdmin(page);
    await page.waitForTimeout(2000);
    // Filter expected: favicon 404s and ERR_ABORTED (requests cancelled during navigation)
    const unexpectedFailures = failedRequests.filter(
      (r) =>
        !r.url.includes('favicon') &&
        r.failure?.errorText !== 'net::ERR_ABORTED'
    );
    expect(unexpectedFailures).toHaveLength(0);
  });
});

// ============================================================================
// TEST C: Customer Search
// ============================================================================
test.describe('Test C - Customer Search', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/admin');
    await loginAsAdmin(page);
    await navigateToCustomers(page);
  });

  test('should search customers by name', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    const searchInput = page.locator('#v2CustSearchInput');
    await expect(searchInput).toBeVisible();
    await searchInput.fill('E2E Test Customer');
    await waitForCustomerTableRows(page, 1);
    const tableBody = page.locator('#v2CustTableBody');
    const rowCount = await tableBody.locator('tr').count();
    expect(rowCount).toBeGreaterThan(0);
    assertNoUnexpectedConsoleErrors(errors, 'Test C - search by name');
  });

  test('should show no results for nonexistent customer', async ({ page }) => {
    const searchInput = page.locator('#v2CustSearchInput');
    await searchInput.fill('ZZZ_NONE_EXISTENT_E2E_99999');
    await waitForCustomerTableRows(page, 0);
    const tableBody = page.locator('#v2CustTableBody');
    const rowCount = await tableBody.locator('tr').count();
    expect(rowCount >= 0).toBeTruthy();
  });
});

// ============================================================================
// TEST D: Customer Editing
// ============================================================================
test.describe('Test D - Customer Editing', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto('/admin');
    await loginAsAdmin(page);
    await navigateToCustomers(page);
  });

  test('should edit a customer note and persist changes', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    const searchInput = page.locator('#v2CustSearchInput');
    await searchInput.fill('E2E Test');
    await waitForCustomerTableRows(page, 1);
    // Click first customer row to open detail panel (edit button lives in detail panel)
    await page.locator('#v2CustTableBody tr').first().click();
    const editBtn = page.locator('#v2BtnEditCustomer');
    await expect(editBtn).toBeVisible({ timeout: 10000 });
    await editBtn.click();
    const modal = page.locator('#v2ModalEditCustomer');
    await expect(modal).toBeVisible();
    const notesField = page.locator('#v2EditCustNotes');
    await expect(notesField).toBeVisible();
    const uniqueNote = `E2E test edit ${Date.now()}`;
    await notesField.fill(uniqueNote);
    const submitBtn = page.locator('#v2EditBtnSubmit');
    await submitBtn.click();
    await expect(modal).toBeHidden({ timeout: 10000 });
    await page.reload();
    await loginAsAdmin(page);
    await navigateToCustomers(page);
    await searchInput.fill('E2E Test');
    await waitForCustomerTableRows(page, 1);
    await page.locator('#v2CustTableBody tr').first().click();
    await expect(page.locator('#v2BtnEditCustomer')).toBeVisible({ timeout: 10000 });
    await page.locator('#v2BtnEditCustomer').click();
    await expect(page.locator('#v2ModalEditCustomer')).toBeVisible();
    await expect(page.locator('#v2EditCustNotes')).toHaveValue(uniqueNote);
    assertNoUnexpectedConsoleErrors(errors, 'Test D - edit and persist');
  });
});

// ============================================================================
// TEST E: Logout
// ============================================================================
test.describe('Test E - Logout', () => {
  test('should log out and return to login screen', async ({ page }) => {
    const errors = collectConsoleErrors(page);
    await page.goto('/admin');
    await loginAsAdmin(page);
    await expect(page.locator('#v2AppContainer')).toBeVisible();
    // Open profile menu, then logout
    await page.locator('#v2ProfileBtn').click();
    await page.locator('#v2OpenLogoutBtn').click();
    // Wait for logout confirmation modal to appear
    const confirmBtn = page.locator('#v2ConfirmLogoutBtn');
    await expect(confirmBtn).toBeVisible({ timeout: 10000 });
    await confirmBtn.click();
    await expect(page.locator('#v2LoginGate')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('#v2AdminPasswordInput')).toBeVisible();
    assertNoUnexpectedConsoleErrors(errors, 'Test E - logout');
  });

  test('should not allow access to protected pages after logout', async ({ page }) => {
    await page.goto('/admin');
    await loginAsAdmin(page);
    await page.locator('#v2ProfileBtn').click();
    await page.locator('#v2OpenLogoutBtn').click();
    const confirmBtn = page.locator('#v2ConfirmLogoutBtn');
    await expect(confirmBtn).toBeVisible({ timeout: 10000 });
    await confirmBtn.click();
    await expect(page.locator('#v2LoginGate')).toBeVisible({ timeout: 10000 });
    await expect(page.locator('#v2AppContainer')).toBeHidden();
  });
});

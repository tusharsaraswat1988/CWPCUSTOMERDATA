/**
 * CWP Original Phase 10 — Stage 10.3 Contract & Module Verification Suite
 * Verifies all 12/12 React Admin routes, lazy chunks, D-17 RBAC enforcement,
 * sensitive data masking, payment verification rules, payroll confidentiality,
 * security settings safety, and Vanilla Admin V2 coexistence.
 */
'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const orgScopeService = require('../services/orgScopeService');

const ROOT = path.resolve(__dirname, '..');
const SRC = path.join(ROOT, 'admin-react', 'src');
const ASSETS = path.join(ROOT, 'public', 'admin-react', 'assets');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}\n        ${err.message}`);
  }
}

console.log('\n=== CWP Phase 10 Stage 10.3 Module & Contract Tests ===\n');

const routeRegistrySrc = fs.readFileSync(path.join(SRC, 'shell', 'routeRegistry.js'), 'utf8');
const staffSrc = fs.readFileSync(path.join(SRC, 'modules', 'StaffPage.jsx'), 'utf8');
const financeSrc = fs.readFileSync(path.join(SRC, 'modules', 'FinancePage.jsx'), 'utf8');
const payrollSrc = fs.readFileSync(path.join(SRC, 'modules', 'PayrollPage.jsx'), 'utf8');
const securitySrc = fs.readFileSync(path.join(SRC, 'modules', 'SecuritySettingsPage.jsx'), 'utf8');
const assetFiles = fs.existsSync(ASSETS) ? fs.readdirSync(ASSETS) : [];

test('All 13 routes in routeRegistry.js are native React (zero vanilla engine routes)', () => {
  const componentMatches = routeRegistrySrc.match(/component:\s*[A-Z]\w+Page/g) || [];
  const vanillaMatches = routeRegistrySrc.match(/engine:\s*'vanilla'/g) || [];
  assert.strictEqual(componentMatches.length, 13, `Expected 13 React routes, got ${componentMatches.length}`);
  assert.strictEqual(vanillaMatches.length, 0, `Expected 0 Vanilla-only routes, got ${vanillaMatches.length}`);
});

test('All 4 Stage 10.3 modules are lazy-loaded with built assets', () => {
  for (const mod of ['StaffPage', 'FinancePage', 'PayrollPage', 'SecuritySettingsPage']) {
    assert(routeRegistrySrc.includes(`import('../modules/${mod}')`), `Missing lazy import for ${mod}`);
    assert(assetFiles.some((f) => f.startsWith(`${mod}-`) && f.endsWith('.js')), `Missing built chunk for ${mod}`);
  }
});

test('B7-C: Legacy public/admin-v2/index.html is retired', () => {
  assert(!fs.existsSync(path.join(ROOT, 'public', 'admin-v2', 'index.html')), 'Legacy public/admin-v2/index.html must be retired in B7-C');
});

test('Module A (StaffPage): uses canonical /api/v1/workforce/* APIs, masks sensitive data, never exposes hashes', () => {
  assert(staffSrc.includes("'/api/v1/workforce/staff'"));
  assert(staffSrc.includes('/api/v1/workforce/attendance'));
  assert(staffSrc.includes("'/api/v1/workforce/attendance/override'"));
  assert(staffSrc.includes('/api/v1/workforce/leave-requests'));
  assert(staffSrc.includes('/api/v1/workforce/hierarchy'));
  assert(staffSrc.includes('maskSensitiveStaffView'));
  assert(staffSrc.includes('DatabaseUnavailableCard'));
  assert(!/pinHash|passwordHash|kycNumber\s*\}/.test(staffSrc), 'StaffPage must not render raw pinHash/passwordHash/kycNumber');
});

test('Module B (FinancePage): uses canonical /api/v1/finance/* APIs, separates pending_verification, blocks unverified allocation, manual modes only', () => {
  assert(financeSrc.includes('/api/v1/finance/bootstrap'));
  assert(financeSrc.includes('/api/v1/finance/payments'));
  assert(financeSrc.includes('/api/v1/finance/invoices'));
  assert(financeSrc.includes('/api/v1/finance/refunds'));
  assert(financeSrc.includes('pending_verification'));
  assert(financeSrc.includes('isPaymentConfirmed'));
  assert(financeSrc.includes('Unconfirmed payments cannot be allocated'));
  assert(financeSrc.includes('No Payment Gateway'));
  assert(financeSrc.includes('advance') && financeSrc.includes('periodic_contract'));
});

test('Module C (PayrollPage): enforces workforce.payroll.view, uses /api/v1/payroll/*, no invented formulas', () => {
  assert(payrollSrc.includes("hasPermission('workforce.payroll.view')"));
  assert(payrollSrc.includes("'/api/v1/payroll/compensation-rules'"));
  assert(payrollSrc.includes("'/api/v1/payroll/runs'"));
  assert(payrollSrc.includes('PostgreSQL Live'));
  assert(payrollSrc.includes('056'));
  assert(payrollSrc.includes('Payroll Access Restricted'));
});

test('Module D (SecuritySettingsPage): uses canonical /api/v1/auth/* & /org/* APIs, opaque refs, approved D-17 7-role matrix', () => {
  assert(securitySrc.includes("'/api/v1/auth/admin/security-overview'"));
  assert(securitySrc.includes("'/api/v1/auth/admin/devices/revoke'"));
  assert(securitySrc.includes("'/api/v1/auth/admin/sessions/logout'"));
  assert(securitySrc.includes("'/api/v1/auth/admin/sessions/logout-others'"));
  assert(securitySrc.includes("'/api/v1/org/audit-logs?limit=100'"));
  assert(securitySrc.includes("'/api/v1/org/settings'"));
  assert(securitySrc.includes('team_lead'));
  assert(securitySrc.includes('Opaque Ref'));
  for (const role of orgScopeService.APPROVED_ROLES) {
    assert(securitySrc.includes(`'${role}'`), `Missing D-17 approved role '${role}' in SecuritySettingsPage`);
  }
});

test('D-17 7-role matrix & aliases verified (superadmin, bu_admin, city_manager, finance_admin, supervisor/team_lead, cleaner, customer)', () => {
  assert.strictEqual(orgScopeService.APPROVED_ROLES.length, 7);
  assert.strictEqual(orgScopeService.normalizeRole('team_lead'), 'supervisor');
  assert.strictEqual(orgScopeService.normalizeRole('field_staff'), 'cleaner');

  const superScope = orgScopeService.buildActorScope({ role: 'superadmin' });
  const financeScope = orgScopeService.buildActorScope({ role: 'finance_admin', businessUnitIds: ['bu-1'] });
  const supervisorScope = orgScopeService.buildActorScope({ role: 'team_lead', businessUnitIds: ['bu-1'], zoneIds: ['z-1'] });
  const cleanerScope = orgScopeService.buildActorScope({ role: 'cleaner', staffId: 's-1' });
  const customerScope = orgScopeService.buildActorScope({ role: 'customer', customerId: 'c-1' });

  // Payroll access strictly denied for supervisor/team_lead, cleaner, customer
  assert.strictEqual(orgScopeService.evaluatePermission(superScope, 'workforce.payroll.view').allowed, true);
  assert.strictEqual(orgScopeService.evaluatePermission(financeScope, 'workforce.payroll.view', { businessUnitId: 'bu-1' }).allowed, true);
  assert.strictEqual(orgScopeService.evaluatePermission(financeScope, 'workforce.payroll.view', { businessUnitId: 'bu-2' }).allowed, false);
  assert.strictEqual(orgScopeService.evaluatePermission(supervisorScope, 'workforce.payroll.view').allowed, false);
  assert.strictEqual(orgScopeService.evaluatePermission(cleanerScope, 'workforce.payroll.view').allowed, false);
  assert.strictEqual(orgScopeService.evaluatePermission(customerScope, 'workforce.payroll.view').allowed, false);

  // Security admin strictly denied for non-superadmin
  assert.strictEqual(orgScopeService.evaluatePermission(superScope, 'admin.users.manage').allowed, true);
  assert.strictEqual(orgScopeService.evaluatePermission(financeScope, 'admin.users.manage').allowed, false);
  assert.strictEqual(orgScopeService.evaluatePermission(supervisorScope, 'admin.users.manage').allowed, false);
  assert.strictEqual(orgScopeService.evaluatePermission(cleanerScope, 'admin.users.manage').allowed, false);

  // Cross-BU finance isolation
  assert.strictEqual(orgScopeService.evaluatePermission(financeScope, 'finance.ar.view', { businessUnitId: 'bu-1' }).allowed, true);
  assert.strictEqual(orgScopeService.evaluatePermission(financeScope, 'finance.ar.view', { businessUnitId: 'bu-2' }).allowed, false);

  // Refund threshold fails closed for finance_admin without configured threshold
  assert.strictEqual(
    orgScopeService.evaluatePermission(financeScope, 'finance.refund.approve', {
      businessUnitId: 'bu-1',
      refundAmount: 500,
      refundThresholdConfigured: false,
    }).allowed,
    false
  );
});

console.log(`\nStage 10.3 Contract Tests: ${passed} passed, ${failed} failed\n`);
process.exit(failed > 0 ? 1 : 0);

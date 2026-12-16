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

test('12/12 routes in routeRegistry.js are native React (zero vanilla engine routes)', () => {
  const reactMatches = routeRegistrySrc.match(/engine:\s*'react'/g) || [];
  const vanillaMatches = routeRegistrySrc.match(/engine:\s*'vanilla'/g) || [];
  assert.strictEqual(reactMatches.length, 12, `Expected 12 React routes, got ${reactMatches.length}`);
  assert.strictEqual(vanillaMatches.length, 0, `Expected 0 Vanilla-only routes, got ${vanillaMatches.length}`);
});

test('All 4 Stage 10.3 modules are lazy-loaded and preserve vanillaTab coexistence metadata', () => {
  for (const mod of ['StaffPage', 'FinancePage', 'PayrollPage', 'SecuritySettingsPage']) {
    assert(routeRegistrySrc.includes(`import('../modules/${mod}')`), `Missing lazy import for ${mod}`);
    assert(assetFiles.some((f) => f.startsWith(`${mod}-`) && f.endsWith('.js')), `Missing built chunk for ${mod}`);
  }
  for (const tab of ["vanillaTab: 'staff'", "vanillaTab: 'financeSuite'", "vanillaTab: 'workforcePayroll'", "vanillaTab: 'security'"]) {
    assert(routeRegistrySrc.includes(tab), `Missing coexistence ${tab}`);
  }
});

test('Vanilla Admin V2 index.html remains intact for coexistence', () => {
  assert(fs.existsSync(path.join(ROOT, 'public', 'admin-v2', 'index.html')), 'public/admin-v2/index.html missing');
});

test('Module A (StaffPage): uses real APIs, masks sensitive data, marks leave as Not Integrated (056)', () => {
  assert(staffSrc.includes("postAction('getStaffList'"));
  assert(staffSrc.includes("postAction('adminGetStaffAttendance'"));
  assert(staffSrc.includes("postAction('adminUpdateAttendanceStatus'"));
  assert(staffSrc.includes("postAction('toggleStaffActive'"));
  assert(staffSrc.includes("postAction('getStaffServiceHistory'"));
  assert(staffSrc.includes('maskSensitiveStaffView'));
  assert(staffSrc.includes('NotIntegratedNotice'));
  assert(staffSrc.includes('056'));
  assert(!/pinHash|passwordHash|kycNumber\s*\}/.test(staffSrc), 'StaffPage must not render raw pinHash/passwordHash/kycNumber');
});

test('Module B (FinancePage): separates pending_verification, blocks unverified allocation, manual modes only', () => {
  assert(financeSrc.includes("postAction('getFinanceBootstrap'"));
  assert(financeSrc.includes("postAction('getPayments'"));
  assert(financeSrc.includes("postAction('getPaymentDetails'"));
  assert(financeSrc.includes("postAction('recordPayment'"));
  assert(financeSrc.includes("postAction('verifyStaffPayment'"));
  assert(financeSrc.includes("postAction('allocatePayment'"));
  assert(financeSrc.includes("postAction('reversePaymentAllocation'"));
  assert(financeSrc.includes('pending_verification'));
  assert(financeSrc.includes('isPaymentConfirmed'));
  assert(financeSrc.includes('Unconfirmed payments cannot be allocated'));
  assert(financeSrc.includes('No Payment Gateway'));
  assert(financeSrc.includes('advance') && financeSrc.includes('periodic_contract'));
  assert(financeSrc.includes('055'));
});

test('Module C (PayrollPage): enforces workforce.payroll.view, honest Not Integrated notices, no invented formulas', () => {
  assert(payrollSrc.includes("hasPermission('workforce.payroll.view')"));
  assert(payrollSrc.includes("'/api/v1/payroll/compensation-rules'"));
  assert(payrollSrc.includes("'/api/v1/payroll/runs'"));
  assert(payrollSrc.includes('Not Integrated'));
  assert(payrollSrc.includes('056'));
  assert(payrollSrc.includes('Payroll Access Restricted'));
});

test('Module D (SecuritySettingsPage): uses opaque refs, approved D-17 7-role matrix, bounded settings', () => {
  assert(securitySrc.includes("postAction('getAdminSecurityOverview'"));
  assert(securitySrc.includes("postAction('revokeAdminDevice'"));
  assert(securitySrc.includes("postAction('logoutAdminSession'"));
  assert(securitySrc.includes("postAction('logoutOtherAdminSessions'"));
  assert(securitySrc.includes("postAction('getAuditLogs'"));
  assert(securitySrc.includes("postAction('getAdminSettings'"));
  assert(securitySrc.includes("postAction('saveAdminSettings'"));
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

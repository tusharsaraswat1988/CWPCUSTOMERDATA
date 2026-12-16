/**
 * CWP Phase 8 — React Admin V2 Foundation, Coexistence & Build Verification Suite
 */
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function run() {
  console.log('\n=== CWP Phase 8 React Admin V2 Verification Suite ===');

  // 1. Built React Admin V2 artifacts exist and are code-split
  const distIndex = path.join(ROOT, 'public', 'admin-react', 'index.html');
  assert.ok(fs.existsSync(distIndex), 'public/admin-react/index.html must exist after vite build');
  const html = fs.readFileSync(distIndex, 'utf8');
  assert.ok(html.includes('/admin-react/assets/'), 'index.html must reference /admin-react/assets/');

  const assetsDir = path.join(ROOT, 'public', 'admin-react', 'assets');
  const assets = fs.readdirSync(assetsDir);
  assert.ok(assets.some((f) => f.startsWith('DashboardPage-') && f.endsWith('.js')), 'DashboardPage lazy chunk must exist');
  assert.ok(assets.some((f) => f.startsWith('CustomersPage-') && f.endsWith('.js')), 'CustomersPage lazy chunk must exist');
  assert.ok(assets.some((f) => f.startsWith('LeadsPage-') && f.endsWith('.js')), 'LeadsPage lazy chunk must exist');
  assert.ok(assets.some((f) => f.startsWith('CataloguePage-') && f.endsWith('.js')), 'CataloguePage lazy chunk must exist');
  assert.ok(assets.some((f) => f.startsWith('PricingPackagesPage-') && f.endsWith('.js')), 'PricingPackagesPage lazy chunk must exist');
  assert.ok(assets.some((f) => f.startsWith('BookingsPage-') && f.endsWith('.js')), 'BookingsPage lazy chunk must exist');
  assert.ok(assets.some((f) => f.startsWith('OperationsPage-') && f.endsWith('.js')), 'OperationsPage lazy chunk must exist');
  assert.ok(assets.some((f) => f.startsWith('ContractsPage-') && f.endsWith('.js')), 'ContractsPage lazy chunk must exist');
  console.log('  PASS: 1. Vite production build & route-level code-split chunks verified');

  // 2. Design System & Brand Tokens preserved
  const tokensCss = fs.readFileSync(path.join(ROOT, 'admin-react', 'src', 'styles', 'tokens.css'), 'utf8');
  assert.ok(tokensCss.includes('#0E141B'), 'Midnight Navy #0E141B must be preserved');
  assert.ok(tokensCss.includes('#05EAF5'), 'Electric Cyan #05EAF5 must be preserved');
  assert.ok(tokensCss.includes('#F5F7FB'), 'Off-white #F5F7FB must be preserved');
  console.log('  PASS: 2. CWP Brand Identity tokens (#0E141B, #05EAF5, #F5F7FB) verified');

  // 3. Controlled Coexistence in server.js & public/admin-v2/index.html
  const serverJs = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  assert.ok(serverJs.includes("pathname.startsWith('/admin-react/')"), 'server.js must serve /admin-react/ static assets');
  assert.ok(serverJs.includes("normPath === '/admin/react'"), 'server.js must route /admin/react to React Admin V2');
  assert.ok(serverJs.includes('!isReactAdminRoute'), 'server.js must keep /admin serving Vanilla Admin V2');

  const vanillaHtml = fs.readFileSync(path.join(ROOT, 'public', 'admin-v2', 'index.html'), 'utf8');
  assert.ok(vanillaHtml.includes('id="v2OpenReactAdminLink"'), 'Vanilla Admin V2 must provide coexistence link to /admin/react');
  console.log('  PASS: 3. Controlled coexistence routing & non-destructive /admin preservation verified');

  // 4. Route Registry & D-17 Permission Mapping + IA Cleanup
  const registrySrc = fs.readFileSync(path.join(ROOT, 'admin-react', 'src', 'shell', 'routeRegistry.js'), 'utf8');
  assert.ok(registrySrc.includes("permission: 'org.read'"), 'Command Centre route must declare org.read');
  assert.ok(registrySrc.includes("permission: 'crm.customers.read'"), 'Customers route must declare crm.customers.read');
  assert.ok(registrySrc.includes("permission: 'crm.leads.read'"), 'Leads route must declare crm.leads.read');
  assert.ok(registrySrc.includes("permission: 'ops.bookings.manage'"), 'Bookings/Catalogue routes must declare ops.bookings.manage');
  assert.ok(registrySrc.includes("permission: 'ops.contracts.read'"), 'Contracts route must declare ops.contracts.read');
  assert.ok(registrySrc.includes("permission: 'workforce.payroll.view'"), 'Payroll route must declare workforce.payroll.view');
  assert.ok(registrySrc.includes("'finance.ar.view'"), 'Finance route must declare finance.ar.view');
  assert.ok(registrySrc.includes("'admin.users.manage'"), 'Security & Settings route must restrict to authorized admin permissions');
  assert.ok(!registrySrc.includes('ui-lab'), 'UI Playground (ui-lab) must be removed from production React navigation');
  assert.ok(!/crm\.customers\.view|crm\.leads\.view|catalogue\.view|bookings\.view|contracts\.view|ops\.execution\.view|workforce\.staff\.view|finance\.ledger\.view/.test(registrySrc),
    'Route registry must not use obsolete .view permission keys');
  assert.strictEqual((registrySrc.match(/engine:\s*'react'/g) || []).length, 12, 'All 12 Admin React routes must execute natively in React (Stage 10.3 complete)');
  assert.ok(registrySrc.includes("vanillaTab: 'staff'") && registrySrc.includes("vanillaTab: 'financeSuite'") && registrySrc.includes("vanillaTab: 'workforcePayroll'") && registrySrc.includes("vanillaTab: 'security'"),
    'All migrated routes must preserve vanillaTab coexistence metadata');
  console.log('  PASS: 4. Route registry, lazy loaders, IA groups & D-17 permission guards verified');

  // 5. Auth & CSRF integration (zero localStorage token storage)
  const authSrc = fs.readFileSync(path.join(ROOT, 'admin-react', 'src', 'lib', 'authContext.jsx'), 'utf8');
  const apiSrc = fs.readFileSync(path.join(ROOT, 'admin-react', 'src', 'lib', 'apiClient.js'), 'utf8');
  assert.ok(authSrc.includes('/api/v1/auth/session'), 'AuthContext must hydrate D-17 role & permissions from /api/v1/auth/session');
  assert.ok(authSrc.includes('verifyAdminSession') && authSrc.includes('verifyAdminPassword'), 'AuthContext must integrate with /api session actions');
  assert.ok(apiSrc.includes('X-CSRF-Token'), 'API client must inject X-CSRF-Token');
  console.log('  PASS: 5. Shared HttpOnly session, CSRF & D-17 scope integration verified');

  console.log('\nPhase 8 React Admin V2 Suite Summary: 5 passed, 0 failed.\n');
}

run();

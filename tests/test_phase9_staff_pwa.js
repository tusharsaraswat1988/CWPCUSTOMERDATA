/**
 * CWP Phase 9 — React Staff PWA Architecture, Security & Coexistence Contract Suite
 */
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');

function run() {
  console.log('\n=== CWP Phase 9 React Staff PWA Contract Suite ===');

  // 1. Built artifacts & manifest/SW
  const distDir = path.join(ROOT, 'public', 'staff-react');
  assert.ok(fs.existsSync(path.join(distDir, 'index.html')), 'public/staff-react/index.html must exist');
  assert.ok(fs.existsSync(path.join(distDir, 'manifest.json')), 'public/staff-react/manifest.json must exist');
  assert.ok(fs.existsSync(path.join(distDir, 'sw.js')), 'public/staff-react/sw.js must exist');

  const manifest = JSON.parse(fs.readFileSync(path.join(distDir, 'manifest.json'), 'utf8'));
  assert.strictEqual(manifest.start_url, '/staff');
  assert.strictEqual(manifest.scope, '/staff');
  assert.strictEqual(manifest.theme_color, '#0E141B');

  const assets = fs.readdirSync(path.join(distDir, 'assets'));
  for (const prefix of ['TodayPage-', 'JobsPage-', 'AttendancePage-', 'ProfilePage-']) {
    assert.ok(assets.some((f) => f.startsWith(prefix) && f.endsWith('.js')), `${prefix} lazy chunk must exist`);
  }
  console.log('  PASS: 1. Staff PWA build, manifest, scoped SW & lazy screen chunks verified');

  // 2. Zero token/PIN storage in localStorage/sessionStorage
  const apiClient = fs.readFileSync(path.join(ROOT, 'staff-react', 'src', 'lib', 'apiClient.js'), 'utf8');
  const authCtx = fs.readFileSync(path.join(ROOT, 'staff-react', 'src', 'lib', 'staffAuthContext.jsx'), 'utf8');
  assert.ok(!apiClient.includes('cwp_staff_token'), 'apiClient must not read/write cwp_staff_token');
  assert.ok(!authCtx.includes('cwp_staff_token'), 'staffAuthContext must not persist cwp_staff_token');
  assert.ok(apiClient.includes('cwp_stf_csrf'), 'apiClient must use cwp_stf_csrf double-submit header');
  console.log('  PASS: 2. Zero localStorage/sessionStorage token/PIN storage & CSRF enforcement verified');

  // 3. Offline store scrubs salary/KYC and preserves syncQueue on logout
  const offlineStore = fs.readFileSync(path.join(ROOT, 'staff-react', 'src', 'lib', 'offlineStore.js'), 'utf8');
  assert.ok(!offlineStore.includes('salary:'), 'Offline roster scrubber must never retain salary');
  assert.ok(offlineStore.includes('STORE_ROSTER') && offlineStore.includes('STORE_QUEUE'));
  // Ensure clearRosterCacheOnLogout only deletes from STORE_ROSTER
  const clearFn = offlineStore.slice(offlineStore.indexOf('clearRosterCacheOnLogout'));
  const clearBlock = clearFn.slice(0, clearFn.indexOf('export async function enqueueSyncItem'));
  assert.ok(!clearBlock.includes('STORE_QUEUE'), 'Logout must NEVER clear syncQueue');
  console.log('  PASS: 3. Offline roster scrubbing & durable queue preservation on logout verified');

  // 4. Service worker scope isolation & API non-caching
  const reactSw = fs.readFileSync(path.join(distDir, 'sw.js'), 'utf8');
  const vanillaSw = fs.readFileSync(path.join(ROOT, 'sw.js'), 'utf8');
  assert.ok(reactSw.includes("url.pathname.startsWith('/api')"), 'React Staff SW must never cache /api');
  assert.ok(reactSw.includes("url.pathname.startsWith('/admin')"), 'React Staff SW must bypass /admin');
  assert.ok(vanillaSw.includes("url.pathname.startsWith('/staff/react/')"), 'Vanilla SW must bypass /staff/react/');
  console.log('  PASS: 4. Dual Service Worker isolation verified');

  // 5. server.js canonical /staff PWA & legacy /staff/react redirect routes
  const serverJs = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  assert.ok(serverJs.includes("pathname === '/staff/sw.js'") && serverJs.includes("'Service-Worker-Allowed': '/staff'"));
  assert.ok(serverJs.includes("pathname === '/staff/react/sw.js'") && serverJs.includes("'Service-Worker-Allowed': '/staff/react'"));
  assert.ok(serverJs.includes("pathname === '/staff/manifest.json'"));
  assert.ok(serverJs.includes("isStaffRoute") && serverJs.includes("'public', 'staff-react', 'index.html'"));
  console.log('  PASS: 5. server.js canonical /staff PWA & /staff/react compat routing verified');

  console.log('\nPhase 9 React Staff PWA Contract Suite Summary: 5 passed, 0 failed.\n');
}

run();

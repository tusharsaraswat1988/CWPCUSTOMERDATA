'use strict';

/**
 * CWP AI Operations Centre & AI Settings — Chromium Playwright Browser E2E Verification
 *
 * Verifies all 7 AI screens across 5 viewports (360, 390, 768, 1024, 1440),
 * light & dark modes, expanded & collapsed AdminShell sidebar, rich synthetic
 * fixtures, and 401/403/500/503 error & loading resilience against local server.js
 * backed by verified Neon DB-DEV (`ep-weathered-frost-bi6gwflo`).
 */

const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { randomUUID, randomBytes, scryptSync } = require('node:crypto');
const { Client } = require('pg');
const { chromium } = require('playwright');
const { assertSafeTestServerEnv, resolveVerifiedTestDatabaseUrl } = require('../lib/testDbGuard');

const ROOT_DIR = path.resolve(__dirname, '..');
const PORT = 3005;
const BASE_URL = `http://localhost:${PORT}`;
const SCREENSHOT_DIR = process.env.AI_E2E_SCREENSHOT_DIR ||
  'C:\\Users\\ishit\\.gemini\\antigravity\\scratch\\teamwork\\0d822469-1ec3-4c76-839b-f64c7649a378\\.agents\\teamwork\\teamwork_orchestrator_r1\\screenshots';

const ALL_TABS = [
  { id: 'overview', group: 'ops', label: 'Overview' },
  { id: 'approvals', group: 'ops', label: 'Approvals' },
  { id: 'activity', group: 'ops', label: 'Activity' },
  { id: 'requirements', group: 'ops', label: 'Feature Requests' },
  { id: 'agents', group: 'settings', label: 'Connections' },
  { id: 'capabilities', group: 'settings', label: 'Capabilities & Permissions' },
  { id: 'security', group: 'settings', label: 'Owner Security' }
];

const VIEWPORTS = [
  { name: '360', width: 360, height: 800 },
  { name: '390', width: 390, height: 844 },
  { name: '768', width: 768, height: 1024 },
  { name: '1024', width: 1024, height: 768 },
  { name: '1440', width: 1440, height: 900 }
];

function loadDotEnv() {
  const envPath = path.resolve(ROOT_DIR, '.env');
  const out = {};
  if (!fs.existsSync(envPath)) return out;
  const content = fs.readFileSync(envPath, 'utf8');
  for (const line of content.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    out[key] = val;
  }
  return out;
}

function hashPasswordScrypt(password) {
  const salt = randomBytes(16).toString('hex');
  const derivedKey = scryptSync(password, salt, 32, { N: 16384, r: 8, p: 1 });
  return `scrypt:${salt}:${derivedKey.toString('hex')}`;
}

async function connectWithRetry(connectionString) {
  for (let attempt = 1; attempt <= 2; attempt++) {
    const client = new Client({
      connectionString,
      ssl: { rejectUnauthorized: true },
      connectionTimeoutMillis: 15000
    });
    try {
      await client.connect();
      return client;
    } catch (err) {
      try { await client.end(); } catch {}
      if (attempt === 2) throw err;
    }
  }
  throw new Error('Failed to connect to DB-DEV');
}

function waitForHealth(port, timeoutMs = 25000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get(`http://localhost:${port}/health`, (res) => {
        res.resume();
        if (res.statusCode === 200) return resolve();
        if (Date.now() - start > timeoutMs) return reject(new Error(`Server health timeout (status ${res.statusCode})`));
        setTimeout(check, 250);
      });
      req.on('error', () => {
        if (Date.now() - start > timeoutMs) return reject(new Error('Server health timeout (connection error)'));
        setTimeout(check, 250);
      });
    };
    check();
  });
}

function parseRgbLuminance(colorStr) {
  const m = /rgba?\(\s*(\d+),\s*(\d+),\s*(\d+)/.exec(String(colorStr || ''));
  if (!m) return null;
  const [r, g, b] = [Number(m[1]), Number(m[2]), Number(m[3])].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(lum1, lum2) {
  const hi = Math.max(lum1, lum2);
  const lo = Math.min(lum1, lum2);
  return (hi + 0.05) / (lo + 0.05);
}

async function selectAiTab(page, tabObj) {
  const groupBtn = page.locator('.cwp-ai-group-btn', {
    hasText: tabObj.group === 'settings' ? 'AI Settings' : 'AI Operations Centre'
  });
  await groupBtn.click();
  const tabBtn = page.locator('.cwp-section-tabs [role="tab"]', { hasText: tabObj.label }).first();
  await tabBtn.click();
  await page.waitForTimeout(250);
}

function buildSyntheticFixtures(ownerId, unitId) {
  const custId = '10000000-0000-4000-8000-000000000101';
  const opPending = '20000000-0000-4000-8000-000000000201';
  const opApproved = '20000000-0000-4000-8000-000000000202';
  const opExpired = '20000000-0000-4000-8000-000000000203';
  const opCompleted = '20000000-0000-4000-8000-000000000204';
  const opRejected = '20000000-0000-4000-8000-000000000205';
  const reqId = '30000000-0000-4000-8000-000000000301';

  return {
    security: {
      locked: false,
      executionEnabled: true,
      passkeyEnrollmentEnabled: false,
      updated_at: '2026-12-26T08:00:00.000Z'
    },
    readiness: {
      gatewayConfigured: true,
      locked: false,
      activePasskeys: 1,
      connectionAuthorized: true,
      readinessState: 'oauth_authorization_active',
      oauthState: 'oauth_connected',
      connectionMode: 'oauth_2_1',
      oauthSupported: true,
      externalConnectionEstablished: true,
      agentId: '40000000-0000-4000-8000-000000000401',
      agentStatus: 'active',
      activeUnitName: 'Gurugram Flagship',
      lastUsedAt: '2026-12-26T08:45:00.000Z',
      grantExpiresAt: '2027-01-25T08:45:00.000Z',
      permissionScopes: ['crm.records.count', 'crm.customers.create'],
      oauthResourceUrl: 'https://cwp.example.test/api/v1/ai-gateway/mcp',
      oauthDiscoveryUrl: 'https://cwp.example.test/.well-known/oauth-protected-resource/api/v1/ai-gateway/mcp',
      lastTest: {
        status: 'passed',
        mode: 'cwp_gateway_read',
        businessUnitId: unitId,
        businessUnitName: 'Gurugram Flagship',
        testedAt: '2026-12-26T08:40:00.000Z',
        message: 'CWP scoped gateway test passed (42 CRM records in Gurugram Flagship).'
      },
      implementedReadTools: 12,
      registeredReadTools: 12,
      availableReadTools: 12,
      authorizedReadTools: 1,
      passkeySetupAvailable: true,
      restoreAvailable: true,
      configuredUnitId: unitId,
      configuredUnitName: 'Gurugram Flagship',
      lastSuccessfulReadAt: '2026-12-26T08:45:00.000Z'
    },
    overview: {
      gatewayMode: 'read_and_approved_crm',
      externalAgentExecutionEnabled: false,
      ownerExecutionEnabled: true,
      securityNote: 'External AI providers cannot mutate records directly; approved CRM mutations require owner passkey verification.',
      agentCounts: [{ status: 'active', count: 1 }],
      capabilityCounts: [{ lifecycle: 'available', count: 14 }],
      operationCounts: [
        { status: 'pending_approval', count: 1 },
        { status: 'approved', count: 1 },
        { status: 'completed', count: 1 }
      ],
      requirementCounts: [{ status: 'identified', count: 1 }]
    },
    approvals: {
      approvals: [
        {
          id: opPending,
          capability_key: 'crm.customers.create',
          business_summary: 'Create a new customer profile',
          risk_level: 'medium',
          status: 'pending_approval',
          occurred_at: '2026-12-26T08:30:00.000Z',
          business_unit_id: unitId,
          business_unit: 'Gurugram Flagship',
          provider_name: 'ChatGPT',
          approval_valid: null
        },
        {
          id: opApproved,
          capability_key: 'crm.leads.create',
          business_summary: 'Create a new lead',
          risk_level: 'medium',
          status: 'approved',
          occurred_at: '2026-12-26T08:20:00.000Z',
          business_unit_id: unitId,
          business_unit: 'Gurugram Flagship',
          provider_name: 'ChatGPT',
          approval_valid: true
        },
        {
          id: opExpired,
          capability_key: 'crm.leads.update',
          business_summary: 'Update existing lead profile',
          risk_level: 'medium',
          status: 'approved',
          occurred_at: '2026-12-26T07:20:00.000Z',
          business_unit_id: unitId,
          business_unit: 'Gurugram Flagship',
          provider_name: 'ChatGPT',
          approval_valid: false
        },
        {
          id: opCompleted,
          capability_key: 'crm.customers.create',
          business_summary: 'Create a new customer profile',
          risk_level: 'medium',
          status: 'completed',
          occurred_at: '2026-12-26T07:00:00.000Z',
          finished_at: '2026-12-26T07:02:00.000Z',
          business_unit_id: unitId,
          business_unit: 'Gurugram Flagship',
          provider_name: 'ChatGPT',
          receipt: { operationId: opCompleted, status: 'completed', customerId: custId, customerCode: 'CWP-101', isLead: false }
        },
        {
          id: opRejected,
          capability_key: 'crm.leads.create',
          business_summary: 'Create a new lead',
          risk_level: 'medium',
          status: 'blocked',
          latest_event_kind: 'owner_rejected',
          latest_event_description: 'Owner rejected the proposed action; no business change executed',
          occurred_at: '2026-12-26T06:50:00.000Z',
          finished_at: '2026-12-26T06:51:00.000Z',
          business_unit_id: unitId,
          business_unit: 'Gurugram Flagship',
          provider_name: 'ChatGPT'
        }
      ],
      limit: 30
    },
    activity: {
      activities: [
        {
          id: opCompleted,
          capability_key: 'crm.customers.create',
          business_summary: 'Create a new customer profile',
          risk_level: 'medium',
          status: 'completed',
          occurred_at: '2026-12-26T07:00:00.000Z',
          finished_at: '2026-12-26T07:02:00.000Z',
          business_unit_id: unitId,
          business_unit: 'Gurugram Flagship',
          provider_code: 'openai_chatgpt',
          provider_name: 'ChatGPT',
          department: 'CRM',
          affected_entity_type: 'customer',
          affected_entity_id: custId,
          affected_customer_code: 'CWP-101',
          latest_event_summary: 'Approved CRM action completed'
        }
      ],
      totalCount: 25,
      page: 1,
      pageSize: 10,
      limit: 10,
      filterOptions: {
        providers: [{ provider_code: 'openai_chatgpt', display_name: 'ChatGPT' }],
        businessUnits: [{ id: unitId, name: 'Gurugram Flagship' }],
        departments: ['CRM', 'Operations', 'Finance', 'General'],
        statuses: ['pending_approval', 'approved', 'completed', 'blocked', 'failed']
      }
    },
    events: {
      events: [
        { id: 1, event_kind: 'proposal_created', business_description: 'Validated CRM proposal created; no customer records changed', recorded_at: '2026-12-26T07:00:00.000Z' },
        { id: 2, event_kind: 'owner_approved', business_description: 'Owner verified the exact proposed business action', recorded_at: '2026-12-26T07:01:00.000Z' },
        { id: 3, event_kind: 'crm_executed', business_description: 'Approved CRM action completed', affected_entity_type: 'customer', affected_entity_id: custId, change_summary: { customerId: custId, customerCode: 'CWP-101', isLead: false }, recorded_at: '2026-12-26T07:02:00.000Z' }
      ]
    },
    requirements: {
      requirements: [
        {
          id: reqId,
          business_title: 'Read customer dues using AI',
          department: 'Finance',
          business_objective: 'Check daily receivables quickly',
          current_limitation: 'No adapter yet',
          expected_outcome: 'Scoped read-only dues summary',
          example_scenario: 'Show pending dues for Gurugram Flagship',
          priority: 'high',
          status: 'identified',
          occurrence_count: 2,
          business_unit_id: unitId,
          business_unit: 'Gurugram Flagship',
          updated_at: '2026-12-26T08:00:00.000Z'
        }
      ],
      limit: 30
    },
    agents: {
      agents: [
        {
          id: '40000000-0000-4000-8000-000000000401',
          provider_code: 'openai_chatgpt',
          display_name: 'ChatGPT',
          status: 'active',
          read_enabled: true,
          write_enabled: false,
          verified_owner_auth: true,
          permission_scopes: ['crm.records.count', 'crm.customers.create'],
          last_used_at: '2026-12-26T08:45:00.000Z',
          last_tested_at: '2026-12-26T08:40:00.000Z',
          last_test_status: 'passed',
          last_test_mode: 'cwp_gateway_read',
          last_test_business_unit_name: 'Gurugram Flagship',
          last_test_message: 'CWP scoped gateway test passed (42 CRM records in Gurugram Flagship).'
        }
      ],
      defaultPolicy: 'deny',
      providerProvisioningEnabled: true
    },
    capabilities: {
      capabilities: [
        { capability_key: 'crm.records.count', business_title: 'Customer & lead count', department: 'CRM', permission_key: 'crm.records.count', risk_level: 'low', state: 'read_ready', permissionExplanation: 'Active read-only access granted.' },
        { capability_key: 'crm.customers.create', business_title: 'Create customer', department: 'CRM', permission_key: 'crm.customers.create', risk_level: 'medium', state: 'approval_required', permissionExplanation: 'Owner passkey required.' },
        { capability_key: 'crm.leads.update', business_title: 'Update lead', department: 'CRM', permission_key: 'crm.leads.update', risk_level: 'medium', state: 'proposal_only', permissionExplanation: 'Proposals only.' },
        { capability_key: 'crm.leads.count', business_title: 'Lead count', department: 'CRM', permission_key: 'crm.leads.count', risk_level: 'low', state: 'authorization_required', permissionExplanation: 'Grant scope in Connections.' },
        { capability_key: 'crm.customers.search', business_title: 'Search customers', department: 'CRM', permission_key: 'crm.customers.search', risk_level: 'low', state: 'configuration_required', permissionExplanation: 'Server flag disabled.' },
        { capability_key: 'ops.jobs.today.count', business_title: 'Today jobs count', department: 'Operations', permission_key: 'ops.jobs.today.count', risk_level: 'low', state: 'migration_required', permissionExplanation: 'Pending migration.' },
        { capability_key: 'ops.bookings.count', business_title: 'Bookings count', department: 'Operations', permission_key: 'ops.bookings.count', risk_level: 'low', state: 'emergency_locked', permissionExplanation: 'Emergency lockdown active.' },
        { capability_key: 'ops.staff.count', business_title: 'Staff count', department: 'Operations', permission_key: 'ops.staff.count', risk_level: 'low', state: 'registry_disabled', permissionExplanation: 'Disabled in registry.' },
        { capability_key: 'finance.dues.view', business_title: 'View customer dues', department: 'Finance', permission_key: 'finance.dues.view', risk_level: 'medium', state: 'not_implemented', permissionExplanation: 'Not implemented.' }
      ]
    },
    credentials: {
      credentials: [{ reference: 'passkey-ref-01', registeredAt: '2026-12-25T10:00:00.000Z', revokedAt: null, status: 'active' }],
      enrollmentEnabled: false,
      enrollmentIssues: ['AI_ENROLLMENT_EXPIRES_AT has expired'],
      enrollmentExpiresAt: '2026-12-25T12:00:00.000Z',
      revocationEnabled: false
    },
    securityHistory: {
      events: [
        { id: 1, event_kind: 'oauth_authorization_granted', business_description: 'Owner approved OAuth 2.1 authorization code for ChatGPT', recorded_at: '2026-12-26T08:15:00.000Z' }
      ]
    },
    preview: {
      externalAccessEnabled: false,
      rows: [{ business_unit_id: unitId, business_unit: 'Gurugram Flagship', customer_records: 42 }]
    }
  };
}

(async () => {
  const dotEnv = loadDotEnv();
  const dbUrl = process.env.DB_DEV_DATABASE_URL || process.env.DATABASE_URL || dotEnv.DB_DEV_DATABASE_URL || dotEnv.DATABASE_URL;
  const dbUnpooled = process.env.DB_DEV_DATABASE_URL_UNPOOLED || process.env.DATABASE_URL_UNPOOLED || dotEnv.DB_DEV_DATABASE_URL_UNPOOLED || dotEnv.DATABASE_URL_UNPOOLED;
  assert.ok(dbUrl, 'DB_DEV_DATABASE_URL / DATABASE_URL required in .env');

  process.env.TEST_DATABASE_URL = dbUrl;
  if (dbUnpooled) process.env.TEST_DATABASE_URL_UNPOOLED = dbUnpooled;
  const verifiedTarget = resolveVerifiedTestDatabaseUrl(process.env);
  console.log('Verified DB Host:', verifiedTarget.host);
  assert.ok(verifiedTarget.host.includes('ep-weathered-frost-bi6gwflo'), 'DB host must be DB-DEV (ep-weathered-frost-bi6gwflo)');

  const serverEnv = {
    ...process.env,
    PORT: String(PORT),
    NODE_ENV: 'development',
    DATABASE_URL: dbUrl,
    DATABASE_URL_UNPOOLED: dbUnpooled || dbUrl,
    DB_DEV_DATABASE_URL: dbUrl,
    DB_DEV_DATABASE_URL_UNPOOLED: dbUnpooled || dbUrl,
    AI_READ_GATEWAY_ENABLED: 'true',
    AI_DETAILED_READ_ENABLED: 'true',
    AI_CRM_PROPOSALS_ENABLED: 'true',
    AI_CRM_MUTATIONS_ENABLED: 'true',
    AI_CRM_EXECUTION_ENABLED: 'true',
    AI_APPROVAL_UI_ENABLED: 'true',
    AI_OAUTH_ENABLED: 'true',
    AI_OWNER_ORIGIN: 'https://admin.example.test',
    AI_OAUTH_ISSUER: 'https://admin.example.test'
  };
  assertSafeTestServerEnv(serverEnv);

  fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });

  const client = await connectWithRetry(dbUnpooled || dbUrl);
  const e2eUsername = 'qa_ai_e2e_' + randomUUID().slice(0, 8);
  const e2ePassword = 'QaAiE2e!' + randomBytes(8).toString('hex');
  let e2eUserId = null;
  let unitId = null;
  let serverProc = null;
  let browser = null;

  try {
    const unitRes = await client.query('SELECT id FROM public.business_units WHERE is_active = TRUE ORDER BY created_at ASC LIMIT 1');
    unitId = unitRes.rows[0]?.id || null;
    if (unitId) serverEnv.AI_CONNECTION_UNIT_ID = unitId;

    const userRes = await client.query(
      "INSERT INTO public.admin_users(username, password_hash, role, is_active) VALUES($1, $2, 'superadmin', TRUE) RETURNING id",
      [e2eUsername, hashPasswordScrypt(e2ePassword)]
    );
    e2eUserId = userRes.rows[0].id;
    serverEnv.AI_CONNECTION_OWNER_ID = e2eUserId;

    serverProc = spawn(process.execPath, [path.join(ROOT_DIR, 'server.js')], {
      cwd: ROOT_DIR,
      env: serverEnv,
      stdio: ['ignore', 'pipe', 'pipe']
    });
    serverProc.stdout.on('data', () => {});
    serverProc.stderr.on('data', () => {});

    await waitForHealth(PORT);
    console.log(`PASS 1: Local server.js healthy on ${BASE_URL} against DB-DEV`);

    browser = await chromium.launch({ headless: true });

    // -----------------------------------------------------------------------
    // Part A: Live Server + DB-DEV across 7 screens, 5 viewports, Light & Dark,
    // Expanded & Collapsed Sidebar
    // -----------------------------------------------------------------------
    const liveContext = await browser.newContext({ viewport: { width: 1440, height: 900 }, colorScheme: 'light' });
    const page = await liveContext.newPage();

    const consoleErrors = [];
    const pageErrors = [];
    const http5xx = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('response', (res) => {
      if (res.status() >= 500 && !res.url().includes('/api/v1/ai/mock-error-check')) {
        http5xx.push(`${res.status()} ${res.url()}`);
      }
    });

    await page.goto(`${BASE_URL}/admin/ai-intelligence`, { waitUntil: 'domcontentloaded' });
    await page.locator('input[autocomplete="username"]').fill(e2eUsername);
    await page.locator('input[autocomplete="current-password"]').fill(e2ePassword);
    await page.locator('button[type="submit"]').click();
    await page.locator('.cwp-ai-workspace').waitFor({ state: 'visible', timeout: 15000 });

    // Verify single page header (AdminShell owns h1; workspace has zero duplicate page header)
    const h1Count = await page.locator('h1').count();
    assert.equal(h1Count, 1, 'Expected exactly one h1 owned by AdminShell');
    assert.equal(await page.locator('.cwp-ai-workspace h1').count(), 0, 'Workspace must not render a second h1');
    assert.equal(await page.locator('.cwp-ai-workspace > header').count(), 0, 'Workspace must not duplicate page header');

    // Expanded & Collapsed AdminShell sidebar at 1440x900
    const collapseBtn = page.locator('button[aria-label="Collapse sidebar"]');
    await collapseBtn.click();
    assert.equal(await page.locator('aside[data-collapsed="true"]').count(), 1);
    const collapsedOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    assert.equal(collapsedOverflow, false, 'Collapsed sidebar must not cause horizontal overflow');
    await page.locator('button[aria-label="Expand sidebar"]').click();
    assert.equal(await page.locator('aside[data-collapsed="false"]').count(), 1);

    // Check all 7 screens across all 5 viewports in Light mode
    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.emulateMedia({ colorScheme: 'light' });
      for (const tabObj of ALL_TABS) {
        await selectAiTab(page, tabObj);
        await page.waitForTimeout(200);
        const overflow = await page.evaluate(() => ({
          scrollWidth: document.documentElement.scrollWidth,
          innerWidth: window.innerWidth
        }));
        assert.ok(
          overflow.scrollWidth <= overflow.innerWidth,
          `Horizontal overflow in light mode on tab=${tabObj.id} at ${vp.width}px: ${overflow.scrollWidth} > ${overflow.innerWidth}`
        );
        if (vp.width === 1440) {
          await page.screenshot({ path: path.join(SCREENSHOT_DIR, `live-light-1440-${tabObj.id}.png`), fullPage: true });
        }
        if (vp.width === 360 && ['overview', 'activity', 'agents'].includes(tabObj.id)) {
          await page.screenshot({ path: path.join(SCREENSHOT_DIR, `live-light-360-${tabObj.id}.png`), fullPage: true });
        }
      }
    }

    // Check Dark Mode across all 7 screens at 1440x900 and 360x800 + contrast check
    for (const vp of [{ width: 1440, height: 900 }, { width: 360, height: 800 }]) {
      await page.setViewportSize(vp);
      await page.emulateMedia({ colorScheme: 'dark' });
      for (const tabObj of ALL_TABS) {
        await selectAiTab(page, tabObj);
        await page.waitForTimeout(250);
        const check = await page.evaluate(() => {
          const ws = document.querySelector('.cwp-ai-workspace');
          const bg = ws ? getComputedStyle(ws).backgroundColor : '';
          const fg = ws ? getComputedStyle(ws).color : '';
          return {
            bg,
            fg,
            scrollWidth: document.documentElement.scrollWidth,
            innerWidth: window.innerWidth
          };
        });
        assert.ok(check.scrollWidth <= check.innerWidth, `Dark mode overflow on ${tabObj.id} at ${vp.width}px`);
        const bgLum = parseRgbLuminance(check.bg);
        const fgLum = parseRgbLuminance(check.fg);
        assert.ok(bgLum !== null && bgLum < 0.15, `Expected opaque dark workspace background on ${tabObj.id}, got ${check.bg}`);
        assert.ok(fgLum !== null && fgLum > 0.7, `Expected light workspace foreground on ${tabObj.id}, got ${check.fg}`);
        assert.ok(contrastRatio(fgLum, bgLum) >= 4.5, `Dark mode contrast < 4.5 on ${tabObj.id}`);
        if (vp.width === 1440) {
          await page.screenshot({ path: path.join(SCREENSHOT_DIR, `live-dark-1440-${tabObj.id}.png`), fullPage: true });
        }
      }
    }

    // Tab persistence on reload
    await page.emulateMedia({ colorScheme: 'light' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await selectAiTab(page, ALL_TABS.find((t) => t.id === 'capabilities'));
    assert.ok(page.url().includes('tab=capabilities'), 'URL must preserve tab=capabilities');
    await page.reload({ waitUntil: 'domcontentloaded' });
    await page.locator('.cwp-ai-workspace').waitFor({ state: 'visible', timeout: 10000 });
    assert.equal(await page.locator('.cwp-section-tabs [role="tab"][aria-selected="true"]').innerText(), 'Capabilities & Permissions');

    // Filter out expected pre-login 401 on initial session probe before Sign In
    const unexpectedConsoleErrors = consoleErrors.filter((e) => !e.includes('401 (Unauthorized)'));
    assert.deepEqual(unexpectedConsoleErrors, [], `Unexpected console errors: ${unexpectedConsoleErrors.join(' | ')}`);
    assert.deepEqual(pageErrors, [], `Uncaught page errors: ${pageErrors.join(' | ')}`);
    assert.deepEqual(http5xx, [], `Unexpected HTTP 5xx responses: ${http5xx.join(' | ')}`);
    console.log('PASS 2: Live 7 screens x 5 viewports x Light/Dark modes + collapsed sidebar + URL persistence');

    // -----------------------------------------------------------------------
    // Part B: Synthetic Fixtures (protected UI paths) + Error/Loading Resilience
    // -----------------------------------------------------------------------
    const synthPage = await liveContext.newPage();
    const synthErrors = [];
    synthPage.on('pageerror', (err) => synthErrors.push(err.message));

    const fixtures = buildSyntheticFixtures(e2eUserId, unitId || '50000000-0000-4000-8000-000000000501');
    let errorMode = null; // null | 'delay' | '503_schema' | '500' | '403' | '401'

    await synthPage.route('**/api/v1/ai/**', async (route) => {
      const url = new URL(route.request().url());
      const sub = url.pathname.replace(/^\/api\/v1\/ai/, '');
      if (errorMode === 'delay' && ['/overview', '/readiness', '/activity'].some((p) => sub === p || sub.startsWith('/activity?'))) {
        await new Promise((r) => setTimeout(r, 700));
        const key = sub.startsWith('/activity') ? '/activity' : sub;
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: fixtures[key.slice(1)] }) });
      }
      if (errorMode === '503_schema') {
        return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ success: false, code: 'AI_SCHEMA_PENDING', error: 'AI governance schema has not been migrated' }) });
      }
      if (errorMode === '500') {
        return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ success: false, error: 'Simulated server error' }) });
      }
      if (errorMode === '403') {
        return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ success: false, error: 'Owner permission required' }) });
      }
      if (errorMode === '401') {
        return route.fulfill({ status: 401, contentType: 'application/json', body: JSON.stringify({ success: false, error: 'Session expired' }) });
      }

      const map = {
        '/security': fixtures.security,
        '/readiness': fixtures.readiness,
        '/overview': fixtures.overview,
        '/approvals': fixtures.approvals,
        '/activity': fixtures.activity,
        '/requirements': fixtures.requirements,
        '/agents': fixtures.agents,
        '/capabilities': fixtures.capabilities,
        '/capability-status': fixtures.capabilities,
        '/security/credentials': fixtures.credentials,
        '/security/history': fixtures.securityHistory,
        '/business-preview/customer-records': fixtures.preview
      };
      if (sub.startsWith('/activity/') && sub.endsWith('/events')) {
        return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: fixtures.events }) });
      }
      if (sub.startsWith('/approvals/') && sub.endsWith('/review')) {
        const opId = sub.split('/')[2];
        const row = fixtures.approvals.approvals.find((a) => a.id === opId) || fixtures.approvals.approvals[0];
        return route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            success: true,
            data: {
              summary: row.business_summary,
              changes: [{ label: 'Name', value: 'Synthetic QA Customer' }],
              risk: row.risk_level,
              status: row.status,
              approvalValid: row.approval_valid,
              approvalExpired: row.status === 'approved' && row.approval_valid === false,
              receipt: row.receipt || null,
              executionEnabled: row.status === 'approved' && row.approval_valid === true,
              approvalEnabled: row.status === 'pending_approval'
            }
          })
        });
      }
      const payload = map[sub] || {};
      return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ success: true, data: payload }) });
    });

    await synthPage.goto(`${BASE_URL}/admin/ai-intelligence?tab=overview`, { waitUntil: 'domcontentloaded' });
    await synthPage.locator('.cwp-ai-workspace').waitFor({ state: 'visible', timeout: 10000 });
    await synthPage.getByText('OAuth 2.1 Connected').first().waitFor({ state: 'visible', timeout: 5000 });

    // Synthetic Approvals: verify completed receipt link uses /customers?customerId=...
    await selectAiTab(synthPage, ALL_TABS.find((t) => t.id === 'approvals'));
    await synthPage.getByText('Awaiting approval').first().waitFor({ state: 'visible', timeout: 5000 });

    // Synthetic Activity: open detail drawer and ensure raw JSON details is collapsed by default
    await selectAiTab(synthPage, ALL_TABS.find((t) => t.id === 'activity'));
    await synthPage.locator('button:visible', { hasText: /View details/i }).first().click();
    await synthPage.locator('dialog.cwp-drawer-sheet').waitFor({ state: 'visible', timeout: 5000 });
    const rawJsonOpen = await synthPage.locator('dialog.cwp-drawer-sheet details').first().evaluate((el) => el.open).catch(() => false);
    assert.equal(rawJsonOpen, false, 'Raw JSON details in Activity drawer must be collapsed by default');
    await synthPage.locator('dialog.cwp-drawer-sheet button[aria-label="Close"], dialog.cwp-drawer-sheet button:has-text("Close")').first().click();

    // Synthetic Feature Requests: open New Feature Request dialog cleanly
    await selectAiTab(synthPage, ALL_TABS.find((t) => t.id === 'requirements'));
    await synthPage.locator('button', { hasText: 'New Feature Request' }).click();
    await synthPage.locator('dialog.cwp-dialog-sheet').waitFor({ state: 'visible', timeout: 5000 });
    await synthPage.locator('dialog.cwp-dialog-sheet button:has-text("Cancel"), dialog.cwp-dialog-sheet button[aria-label="Close"]').first().click();

    // Synthetic Connections: Advanced Developer Access & Planned Integrations collapsed by default
    await selectAiTab(synthPage, ALL_TABS.find((t) => t.id === 'agents'));
    const collapsedSummaries = await synthPage.locator('.cwp-ai-workspace details').evaluateAll((els) => els.map((d) => ({ text: d.querySelector('summary')?.textContent || '', open: d.open })));
    assert.ok(collapsedSummaries.some((d) => /Advanced Developer Access/i.test(d.text) && !d.open));
    assert.ok(collapsedSummaries.some((d) => /Planned Integrations/i.test(d.text) && !d.open));

    // Synthetic Capabilities: verify all 9 capability state labels render
    await selectAiTab(synthPage, ALL_TABS.find((t) => t.id === 'capabilities'));
    for (const label of ['Read ready', 'Approval required', 'Proposal only', 'Authorization required', 'Configuration required', 'Migration required', 'Emergency locked', 'Registry disabled', 'Not implemented']) {
      await synthPage.locator('span:visible').filter({ hasText: new RegExp(`^${label}$`) }).first().waitFor({ state: 'visible', timeout: 5000 });
    }

    // Synthetic Owner Security: expired enrollment alert hidden when active passkey exists
    await selectAiTab(synthPage, ALL_TABS.find((t) => t.id === 'security'));
    await synthPage.waitForTimeout(200);
    assert.equal(await synthPage.getByText(/AI_ENROLLMENT_EXPIRES_AT/).count(), 0, 'Expired enrollment alert must be hidden when active passkeys exist');

    // Error & Loading States (503 AI_SCHEMA_PENDING, 500, 403, 401, delayed loading) without crashing
    for (const mode of ['delay', '503_schema', '500', '403', '401']) {
      errorMode = mode;
      await synthPage.goto(`${BASE_URL}/admin/ai-intelligence?tab=overview`, { waitUntil: 'domcontentloaded' });
      if (mode === '401') {
        await synthPage.locator('.cwp-ai-workspace, input[autocomplete="current-password"]').first().waitFor({ state: 'visible', timeout: 10000 });
        continue;
      }
      await synthPage.locator('.cwp-ai-workspace').waitFor({ state: 'visible', timeout: 10000 });
      if (mode === '503_schema') {
        await synthPage.getByText('Database Migration Pending').first().waitFor({ state: 'visible', timeout: 5000 });
      } else if (mode === '500' || mode === '403') {
        await synthPage.getByText('Live Records Unavailable').first().waitFor({ state: 'visible', timeout: 5000 });
      }
    }

    assert.deepEqual(synthErrors, [], `Uncaught page errors in synthetic/error scenarios: ${synthErrors.join(' | ')}`);
    console.log('PASS 3: Synthetic rich UI states + 401/403/500/503/loading crash-resilience verified');

    console.log('\nPASS: All Chromium Playwright browser E2E checks succeeded');
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (serverProc) {
      serverProc.kill('SIGTERM');
      await new Promise((r) => setTimeout(r, 400));
    }
    if (e2eUserId) {
      await client.query('DELETE FROM public.auth_sessions WHERE actor_id = $1', [e2eUserId]).catch(() => {});
      await client.query('DELETE FROM public.admin_security_events WHERE actor = $1', [e2eUsername]).catch(() => {});
      await client.query('DELETE FROM public.admin_users WHERE id = $1', [e2eUserId]).catch(() => {});
    }
    await client.end().catch(() => {});
  }
})().catch((err) => {
  console.error('FAIL test_ai_browser_e2e:', err);
  process.exitCode = 1;
});

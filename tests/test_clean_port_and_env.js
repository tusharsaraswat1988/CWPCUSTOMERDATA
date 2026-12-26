/**
 * CWP Milestone M4 — Safe Port Cleaner & Env Governance Tests
 *
 * Verifies:
 * 1. `scripts/clean-port.js` port parsing (`--port`, `--ports`, `CLEAN_PORTS`, `PORT`, `.env`).
 * 2. `scripts/clean-port.js` process ownership filter (`isOwnedCwpProcess`) rejects PID 0/4,
 *    non-node processes (browsers, IDEs), and unrelated Node scripts while accepting CWP
 *    `server.js` / `vite` processes in this workspace.
 * 3. `cleanPorts` skips non-CWP processes cleanly with `[WARN]` and never kills them.
 * 4. `.env.example`, `.env.development.example`, and `.env.test.example` document required
 *    runtime env vars, use `sslmode=verify-full`, set `AUTO_MIGRATE=false`, and contain zero secrets.
 */
'use strict';

const assert = require('node:assert');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const cleanPort = require('../scripts/clean-port');

const ROOT = path.resolve(__dirname, '..');

function testParsePorts() {
  assert.deepStrictEqual(
    cleanPort.parsePorts({ argv: ['--port=3199'], env: { CLEAN_PORTS: '3005,5173', PORT: '3000' }, envFileContent: 'PORT=4000\n' }),
    [3199],
    '--port=<n> CLI flag should take highest precedence'
  );
  assert.deepStrictEqual(
    cleanPort.parsePorts({ argv: ['--port', '3199'], env: { PORT: '3000' }, envFileContent: 'PORT=4000\n' }),
    [3199],
    '--port <n> CLI flag should take highest precedence'
  );
  assert.deepStrictEqual(
    cleanPort.parsePorts({ argv: ['--ports=3005,5173,3005'], env: {} }),
    [3005, 5173],
    '--ports should deduplicate and parse multiple valid ports'
  );
  assert.deepStrictEqual(
    cleanPort.parsePorts({ argv: ['--ports', '3005,5173'], env: {} }),
    [3005, 5173],
    '--ports <list> should parse multiple valid ports'
  );
  for (const invalidArgv of [
    ['--port'],
    ['--port='],
    ['--port', ''],
    ['--port', '--force'],
    ['--port=99999'],
    ['--port=abc'],
    ['--port=0'],
    ['--ports'],
    ['--ports='],
    ['--ports', ''],
    ['--ports=invalid,70000'],
    ['--ports=3005,invalid'],
    ['--ports=3005,'],
    ['--ports', '3005,70000']
  ]) {
    assert.throws(
      () => cleanPort.parsePorts({
        argv: invalidArgv,
        env: { CLEAN_PORTS: '3005,5173', PORT: '3005' },
        envFileContent: 'PORT=3005\n'
      }),
      /Invalid CLI port argument/,
      `parsePorts should reject invalid CLI argv ${JSON.stringify(invalidArgv)} without falling back`
    );
  }
  const cliErrRes = spawnSync(
    process.execPath,
    [path.join(ROOT, 'scripts/clean-port.js'), '--port'],
    { cwd: ROOT, env: { ...process.env, PORT: '3005' }, encoding: 'utf8' }
  );
  assert.strictEqual(cliErrRes.status, 1, 'clean-port.js CLI should exit 1 when --port is missing a value');
  assert.ok(
    cliErrRes.stderr.includes('[ERROR] Invalid CLI port argument:'),
    `clean-port.js CLI should write clean error to stderr (got: ${cliErrRes.stderr})`
  );
  assert.deepStrictEqual(
    cleanPort.parsePorts({ argv: [], env: { CLEAN_PORTS: '3005, 5173, bad, 70000, 0' }, envFileContent: '' }),
    [3005, 5173],
    'CLEAN_PORTS should ignore invalid ports'
  );
  assert.deepStrictEqual(
    cleanPort.parsePorts({ argv: [], env: { PORT: '3099' }, envFileContent: 'PORT=3005\n' }),
    [3099],
    'PORT env var should override .env file'
  );
  assert.deepStrictEqual(
    cleanPort.parsePorts({ argv: [], env: {}, envFileContent: 'PORT=3012\n' }),
    [3012],
    '.env PORT should be used when CLI and env vars are unset'
  );
  assert.deepStrictEqual(
    cleanPort.parsePorts({ argv: [], env: {}, envFileContent: '' }),
    [3005],
    'Default port 3005 should be returned as fallback'
  );
  assert.strictEqual(cleanPort.isForceFlag(['--force'], {}), true);
  assert.strictEqual(cleanPort.isForceFlag([], {}), false);
  console.log('  PASS: 1. clean-port.js parsePorts & --force flag parsing');
}

function testProcessOwnershipFilter() {
  const repoRoot = 'D:\\cwp customer data app';

  // Must reject PID 0, PID 4, invalid PIDs, and self PID (even with --force for system PIDs)
  for (const pid of [0, 4, -1, NaN, process.pid]) {
    const res = cleanPort.isOwnedCwpProcess(
      { pid, name: 'node.exe', commandLine: `"${repoRoot}\\server.js"` },
      { repoRoot, force: pid <= 4 }
    );
    assert.strictEqual(res.owned, false, `Must reject protected/self PID ${pid}`);
  }

  // Must reject browsers, IDEs, databases, shells
  for (const [name, cmd] of [
    ['chrome.exe', '"C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe" --type=renderer'],
    ['msedge.exe', '"C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"'],
    ['Code.exe', '"C:\\Users\\dev\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe" "D:\\cwp customer data app"'],
    ['postgres.exe', 'postgres.exe -D C:\\pgdata'],
    ['powershell.exe', 'powershell.exe -Command node server.js']
  ]) {
    const res = cleanPort.isOwnedCwpProcess(
      { pid: 22222, name, commandLine: cmd },
      { repoRoot, force: false }
    );
    assert.strictEqual(res.owned, false, `Must reject non-node process ${name}`);
  }

  // Must reject unrelated Node processes
  for (const cmd of [
    'node D:\\other-project\\server.js',
    '"C:\\Program Files\\nodejs\\node.exe" /opt/unrelated/app.js',
    'node "C:\\other-app\\node_modules\\vite\\bin\\vite.js" --config "C:\\other-app\\vite.config.js"',
    'node other-app/vite.config.js',
    'node "other-app/node_modules/vite/bin/vite.js" --config vite.config.js',
    'node -e "console.log(\'vite.config.js\')"',
    'node -e "require(\'http\').createServer().listen(3005)"',
    ''
  ]) {
    const res = cleanPort.isOwnedCwpProcess(
      { pid: 33333, name: 'node.exe', commandLine: cmd },
      { repoRoot, force: false }
    );
    assert.strictEqual(res.owned, false, `Must reject unrelated node process: ${cmd}`);
  }

  // Must accept CWP Node processes
  for (const [name, cmd] of [
    ['node.exe', `"C:\\Program Files\\nodejs\\node.exe" "${repoRoot}\\server.js"`],
    ['node.exe', 'node  server.js'],
    ['node.exe', 'node "node_modules/vite/bin/vite.js" --config vite.config.js'],
    ['node.exe', 'node vite --config vite.staff.config.js'],
    ['node', 'node /d/cwp customer data app/server.js']
  ]) {
    const res = cleanPort.isOwnedCwpProcess(
      { pid: 44444, name, commandLine: cmd },
      { repoRoot, force: false }
    );
    assert.strictEqual(res.owned, true, `Must accept CWP node process: ${name} -> ${cmd}`);
  }

  // Explicit --force accepts non-CWP user-space process with pid > 4
  const forced = cleanPort.isOwnedCwpProcess(
    { pid: 55555, name: 'python.exe', commandLine: 'python -m http.server 3005' },
    { repoRoot, force: true }
  );
  assert.strictEqual(forced.owned, true, 'Explicit --force should allow terminating pid > 4');
  console.log('  PASS: 2. clean-port.js ownership filter protects system/browsers/IDEs/unrelated Node and matches CWP processes');
}

function testCleanPortsExecution() {
  const repoRoot = 'D:\\cwp customer data app';
  const killedPids = [];
  const logs = [];
  const warns = [];
  const mockLogger = {
    log: (m) => logs.push(m),
    warn: (m) => warns.push(m)
  };

  const results = cleanPort.cleanPorts({
    ports: [3005, 5173, 5174],
    force: false,
    repoRoot,
    inspectFn: (port) => {
      if (port === 3005) {
        return [{ pid: 12345, name: 'chrome.exe', commandLine: 'chrome.exe' }];
      }
      if (port === 5173) {
        return [{ pid: 23456, name: 'node.exe', commandLine: 'node  server.js' }];
      }
      return [];
    },
    killFn: (pid) => {
      killedPids.push(pid);
    },
    logger: mockLogger
  });

  assert.deepStrictEqual(killedPids, [23456], 'Only owned CWP PID should be passed to killFn');
  assert.ok(
    warns.some((w) => w.includes('[WARN] Port 3005 held by non-CWP process (chrome.exe, PID 12345) — skipping termination')),
    'Should log explicit [WARN] for non-CWP listener'
  );
  assert.strictEqual(results.find((r) => r.port === 3005).status, 'skipped_non_cwp');
  assert.strictEqual(results.find((r) => r.port === 5173).status, 'terminated');
  assert.strictEqual(results.find((r) => r.port === 5174).status, 'free');
  console.log('  PASS: 3. cleanPorts skips non-CWP listeners cleanly and frees owned CWP ports');
}

function testEnvExampleGovernance() {
  const requiredInMainExample = [
    // DB
    'DATABASE_URL',
    'DATABASE_URL_UNPOOLED',
    'DB_DEV_DATABASE_URL',
    'DB_DEV_DATABASE_URL_UNPOOLED',
    'TEST_DATABASE_URL',
    'TEST_DATABASE_URL_UNPOOLED',
    'PG_STATEMENT_TIMEOUT_MS',
    'ALLOW_INSECURE_DB_SSL',
    // Server / binding
    'NODE_ENV',
    'PORT',
    'HOST',
    'PUBLIC_BASE_URL',
    'ALLOWED_ORIGINS',
    'CLEAN_PORTS',
    // Auth / cookies
    'ADMIN_PASSWORD',
    'STAFF_PIN_PEPPER',
    'SESSION_SECRET',
    // Scheduler
    'DCC_SCHEDULER_ENABLED',
    'DCC_STARTUP_CATCHUP_ENABLED',
    'AUTO_VERIFY_JOBS_ENABLED',
    // Media
    'CLOUDINARY_CLOUD_NAME',
    'CLOUDINARY_API_KEY',
    'CLOUDINARY_API_SECRET',
    'REQUIRE_PERSISTENT_MEDIA',
    // Logging
    'LOG_LEVEL',
    'LOG_FORMAT',
    // Migrations
    'AUTO_MIGRATE=false'
  ];

  const envFiles = ['.env.example', '.env.development.example', '.env.test.example'];
  const contents = {};
  for (const relPath of envFiles) {
    const fullPath = path.join(ROOT, relPath);
    assert.ok(fs.existsSync(fullPath), `${relPath} must exist`);
    contents[relPath] = fs.readFileSync(fullPath, 'utf8');
  }

  for (const key of requiredInMainExample) {
    assert.ok(contents['.env.example'].includes(key), `.env.example must document ${key}`);
  }

  for (const key of [
    'DATABASE_URL',
    'DB_DEV_DATABASE_URL_UNPOOLED',
    'PG_STATEMENT_TIMEOUT_MS',
    'ALLOW_INSECURE_DB_SSL=false',
    'AUTO_MIGRATE=false',
    'HOST',
    'PUBLIC_BASE_URL',
    'STAFF_PIN_PEPPER',
    'SESSION_SECRET',
    'DCC_SCHEDULER_ENABLED',
    'DCC_STARTUP_CATCHUP_ENABLED',
    'AUTO_VERIFY_JOBS_ENABLED',
    'REQUIRE_PERSISTENT_MEDIA',
    'LOG_LEVEL',
    'LOG_FORMAT'
  ]) {
    assert.ok(contents['.env.development.example'].includes(key), `.env.development.example must document ${key}`);
  }

  for (const key of [
    'NODE_ENV=test',
    'TEST_DATABASE_URL',
    'PG_STATEMENT_TIMEOUT_MS',
    'ALLOW_INSECURE_DB_SSL=false',
    'AUTO_MIGRATE=false',
    'HOST',
    'PUBLIC_BASE_URL',
    'STAFF_PIN_PEPPER',
    'SESSION_SECRET',
    'DCC_SCHEDULER_ENABLED=false',
    'DCC_STARTUP_CATCHUP_ENABLED=false',
    'AUTO_VERIFY_JOBS_ENABLED=false',
    'REQUIRE_PERSISTENT_MEDIA=false',
    'LOG_LEVEL',
    'LOG_FORMAT'
  ]) {
    assert.ok(contents['.env.test.example'].includes(key), `.env.test.example must document ${key}`);
  }

  // Secret & SSL hygiene checks across all 3 templates
  const forbiddenPatterns = [
    /npg_[A-Za-z0-9]+/i,
    /ep-still-block/i,
    /ep-quiet-fire/i,
    /ep-round-glitter/i,
    /ep-rough-king/i,
    /ep-gentle-flower/i,
    /ep-wild-wave/i,
    /\bre_[A-Za-z0-9_]{12,}/,
    /AIza[0-9A-Za-z_-]{20,}/,
    /cloudinary:\/\/\d+:[A-Za-z0-9_-]{8,}@/
  ];

  for (const [relPath, text] of Object.entries(contents)) {
    assert.ok(text.includes('AUTO_MIGRATE=false'), `${relPath} must explicitly set AUTO_MIGRATE=false`);
    assert.ok(text.includes('ALLOW_INSECURE_DB_SSL=false'), `${relPath} must explicitly set ALLOW_INSECURE_DB_SSL=false`);

    for (const pattern of forbiddenPatterns) {
      assert.ok(!pattern.test(text), `${relPath} must not contain real secret/prod host matching ${pattern}`);
    }

    const pgUrls = text.match(/postgresql:\/\/[^\s#]+/g) || [];
    for (const url of pgUrls) {
      assert.ok(url.includes('sslmode=verify-full'), `${relPath} PostgreSQL URL must use sslmode=verify-full: ${url}`);
      assert.ok(!url.includes('sslmode=require'), `${relPath} PostgreSQL URL must not use sslmode=require: ${url}`);
      assert.ok(!url.includes('sslmode=disable'), `${relPath} PostgreSQL URL must not use sslmode=disable: ${url}`);
    }
  }

  console.log('  PASS: 4. .env*.example templates govern all required vars, use sslmode=verify-full, set AUTO_MIGRATE=false, and contain zero secrets');
}

function run() {
  console.log('\n=== CWP Milestone M4: Safe Port Cleaner & Env Governance Suite ===');
  testParsePorts();
  testProcessOwnershipFilter();
  testCleanPortsExecution();
  testEnvExampleGovernance();
  console.log('\nMilestone M4 Suite Summary: 4 passed, 0 failed.\n');
}

run();

'use strict';

const assert = require('node:assert');
const cleanPort = require('../scripts/clean-port');

const REPO_ROOT = 'D:\\cwp customer data app';

function run() {
  console.log('\n=== Regression Test: clean-port.js must not kill unrelated Vite projects ===');

  // CWP's own relative Vite invocations should still be recognized as owned
  for (const cmd of [
    'node "node_modules/vite/bin/vite.js" --config vite.config.js',
    'node vite --config vite.staff.config.js',
    `"C:\\Program Files\\nodejs\\node.exe" "${REPO_ROOT}\\node_modules\\vite\\bin\\vite.js" --config "${REPO_ROOT}\\vite.config.js"`
  ]) {
    const owned = cleanPort.isOwnedCwpProcess(
      { pid: 41001, name: 'node.exe', commandLine: cmd },
      { repoRoot: REPO_ROOT, force: false }
    );
    assert.strictEqual(owned.owned, true, `Expected CWP Vite command to be owned: ${cmd}`);
  }

  // Unrelated Vite projects outside repoRoot MUST NOT be killed
  const unrelatedCases = [
    'node "C:\\other-app\\node_modules\\vite\\bin\\vite.js" --config "C:\\other-app\\vite.config.js"',
    'node C:\\other-app\\vite.config.js',
    'node /opt/other-project/vite.config.js'
  ];

  for (const cmd of unrelatedCases) {
    const check = cleanPort.isOwnedCwpProcess(
      { pid: 42001, name: 'node.exe', commandLine: cmd },
      { repoRoot: REPO_ROOT, force: false }
    );
    assert.strictEqual(
      check.owned,
      false,
      `REGRESSION: clean-port.js falsely treats unrelated Vite process as CWP-owned (${check.reason}): ${cmd}`
    );
  }

  const killed = [];
  const res = cleanPort.cleanPorts({
    ports: [5173],
    force: false,
    platform: 'win32',
    repoRoot: REPO_ROOT,
    inspectFn: () => [
      {
        pid: 42002,
        name: 'node.exe',
        commandLine: 'node "C:\\other-app\\node_modules\\vite\\bin\\vite.js" --config "C:\\other-app\\vite.config.js"'
      }
    ],
    killFn: (pid) => killed.push(pid),
    logger: { log: () => {}, warn: () => {} }
  });
  assert.deepStrictEqual(killed, [], 'cleanPorts must not kill unrelated Vite process on port 5173');
  assert.strictEqual(res[0].status, 'skipped_non_cwp');

  console.log('PASS: Unrelated Vite processes safely skipped.');
}

run();

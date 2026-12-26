'use strict';

const assert = require('node:assert');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const appBrandingService = require('../services/appBrandingService');
const cleanPort = require('../scripts/clean-port');

const ROOT = path.resolve(__dirname, '..');

function testBrandingPercentEncodedSvgBypass() {
  const bypassUrls = [
    'https://res.cloudinary.com/demo/image/upload/f_svg%2Cw_200/logo.png',
    'https://res.cloudinary.com/demo/image/upload/w_200%2Cf_svg/logo.png',
    'https://res.cloudinary.com/demo/image/upload/f%5Fsvg/logo.png',
    'https://res.cloudinary.com/demo/image/upload/v1/logo.%73vg',
    'https://res.cloudinary.com/demo/image/upload/v1/logo.svg%3Fv=1'
  ];

  for (const url of bypassUrls) {
    assert.strictEqual(
      appBrandingService.safe(url),
      null,
      `appBrandingService.safe() must reject percent-encoded SVG URL: ${url}`
    );
  }

  const cfg = appBrandingService.publicConfig({
    version: 1,
    headerLogo: 'https://res.cloudinary.com/demo/image/upload/w_200%2Cf_svg/logo.png',
    appIcon: 'https://res.cloudinary.com/demo/image/upload/v1/icon.%73vg'
  });
  assert.strictEqual(cfg.headerLogo, '/cwp-logo.png');
  assert.strictEqual(cfg.appIcon, '/cwp-logo.png');
  assert.deepStrictEqual(cfg.customSlots, []);
  console.log('PASS: 1. appBrandingService rejects percent-encoded SVG URLs');
}

function testCleanPortInvalidCliArgsDoNotFallbackToDefaultPort() {
  for (const invalidArg of ['--port=99999', '--port=abc', '--port=0', '--ports=invalid,70000']) {
    let ports = [];
    let threw = false;
    try {
      ports = cleanPort.parsePorts({
        argv: [invalidArg],
        env: { PORT: '3005', CLEAN_PORTS: '3005,5173' },
        envFileContent: 'PORT=3005\n'
      });
    } catch (_) {
      threw = true;
    }

    assert.ok(
      threw || (Array.isArray(ports) && ports.length === 0),
      `Invalid CLI port arg '${invalidArg}' must not fall back to env/.env/default ports (got ${JSON.stringify(ports)})`
    );
  }

  const cliRes = spawnSync(
    process.execPath,
    [path.join(ROOT, 'scripts/clean-port.js'), '--port=99999'],
    {
      cwd: ROOT,
      env: { ...process.env, PORT: '3005' },
      encoding: 'utf8'
    }
  );
  assert.notStrictEqual(
    cliRes.status,
    0,
    `clean-port.js CLI should exit non-zero on invalid --port=99999 (got status=${cliRes.status}, stdout=${cliRes.stdout}, stderr=${cliRes.stderr})`
  );
  console.log('PASS: 2. scripts/clean-port.js rejects invalid CLI port args without falling back to PORT 3005');
}

function run() {
  console.log('\n=== Gate 2 Challenger Regression Tests ===');
  let passed = 0;
  let failed = 0;
  for (const [name, fn] of [
    ['testBrandingPercentEncodedSvgBypass', testBrandingPercentEncodedSvgBypass],
    ['testCleanPortInvalidCliArgsDoNotFallbackToDefaultPort', testCleanPortInvalidCliArgsDoNotFallbackToDefaultPort]
  ]) {
    try {
      fn();
      passed++;
    } catch (err) {
      failed++;
      console.error(`FAIL: ${name} -> ${err.message}`);
    }
  }
  console.log(`\nGate 2 Challenger Regression Tests: ${passed} passed, ${failed} failed.\n`);
  if (failed > 0) process.exit(1);
}

run();

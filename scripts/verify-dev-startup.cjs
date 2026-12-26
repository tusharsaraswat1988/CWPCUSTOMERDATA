'use strict';
// Exercise the real HTTP server against the approved development database.
// Test mode prevents loading unrelated local integrations and background jobs.
const { spawn } = require('node:child_process');
const { configureBatch03Environment } = require('../tests/helpers/batch03Db.cjs');
configureBatch03Environment();
const env = {};
for (const key of ['PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'TEMP', 'TMP', 'ComSpec']) {
  if (process.env[key]) env[key] = process.env[key];
}
Object.assign(env, {
  NODE_ENV: 'test', PORT: '45871', HOST: '127.0.0.1',
  DATABASE_URL: process.env.DATABASE_URL,
  DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED,
  AUTO_MIGRATE: 'false', DCC_SCHEDULER_ENABLED: 'false',
  COMM_ENGINE_ENABLED: 'false', COMM_WORKER_ENABLED: 'false',
  ATTENDANCE_REMINDER_SCHEDULER_ENABLED: 'false'
});
const child = spawn(process.execPath, ['server.js'], { env, stdio: 'ignore', windowsHide: true });
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function main() {
  try {
    for (let i = 0; i < 90; i++) {
      if (child.exitCode !== null) throw new Error('Server exited before readiness');
      try {
        const response = await fetch('http://127.0.0.1:45871/health/ready');
        const body = await response.json();
        console.log('HTTP readiness:', response.status, JSON.stringify({status: body.status, readiness: body.readiness, checks: body.checks}));
        if (!response.ok) throw new Error('Readiness failed');
        const { chromium } = require('playwright');
        const browser = await chromium.launch();
        try {
          for (const width of [390, 768, 1440]) {
            for (const portal of ['admin', 'staff']) {
              const page = await browser.newPage({ viewport: { width, height: 900 }, serviceWorkers: 'block' });
              try {
                const navigation = await page.goto('http://127.0.0.1:45871/' + portal);
                if (!navigation?.ok()) throw new Error('Portal navigation failed');
                await page.getByText(/sign in|log in|login/i).first().waitFor({ timeout: 15000 });
                console.log('PASS live portal entry', portal, width);
              } finally { await page.close(); }
            }
          }
        } finally { await browser.close(); }
        return;
      } catch (error) {
        if (error.message !== 'fetch failed') throw error;
        await sleep(1000);
      }
    }
    throw new Error('Server readiness timed out');
  } finally { child.kill(); }
}
main().catch(error => { console.error(error.message); process.exitCode = 1; });

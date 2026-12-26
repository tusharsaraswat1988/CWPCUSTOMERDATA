'use strict';
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const { spawn } = require('node:child_process');
const { chromium } = require('playwright');
const root = path.resolve(__dirname, '..');
const name = 'bi-fixture-' + process.pid;
const html = path.join(root, 'admin-react', name + '.html');
const jsx = path.join(root, 'admin-react', name + '.jsx');

async function main() {
  fs.writeFileSync(html, '<div id="root"></div><script type="module" src="./' + name + '.jsx"></script>', { flag: 'wx' });
  fs.writeFileSync(jsx, `import React from 'react'; import {createRoot} from 'react-dom/client';
    import './src/styles/tokens.css'; import {BusinessReadInventory} from './src/modules/ai/BusinessReadInventory';
    createRoot(document.getElementById('root')).render(<BusinessReadInventory/>);`, { flag: 'wx' });
  let server, browser;
  try {
    server = spawn(process.execPath, [path.join(root, 'node_modules/vite/bin/vite.js'), '--config', 'vite.config.js',
      '--host', '127.0.0.1', '--port', '5189', '--strictPort'], { cwd: root, windowsHide: true, stdio: 'pipe' });
    const url = 'http://127.0.0.1:5189/admin-react/' + name + '.html';
    // Vite serves the configured base from the admin-react root.
    const target = 'http://127.0.0.1:5189/admin-react/' + name + '.html';
    let ready = false;
    for (let i = 0; i < 80; i++) {
      try { if ((await fetch(target)).ok) { ready = true; break; } } catch (_) {}
      if (server.exitCode !== null) break;
      await new Promise(resolve => setTimeout(resolve, 250));
    }
    assert.ok(ready, 'Fixture server did not start: ' + url);
    browser = await chromium.launch({ headless: true });
    for (const width of [390, 768, 1440]) for (const dark of [false, true]) {
      const page = await browser.newPage({ viewport: { width, height: 900 }, colorScheme: dark ? 'dark' : 'light' });
      await page.goto(target);
      if (dark) await page.evaluate(() => document.documentElement.classList.add('dark'));
      await page.getByText('Internal Business Read Inventory').waitFor();
      await page.getByText('Finance (1)').click();
      assert.ok(await page.getByText('Read canonical outstanding receivables').isVisible());
      await page.getByLabel('Search business reads').fill('no matching item');
      assert.ok(await page.getByText('No matching business reads.').isVisible());
      await page.close();
    }
    console.log('PASS Chromium business inventory at 3 widths in light and dark modes');
  } finally {
    if (browser) await browser.close();
    if (server) server.kill();
    fs.rmSync(html, { force: true }); fs.rmSync(jsx, { force: true });
  }
}
main().catch(err => { console.error(err.message); process.exitCode = 1; });

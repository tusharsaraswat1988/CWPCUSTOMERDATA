'use strict';
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { handlePublicLegalPage } = require('../routes/publicLegalPages');
const paths = ['/privacy', '/terms', '/refund', '/data-deletion'];
const titles = ['Privacy Policy', 'Terms &amp; Conditions', 'Refund &amp; Satisfaction Policy', 'User Data Deletion Instructions'];
const server = http.createServer((req, res) => {
  if (!handlePublicLegalPage(req, res, new URL(req.url, 'http://localhost').pathname)) {
    res.writeHead(404); res.end('not handled');
  }
});
(async () => {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  try {
    for (let i = 0; i < paths.length; i++) {
      const p = paths[i];
      const response = await fetch(base + p + '?input=%3Cscript%3E');
      assert.equal(response.status, 200);
      assert.match(response.headers.get('content-type'), /text\/html/);
      const body = await response.text();
      assert.ok(body.includes('<h1>' + titles[i] + '</h1>'));
      assert.ok(body.includes('href="https://cwpdetailers.in' + p + '"'));
      assert.ok(!body.includes('<script>'));
      if (p === '/terms' || p === '/refund') {
        for (const phrase of ['Daily Car Cleaning', 'Doorstep Car Wash', 'Solar Panel Cleaning', 'Klean Solar', 'AMC', 'advance', 'ordinarily non-refundable']) assert.ok(body.includes(phrase), p + ': ' + phrase);
        assert.ok(!body.includes('₹200'));
        assert.ok(!body.includes('₹250'));
        assert.ok(!body.includes('100% refund'));
        assert.ok(!body.includes('battery-powered'));
        assert.ok(body.includes('applicable law'));
      }
      if (p === '/terms') assert.ok(body.includes('customer must provide adequate water and a safe, usable electricity supply'));
      if (p === '/privacy') assert.ok(body.includes('solar panel installation and capacity details'));
      if (p === '/data-deletion') assert.ok(body.includes('solar cleaning AMCs'));
      for (const link of paths) assert.ok(body.includes('href="' + link + '"'));
      const head = await fetch(base + p, { method: 'HEAD' });
      assert.equal(head.status, 200); assert.equal(await head.text(), '');
      assert.equal((await fetch(base + p, { method: 'POST' })).status, 405);
      assert.equal((await fetch(base + p + '/', { redirect: 'manual' })).headers.get('location'), p);
    }
    for (const [alias, canonical] of Object.entries({'/privacy-policy':'/privacy','/terms-of-service':'/terms','/terms-and-conditions':'/terms','/refund-policy':'/refund','/user-data-deletion':'/data-deletion'})) {
      const r = await fetch(base + alias, { redirect: 'manual' });
      assert.equal(r.status, 308); assert.equal(r.headers.get('location'), canonical);
    }
    assert.equal((await fetch(base + '/api/unknown')).status, 404);
    assert.equal((await fetch(base + '/constructor')).status, 404);
    const home = fs.readFileSync(path.join(__dirname, '../public/home.html'), 'utf8');
    for (const p of paths) assert.ok(home.includes('href="' + p + '"'));
    assert.ok(!home.includes('openLegalModal'));
    const entry = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
    assert.ok(entry.includes("require('./routes/publicLegalPages').handlePublicLegalPage(req, res, pathname)"));
    assert.ok(entry.indexOf("require('./routes/publicLegalPages')") < entry.indexOf('// Lightweight Liveness endpoints'));
    console.log('PASS: four public legal documents, links, methods, aliases, query isolation, server wiring');
  } finally { await new Promise(resolve => server.close(resolve)); }
})().catch(error => { console.error(error); process.exitCode = 1; });

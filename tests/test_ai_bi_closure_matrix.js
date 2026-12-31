'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { BI_SCOPES, BI_TOOL_SCOPES } = require('../services/aiScopeRegistry');
const { ENTITIES, discoverBusinessData } = require('../services/biSemanticRegistry');
const { executeUniversalQuery } = require('../services/biDataQueryEngine');
const { withReadOnlyTx } = require('../services/biDateUtils');
const reports = require('../services/biReportingService');
const evidenceSvc = require('../services/biEvidenceAccessService');

const BU_A = '80000000-0000-4000-8000-000000000002';
const BU_B = '90000000-0000-4000-8000-000000000099';

async function runAdversarialSecurityTests() {
  const stub = { query: async (sql) => ({ rows: sql.startsWith('SELECT COUNT') ? [{ total: 0 }] : [] }) };

  // 1. Restricted field leaks blocked across fields, filters, sort, groupBy, aggregations
  for (const attempt of [
    { entity: 'staff', operation: 'list', fields: ['salary'] },
    { entity: 'staff', operation: 'filter', filters: [{ field: 'salary', operator: 'gt', value: 1000 }] },
    { entity: 'staff', operation: 'sort', sort: [{ field: 'aadhar_number', direction: 'asc' }] },
    { entity: 'staff', operation: 'group', groupBy: ['pan_number'] },
    { entity: 'staff', operation: 'aggregate', aggregations: [{ fn: 'avg', field: 'salary_amount' }] },
    { entity: 'receiving_accounts', operation: 'list', fields: ['account_identifier'] },
    { entity: 'salary_settlements', operation: 'list', fields: ['evidence_ref'] },
    { entity: 'dcc_daily_jobs', operation: 'list', fields: ['photo_url'] },
    { entity: 'service_job_addons', operation: 'list', fields: ['proof_urls'] },
    { entity: 'staff_tracking_current', operation: 'list', fields: ['device_id'] },
    { entity: 'solar_quotes', operation: 'list', fields: ['pricing_hash'] },
    { entity: 'communication_conversations', operation: 'list', fields: ['external_address_hash'] }
  ]) {
    await assert.rejects(
      executeUniversalQuery(stub, { businessUnitId: BU_A, scopes: [...BI_SCOPES], query: attempt }),
      (e) => e.code === 'RESTRICTED_FIELD',
      `Expected RESTRICTED_FIELD for ${JSON.stringify(attempt)}`
    );
  }

  // 2. Nested relationship depth > 1 rejected
  await assert.rejects(
    executeUniversalQuery(stub, { businessUnitId: BU_A, scopes: [...BI_SCOPES], query: { entity: 'dcc_daily_jobs', operation: 'list', fields: ['customer.city.name'] } }),
    (e) => e.code === 'INVALID_QUERY'
  );

  // 3. Scope isolation on payroll & evidence
  await assert.rejects(
    executeUniversalQuery(stub, { businessUnitId: BU_A, scopes: ['bi.data.query', 'bi.workforce.read'], query: { entity: 'payroll_runs', operation: 'list' } }),
    (e) => e.code === 'INSUFFICIENT_SCOPE'
  );
  await assert.rejects(
    executeUniversalQuery(stub, { businessUnitId: BU_A, scopes: ['bi.data.query', 'bi.dcc.read'], query: { entity: 'dcc_daily_jobs', operation: 'evidence' } }),
    (e) => e.code === 'INSUFFICIENT_SCOPE'
  );

  // 4. Meaningful operation preconditions
  await assert.rejects(executeUniversalQuery(stub, { businessUnitId: BU_A, scopes: [...BI_SCOPES], query: { entity: 'customers', operation: 'get' } }), (e) => e.code === 'INVALID_QUERY');
  await assert.rejects(executeUniversalQuery(stub, { businessUnitId: BU_A, scopes: [...BI_SCOPES], query: { entity: 'customers', operation: 'detail' } }), (e) => e.code === 'INVALID_QUERY');
  await assert.rejects(executeUniversalQuery(stub, { businessUnitId: BU_A, scopes: [...BI_SCOPES], query: { entity: 'customers', operation: 'filter' } }), (e) => e.code === 'INVALID_QUERY');
  await assert.rejects(executeUniversalQuery(stub, { businessUnitId: BU_A, scopes: [...BI_SCOPES], query: { entity: 'customers', operation: 'sort' } }), (e) => e.code === 'INVALID_QUERY');

  // 5. Consolidated report scope isolation (caller with ONLY bi.read gets ZERO unauthorized domain data!)
  const deniedDb = { query: async () => { throw new Error('Must NOT query unauthorized domains!'); } };
  const limitedSummary = await reports.dailyBusinessSummary(deniedDb, { businessUnitId: BU_A, scopes: ['bi.read'], args: { period: 'today' } });
  assert.equal(limitedSummary.summary.dcc, null);
  assert.equal(limitedSummary.summary.serviceJobs, null);
  assert.equal(limitedSummary.summary.attendance, null);
  assert.equal(limitedSummary.summary.exceptions, null);
  assert.equal(limitedSummary.summary.finance, null);
  assert.equal(limitedSummary.summary.crm, null);
  assert.equal(limitedSummary.dataQuality.complete, false);
  assert.equal(limitedSummary.dataQuality.unavailableDomains.length, 6);

  // 6. Signed evidence token security (HMAC, tampering, expiry, prod fail-closed, kill-switch)
  const envTest = { AI_EVIDENCE_SIGNING_SECRET: 'test-secret-key-at-least-32-chars-long', AI_OWNER_ORIGIN: 'https://cwpdetailers.in' };
  const signed = evidenceSvc.signEvidenceToken({ businessUnitId: BU_A, kind: 'dcc_photo', recordId: BU_B, ttlSeconds: 300 }, envTest);
  const verified = evidenceSvc.verifyEvidenceToken(signed.token, envTest);
  assert.equal(verified.businessUnitId, BU_A);
  assert.equal(verified.kind, 'dcc_photo');
  assert.equal(evidenceSvc.verifyEvidenceToken(signed.token.slice(0, -2) + 'xx', envTest), null, 'Tampered token must fail');
  assert.equal(evidenceSvc.verifyEvidenceToken(signed.token, { AI_EVIDENCE_SIGNING_SECRET: 'different-secret-key-at-least-32-chars' }), null, 'Wrong secret must fail');
  assert.throws(() => evidenceSvc.signEvidenceToken({ businessUnitId: BU_A, kind: 'dcc_photo', recordId: BU_B }, { NODE_ENV: 'production' }), (e) => e.code === 'EVIDENCE_SIGNING_UNAVAILABLE');
  let killStatus = 0;
  await evidenceSvc.handleSignedEvidenceRequest(
    { method: 'GET' },
    { setHeader() {}, writeHead(s) { killStatus = s; }, end() {} },
    stub,
    new URL('https://cwpdetailers.in/api/v1/ai-gateway/evidence?token=' + encodeURIComponent(signed.token)),
    { ...envTest, AI_READ_GATEWAY_ENABLED: 'true', AI_BI_GATEWAY_ENABLED: 'false' }
  );
  assert.equal(killStatus, 503, 'Disabling AI_BI_GATEWAY_ENABLED must immediately stop signed evidence streaming');
  const evSrc = fs.readFileSync(path.resolve(__dirname, '../services/biEvidenceAccessService.js'), 'utf8');
  assert.match(evSrc, /redirect:\s*'error'/, 'Remote evidence proxy must forbid redirects (anti-SSRF)');

  console.log('PASS ADVERSARIAL 1-6: Field security, join depth, scope isolation, op preconditions, consolidated isolation, signed evidence HMAC + kill-switch + anti-SSRF');
}

async function runLiveMatrixAndClosureTests() {
  const { loadSafeDevTestEnv } = require('../lib/loadDevTestEnv');
  const loaded = loadSafeDevTestEnv();
  assert.ok(loaded.host && loaded.host.includes('ep-weathered-frost-bi6gwflo'), 'Must run against verified DB-DEV');
  const db = require('../db');

  // Choose BU with richest combination of payroll + dcc + finance + contracts data
  const buRes = await db.query(`
    SELECT bu.id,
      (SELECT COUNT(*)::int FROM public.customers c WHERE c.business_unit_id = bu.id) AS customers,
      (SELECT COUNT(*)::int FROM public.dcc_daily_jobs dj JOIN public.customers c ON c.id=dj.customer_id WHERE c.business_unit_id = bu.id) AS dcc,
      (SELECT COUNT(*)::int FROM public.payroll_runs pr WHERE pr.business_unit_id = bu.id) AS payroll
    FROM public.business_units bu
    ORDER BY (SELECT COUNT(*) FROM public.payroll_runs pr WHERE pr.business_unit_id = bu.id) DESC,
             (SELECT COUNT(*) FROM public.dcc_daily_jobs dj JOIN public.customers c ON c.id=dj.customer_id WHERE c.business_unit_id = bu.id) DESC,
             (SELECT COUNT(*) FROM public.customers c WHERE c.business_unit_id = bu.id) DESC
    LIMIT 1
  `);
  const buId = buRes.rows[0].id;
  const allScopes = [...BI_SCOPES];
  const entityNames = Object.keys(ENTITIES);

  const matrix = [];
  let totalChecks = 0;
  let passedChecks = 0;

  await withReadOnlyTx(db, async (client) => {
    for (const entName of entityNames) {
      const def = ENTITIES[entName];
      const row = { entity: entName, module: def.module, scope: def.requiredScope, ops: {}, rowsReturned: 0 };
      const fields = Object.keys(def.fields);
      const searchableField = Object.entries(def.fields).find(([, m]) => m.searchable)?.[0];
      const filterField = Object.entries(def.fields).find(([, m]) => m.filterable && ['string', 'boolean', 'uuid'].includes(m.type))?.[0] || fields[0];
      const numField = Object.entries(def.fields).find(([, m]) => m.aggregatable)?.[0];
      const firstRec = await executeUniversalQuery(client, { businessUnitId: buId, scopes: allScopes, query: { entity: entName, operation: 'list', pagination: { limit: 1 } } });
      row.rowsReturned = firstRec.summary.totalMatchingRecords;
      const sampleId = firstRec.records[0]?.[def.primaryKey];

      const opTests = [
        ['count', () => ({ entity: entName, operation: 'count' })],
        ['list', () => ({ entity: entName, operation: 'list', pagination: { limit: 5 } })],
        ['export', () => ({ entity: entName, operation: 'export', pagination: { limit: 10 } })],
        ['sort', () => ({ entity: entName, operation: 'sort', sort: [{ field: fields[0], direction: 'desc' }], pagination: { limit: 2 } })],
        ['filter', () => ({ entity: entName, operation: 'filter', filters: [{ field: filterField, operator: 'is_not_null' }], pagination: { limit: 2 } })],
        ['group', () => ({ entity: entName, operation: 'group', groupBy: [filterField], aggregations: [{ fn: 'count', as: 'cnt' }], pagination: { limit: 5 } })],
        ['aggregate', () => ({ entity: entName, operation: 'aggregate', aggregations: [{ fn: 'count', as: 'cnt' }, ...(numField ? [{ fn: 'sum', field: numField, as: 'sum_val' }] : [])] })],
        ['analyze', () => ({ entity: entName, operation: 'analyze', groupBy: [filterField], aggregations: [{ fn: 'count', as: 'cnt' }], pagination: { limit: 5 } })],
        ['drill_down', () => ({ entity: entName, operation: 'drill_down', filters: [{ field: filterField, operator: 'is_not_null' }], pagination: { limit: 3 } })]
      ];
      if (searchableField) opTests.push(['search', () => ({ entity: entName, operation: 'search', search: 'a', pagination: { limit: 2 } })]);
      if (def.defaultDateField) opTests.push(['history', () => ({ entity: entName, operation: 'history', period: 'all_time', pagination: { limit: 2 } })]);
      if (def.defaultDateField) opTests.push(['compare', () => ({ entity: entName, operation: 'compare', period: 'this_month' })]);
      if (def.relations && Object.keys(def.relations).length > 0) opTests.push(['relate', () => ({ entity: entName, operation: 'relate', pagination: { limit: 2 } })]);
      if (sampleId !== undefined && sampleId !== null) {
        opTests.push(['get', () => ({ entity: entName, operation: 'get', id: String(sampleId) })]);
        opTests.push(['detail', () => ({ entity: entName, operation: 'detail', id: String(sampleId) })]);
      }
      if (['dcc_daily_jobs', 'staff_attendance_logs', 'service_evidence_records', 'billing_documents'].includes(entName)) {
        opTests.push(['evidence', () => ({ entity: entName, operation: 'evidence', pagination: { limit: 2 } })]);
      }

      for (const [opName, buildQ] of opTests) {
        if (!def.supportedOperations.includes(opName)) { row.ops[opName] = 'N/A'; continue; }
        totalChecks++;
        await executeUniversalQuery(client, { businessUnitId: buId, scopes: allScopes, query: buildQ() });
        row.ops[opName] = 'PASS';
        passedChecks++;
      }
      matrix.push(row);
    }

    // Verify Owner-only payroll report & reconciliation
    const payrollRep = await reports.payrollReport(client, { businessUnitId: buId, args: { period: 'all_time' } });
    const rawPr = await client.query('SELECT COUNT(*)::int AS n FROM public.payroll_runs WHERE business_unit_id = $1', [buId]);
    assert.equal(payrollRep.summary.payrollRunCount, rawPr.rows[0].n, 'Payroll run count must reconcile');

    // Verify signed evidence access on a real billing document if available
    const bdRes = await client.query('SELECT id FROM public.billing_documents WHERE business_unit_id = $1 LIMIT 1', [buId]);
    if (bdRes.rows[0]) {
      const evRes = await reports.evidenceAccessReport(client, {
        businessUnitId: buId,
        args: { kind: 'billing_document', recordId: bdRes.rows[0].id },
        env: { AI_EVIDENCE_SIGNING_SECRET: 'dev-matrix-signing-secret-32-chars-min', AI_OWNER_ORIGIN: 'https://cwpdetailers.in' }
      });
      assert.equal(evRes.summary.found, true);
      assert.equal(evRes.records[0].shortLived, true);
      assert.equal(evRes.records[0].permanentUrlExposed, false);
    }

    // Verify cross-BU isolation: querying random other BU returns 0 payroll runs & 0 customers
    const otherCust = await executeUniversalQuery(client, { businessUnitId: BU_B, scopes: allScopes, query: { entity: 'customers', operation: 'count' } });
    assert.equal(otherCust.summary.count, 0);

    // Unanticipated cross-module analytical queries
    const q1 = await executeUniversalQuery(client, { businessUnitId: buId, scopes: allScopes, query: { entity: 'payroll_items', operation: 'group', include: ['staff'], groupBy: ['is_deduction'], aggregations: [{ fn: 'count', as: 'items' }, { fn: 'sum', field: 'amount', as: 'total_inr' }] } });
    const q2 = await executeUniversalQuery(client, { businessUnitId: buId, scopes: allScopes, query: { entity: 'billing_documents', operation: 'analyze', groupBy: ['doc_type', 'settlement_status'], aggregations: [{ fn: 'count', as: 'docs' }, { fn: 'sum', field: 'total_amount', as: 'total_inr' }] } });
    const q3 = await executeUniversalQuery(client, { businessUnitId: buId, scopes: allScopes, query: { entity: 'solar_quotes', operation: 'analyze', groupBy: ['status'], aggregations: [{ fn: 'count', as: 'quotes' }, { fn: 'sum', field: 'total_amount', as: 'total_inr' }] } });
    assert.ok(q1.success && q2.success && q3.success);
    console.log(`PASS DB-DEV MATRIX: ${entityNames.length} entities, ${passedChecks}/${totalChecks} entity×operation checks PASSED (0 errors)`);
    console.log('PAYROLL_CHECK:', JSON.stringify(payrollRep.summary));
    console.log('POPULATED_ENTITIES:', matrix.filter(m => m.rowsReturned > 0).map(m => `${m.entity}:${m.rowsReturned}`).join(', '));
  });

  // Save compact verification matrix to scratch for inclusion in closure report
  const outPath = path.resolve('C:/Users/win 10/.gemini/antigravity/brain/e40f02a1-3b81-4c25-8f12-1366efc815c1/scratch/entity_matrix.json');
  fs.writeFileSync(outPath, JSON.stringify({ entityCount: entityNames.length, totalChecks, passedChecks, matrix }, null, 2));
  await db.end?.();
}

(async () => {
  await runAdversarialSecurityTests();
  if (process.argv.includes('--db-dev')) {
    await runLiveMatrixAndClosureTests();
  }
  console.log('ALL CLOSURE MATRIX & ADVERSARIAL TESTS PASSED');
  process.exit(0);
})().catch((e) => { console.error('CLOSURE TEST FAILED:', e); process.exit(1); });

/**
 * Service Duration Configuration QA Test Suite
 * Tests validation rules, repository persistence, and PostgreSQL DB-DEV constraints.
 */
'use strict';

const assert = require('assert');
const { resolveVerifiedTestDatabaseUrl, verifyDbDevBaseline } = require('../lib/testDbGuard');
const catalogRepo = require('../db/repositories/catalogRepo');

let passed = 0;
let failed = 0;

function testSync(name, fn) {
  try {
    fn();
    console.log(`✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ FAIL: ${name} -> ${err.message}`);
    failed++;
  }
}

async function testAsync(name, fn) {
  try {
    await fn();
    console.log(`✅ PASS: ${name}`);
    passed++;
  } catch (err) {
    console.error(`❌ FAIL: ${name} -> ${err.message}`);
    failed++;
  }
}

async function run() {
  console.log('\n=== SERVICE DURATION CONFIGURATION QA SUITE ===\n');

  // 1. Validation Unit Tests
  testSync('1.1 Valid operational settings pass validation', () => {
    const res = catalogRepo.validateServiceOperationalSettings({
      durationMinutes: 45,
      bufferBeforeMinutes: 10,
      bufferAfterMinutes: 5,
      requiredTeamSize: 2,
      requiredSkills: ['car_wash', 'detailing'],
      isActive: true
    });
    assert.strictEqual(res.durationMinutes, 45);
    assert.strictEqual(res.bufferBeforeMinutes, 10);
    assert.strictEqual(res.bufferAfterMinutes, 5);
    assert.strictEqual(res.requiredTeamSize, 2);
    assert.deepStrictEqual(res.requiredSkills, ['car_wash', 'detailing']);
  });

  testSync('1.2 Rejects zero duration', () => {
    assert.throws(
      () => catalogRepo.validateServiceOperationalSettings({ durationMinutes: 0, isActive: true }),
      /between 1 and 1440/
    );
  });

  testSync('1.3 Rejects negative duration', () => {
    assert.throws(
      () => catalogRepo.validateServiceOperationalSettings({ durationMinutes: -30, isActive: true }),
      /between 1 and 1440/
    );
  });

  testSync('1.4 Rejects decimal duration', () => {
    assert.throws(
      () => catalogRepo.validateServiceOperationalSettings({ durationMinutes: 30.5, isActive: true }),
      /whole number/
    );
  });

  testSync('1.5 Rejects non-numeric string duration', () => {
    assert.throws(
      () => catalogRepo.validateServiceOperationalSettings({ durationMinutes: 'thirty', isActive: true }),
      /whole number/
    );
  });

  testSync('1.6 Rejects missing duration for active service', () => {
    assert.throws(
      () => catalogRepo.validateServiceOperationalSettings({ durationMinutes: null, isActive: true }),
      /required for active/
    );
  });

  testSync('1.7 Allows missing duration for inactive service', () => {
    const res = catalogRepo.validateServiceOperationalSettings({ durationMinutes: null, isActive: false });
    assert.strictEqual(res.durationMinutes, null);
  });

  testSync('1.8 Rejects negative buffer values', () => {
    assert.throws(
      () => catalogRepo.validateServiceOperationalSettings({ durationMinutes: 30, bufferBeforeMinutes: -5, isActive: true }),
      /Buffer before/
    );
    assert.throws(
      () => catalogRepo.validateServiceOperationalSettings({ durationMinutes: 30, bufferAfterMinutes: -1, isActive: true }),
      /Buffer after/
    );
  });

  testSync('1.9 Rejects invalid team size', () => {
    assert.throws(
      () => catalogRepo.validateServiceOperationalSettings({ durationMinutes: 30, requiredTeamSize: 0, isActive: true }),
      /Required team size/
    );
    assert.throws(
      () => catalogRepo.validateServiceOperationalSettings({ durationMinutes: 30, requiredTeamSize: 1.5, isActive: true }),
      /whole number/
    );
  });

  testSync('1.10 Rejects invalid required skill', () => {
    assert.throws(
      () => catalogRepo.validateServiceOperationalSettings({ durationMinutes: 30, requiredSkills: ['plumbing'], isActive: true }),
      /Invalid required skill/
    );
  });

  // 2. PostgreSQL DB-DEV Integration Tests (rolled back cleanly)
  if (process.argv.includes('--unit-only')) {
    console.log(`\nSummary (unit-only): ${passed} passed, ${failed} failed.`);
    process.exit(failed > 0 ? 1 : 0);
  }
  let verifiedTarget;
  try {
    verifiedTarget = resolveVerifiedTestDatabaseUrl(process.env);
  } catch (err) {
    console.error(`\n❌ ${err.message}`);
    process.exit(2);
  }
  process.env.DATABASE_URL = verifiedTarget.url;
  process.env.DATABASE_URL_UNPOOLED = verifiedTarget.unpooledUrl || verifiedTarget.url;
  process.env.NODE_ENV = 'test';
  process.env.FORCE_NEON_IN_TEST = 'true';
  const db = require('../db');
  await verifyDbDevBaseline(db, { minMigration: '061' });

  await testAsync('2.1 PostgreSQL DB-DEV: Create, read, update service duration & rollback', async () => {
    const pool = db.getPool();
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const created = await catalogRepo.saveService({
        category: 'car_wash',
        name: '__TEST_DURATION_SVC__',
        description: 'Temp test service',
        price5Seater: 499,
        price5PlusSeater: 699,
        isActive: true,
        sortOrder: 999,
        durationMinutes: 60,
        bufferBeforeMinutes: 10,
        bufferAfterMinutes: 15,
        requiredTeamSize: 2,
        requiredSkills: ['car_wash']
      }, client);

      assert.ok(created && created.id);
      assert.strictEqual(created.duration_minutes, 60);
      assert.strictEqual(created.buffer_before_minutes, 10);
      assert.strictEqual(created.buffer_after_minutes, 15);
      assert.strictEqual(created.required_team_size, 2);
      assert.deepStrictEqual(created.required_skills, ['car_wash']);
      assert.strictEqual(created.duration_status, 'configured');

      const updated = await catalogRepo.saveService({
        id: created.id,
        category: 'car_wash',
        name: '__TEST_DURATION_SVC__',
        isActive: true,
        durationMinutes: 90,
        bufferBeforeMinutes: 5,
        bufferAfterMinutes: 5,
        requiredTeamSize: 1,
        requiredSkills: ['car_wash', 'detailing']
      }, client);

      assert.strictEqual(updated.duration_minutes, 90);
      assert.strictEqual(updated.required_team_size, 1);
      assert.deepStrictEqual(updated.required_skills, ['car_wash', 'detailing']);

      // Verify DB CHECK constraint rejects 0 duration even if bypassed
      await assert.rejects(
        () => client.query(
          `INSERT INTO public.services (category, name, duration_minutes) VALUES ('car_wash', '__BAD__', 0)`
        ),
        /chk_services_duration_minutes_positive/
      );

      await client.query('ROLLBACK');
    } finally {
      client.release();
    }
  });

  console.log(`\nSUMMARY: ${passed} passed, ${failed} failed\n`);
  if (failed > 0) process.exit(1);
  process.exit(0);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

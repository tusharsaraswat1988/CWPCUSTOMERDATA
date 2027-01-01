'use strict';

/**
 * Extended Integration & Security Regression Suite:
 * Unified DCC Admin Correction, Historical Entry & Evidence Reconciliation
 * Runs strictly against DB-DEV (ep-weathered-frost-bi6gwflo) and cleans up all synthetic rows.
 */

const assert = require('assert');
const crypto = require('crypto');
const db = require('../db/index');
const dccExec = require('../services/dccExecutionService');
const dccEnt = require('../services/dccEntitlementService');
const orgScopeService = require('../services/orgScopeService');

const TINY_PNG_1 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAADklEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64'
);
const TINY_PNG_2 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR42mP8z8AARAwMDAwAAAwBAf+x7H8AAAAASUVORK5CYII=',
  'base64'
);
const TINY_PNG_3 = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAIAAAACCAIAAAD91JpzAAAAEElEQVR42mNk+M/wnwEYAAAFAQGAqA2mJgAAAABJRU5ErkJggg==',
  'base64'
);

const mockUploadFactory = () => {
  let n = 0;
  return async ({ mimeType }) => {
    n += 1;
    return `https://res.cloudinary.com/cwp-test/image/upload/dcc_corr_ext_${Date.now()}_${n}.${mimeType === 'image/png' ? 'png' : 'jpg'}`;
  };
};

async function run() {
  const host = new URL(process.env.DATABASE_URL).hostname;
  if (!host.includes('ep-weathered-frost-bi6gwflo')) {
    throw new Error(`ABORT: Refusing to run tests on non-DEV host: ${host}`);
  }
  console.log(`[TEST] Verified DB-DEV host: ${host}`);

  const fixtureRes = await db.query(`
    SELECT v.id AS vehicle_id, v.customer_id, v.location_id, c.business_unit_id,
           s1.id AS staff_1_id, s2.id AS staff_2_id
    FROM public.vehicles v
    JOIN public.customers c ON c.id = v.customer_id
    JOIN public.service_locations sl ON sl.id = v.location_id
    CROSS JOIN LATERAL (SELECT id FROM public.staff WHERE deleted_at IS NULL ORDER BY created_at ASC LIMIT 1) s1
    CROSS JOIN LATERAL (SELECT id FROM public.staff WHERE deleted_at IS NULL AND id <> s1.id ORDER BY created_at ASC LIMIT 1) s2
    WHERE v.deleted_at IS NULL AND c.deleted_at IS NULL AND c.business_unit_id IS NOT NULL
      AND NOT EXISTS (SELECT 1 FROM public.contracts cnt WHERE cnt.asset_id = v.id AND cnt.contract_type = 'dcc')
      AND NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.vehicle_id = v.id AND b.contract_id IS NOT NULL)
    LIMIT 1
  `);
  const secondVehRes = await db.query(`
    SELECT v.id AS vehicle_id, v.customer_id, v.location_id
    FROM public.vehicles v
    JOIN public.customers c ON c.id = v.customer_id
    WHERE v.deleted_at IS NULL AND c.deleted_at IS NULL AND c.business_unit_id = $1 AND v.id <> $2
      AND NOT EXISTS (SELECT 1 FROM public.contracts cnt WHERE cnt.asset_id = v.id AND cnt.contract_type = 'dcc')
      AND NOT EXISTS (SELECT 1 FROM public.bookings b WHERE b.vehicle_id = v.id AND b.contract_id IS NOT NULL)
    LIMIT 1
  `, [fixtureRes.rows[0].business_unit_id, fixtureRes.rows[0].vehicle_id]);

  const fx = fixtureRes.rows[0];
  const fx2 = secondVehRes.rows[0] || null;
  const testDate = '2024-01-18';
  const mockRt = {
    broadcastAuthoritativeDailyCleanEvent: async () => {},
    broadcastAdminRealtimeEvent: () => {},
  };
  const deps = { uploadToCloudinary: mockUploadFactory(), realtimeEventService: mockRt };
  const entSvc = dccEnt.createDccEntitlementService({ db });

  let testJobId = null;
  let testJobId2 = null;
  let passed = 0;
  const pass = (name) => { passed += 1; console.log(`  PASS [${passed}]: ${name}`); };

  try {
    await db.query(`DELETE FROM public.dcc_daily_jobs WHERE vehicle_id = $1 AND job_date = $2::date`, [fx.vehicle_id, testDate]);
    if (fx2) {
      await db.query(`DELETE FROM public.dcc_daily_jobs WHERE vehicle_id = $1 AND job_date = $2::date`, [fx2.vehicle_id, testDate]);
    }

    const seedRes = await db.query(
      `INSERT INTO public.dcc_daily_jobs (job_date, vehicle_id, customer_id, location_id, assigned_staff_id, frequency, status)
       VALUES ($1::date, $2, $3, $4, $5, 'daily', 'auto_generated') RETURNING *`,
      [testDate, fx.vehicle_id, fx.customer_id, fx.location_id, fx.staff_1_id]
    );
    testJobId = seedRes.rows[0].id;

    // 1. RBAC: staff role denied ops.work.verify
    assert.throws(
      () => orgScopeService.assertPermission({ isSuperadmin: false, role: 'staff', permissions: new Set() }, 'ops.work.verify'),
      /Forbidden|permission|Unrecognized/i
    );
    pass('Unauthorized staff role blocked from ops.work.verify permission');

    // 2. Mandatory reason & Other remarks validation
    await assert.rejects(
      () => dccExec.correctDailyCleanJob({ reportId: testJobId, status: 'completed', reason: '', deps }),
      (e) => e.code === 'OVERRIDE_REASON_REQUIRED'
    );
    await assert.rejects(
      () => dccExec.correctDailyCleanJob({ reportId: testJobId, status: 'completed', reasonCode: 'other', remarks: '', deps }),
      (e) => e.code === 'REMARKS_REQUIRED'
    );
    pass('Mandatory correction reason & "Other" remarks validation');

    // 3. Invalid / malicious image upload (fake JPEG magic bytes / HTML script payload)
    await assert.rejects(
      () => dccExec.correctDailyCleanJob({
        reportId: testJobId,
        status: 'completed',
        reasonCode: 'missed_registration',
        photoAction: 'upload',
        photoData: { base64: `data:image/jpeg;base64,${Buffer.from('<script>alert(1)</script>').toString('base64')}`, mimeType: 'image/jpeg' },
        deps,
      }),
      (e) => e.code === 'INVALID_IMAGE' && e.statusCode === 400
    );
    pass('Invalid/malicious non-image upload rejected (400 INVALID_IMAGE)');

    // 4. Pending -> Completed without image
    const r1 = await dccExec.correctDailyCleanJob({
      reportId: testJobId, expectedVersion: 1, idempotencyKey: `ext-1-${testJobId}`,
      status: 'completed', reasonCode: 'missed_registration', actor: 'test_admin', deps,
    });
    assert.strictEqual(r1.job.status, 'completed');
    assert.strictEqual(r1.job.photo_url, null);
    assert.strictEqual(r1.job.gps_verified, null);
    assert.strictEqual(r1.job.correction_source, 'admin_corrected');
    pass('Pending -> Completed without image (no fake GPS)');

    // 5. Idempotent replay
    const r1Replay = await dccExec.correctDailyCleanJob({
      reportId: testJobId, expectedVersion: 99, idempotencyKey: `ext-1-${testJobId}`,
      status: 'completed', reasonCode: 'missed_registration', actor: 'test_admin', deps,
    });
    assert.strictEqual(r1Replay.idempotent, true);
    pass('Duplicate correction submission is idempotent');

    // 6. Optimistic concurrency conflict
    await assert.rejects(
      () => dccExec.correctDailyCleanJob({
        reportId: testJobId, expectedVersion: 1, status: 'missed', reasonCode: 'admin_reversal', actor: 'test_admin', deps,
      }),
      (e) => e.code === 'CONCURRENT_MODIFICATION' && e.statusCode === 409
    );
    pass('Concurrent Admin correction rejected (409 CONCURRENT_MODIFICATION)');

    // 7. Upload optional Admin supporting image
    const rImg = await dccExec.correctDailyCleanJob({
      reportId: testJobId, expectedVersion: 2, status: 'completed', reasonCode: 'missed_registration',
      photoAction: 'upload',
      photoData: { base64: `data:image/png;base64,${TINY_PNG_1.toString('base64')}`, mimeType: 'image/png' },
      actor: 'test_admin', deps,
    });
    assert.strictEqual(rImg.job.photo_source, 'admin_uploaded');
    assert.ok(rImg.newEvidenceId);
    pass('Pending/Completed optional Admin image stored with admin_exception provenance');

    // 8. Cross-vehicle duplicate evidence rejection
    if (fx2) {
      const seed2 = await db.query(
        `INSERT INTO public.dcc_daily_jobs (job_date, vehicle_id, customer_id, location_id, assigned_staff_id, frequency, status)
         VALUES ($1::date, $2, $3, $4, $5, 'daily', 'auto_generated') RETURNING *`,
        [testDate, fx2.vehicle_id, fx2.customer_id, fx2.location_id, fx.staff_1_id]
      );
      testJobId2 = seed2.rows[0].id;
      await assert.rejects(
        () => dccExec.correctDailyCleanJob({
          reportId: testJobId2, status: 'completed', reasonCode: 'missed_registration',
          photoAction: 'upload',
          photoData: { base64: `data:image/png;base64,${TINY_PNG_1.toString('base64')}`, mimeType: 'image/png' },
          actor: 'test_admin', deps,
        }),
        (e) => e.code === 'CROSS_VEHICLE_DUPLICATE_EVIDENCE' && e.statusCode === 409
      );
      pass('Cross-vehicle duplicate evidence upload rejected (409)');
    } else {
      pass('Cross-vehicle duplicate check skipped (single vehicle fixture)');
    }

    // 9. Replace image
    const rRep = await dccExec.correctDailyCleanJob({
      reportId: testJobId, expectedVersion: 3, status: 'completed', reasonCode: 'wrong_image_uploaded',
      photoAction: 'replace',
      photoData: { base64: `data:image/png;base64,${TINY_PNG_2.toString('base64')}`, mimeType: 'image/png' },
      actor: 'test_admin', deps,
    });
    assert.ok(rRep.invalidatedEvidenceIds.includes(rImg.newEvidenceId));
    assert.ok(rRep.newEvidenceId !== rImg.newEvidenceId);
    pass('Image replacement invalidates previous evidence & activates new image');

    // 10. Remove image WITHOUT replacement (stay Completed)
    const rRem = await dccExec.correctDailyCleanJob({
      reportId: testJobId, expectedVersion: 4, status: 'completed', reasonCode: 'wrong_image_uploaded',
      photoAction: 'remove', actor: 'test_admin', deps,
    });
    assert.strictEqual(rRem.job.status, 'completed');
    assert.strictEqual(rRem.job.photo_url, null);
    assert.strictEqual(rRem.job.photo_source, null);
    assert.ok(rRem.invalidatedEvidenceIds.includes(rRep.newEvidenceId));
    pass('Completed -> Completed image removal without replacement works');

    // 11. Upload fresh image then reverse Completed -> Missed (auto evidence invalidation)
    const rReup = await dccExec.correctDailyCleanJob({
      reportId: testJobId, expectedVersion: 5, status: 'completed', reasonCode: 'missed_registration',
      photoAction: 'upload',
      photoData: { base64: `data:image/png;base64,${TINY_PNG_3.toString('base64')}`, mimeType: 'image/png' },
      actor: 'test_admin', deps,
    });
    const rMissed = await dccExec.correctDailyCleanJob({
      reportId: testJobId, expectedVersion: 6, status: 'missed', reasonCode: 'marked_completed_incorrectly',
      actor: 'test_admin', deps,
    });
    assert.strictEqual(rMissed.job.status, 'missed');
    assert.strictEqual(rMissed.job.photo_url, null);
    assert.ok(rMissed.invalidatedEvidenceIds.includes(rReup.newEvidenceId));
    pass('Completed -> Missed automatically invalidates active evidence');

    // 12. Missed -> Completed -> Unavailable (car_not_available)
    await dccExec.correctDailyCleanJob({
      reportId: testJobId, expectedVersion: 7, status: 'completed', reasonCode: 'admin_reversal', actor: 'test_admin', deps,
    });
    const rUnavail = await dccExec.correctDailyCleanJob({
      reportId: testJobId, expectedVersion: 8, status: 'car_not_available', reasonCode: 'wrong_status_unavailable', actor: 'test_admin', deps,
    });
    assert.strictEqual(rUnavail.job.status, 'car_not_available');
    assert.strictEqual(rUnavail.job.photo_url, null);
    pass('Completed -> Unavailable (car_not_available) succeeds cleanly');

    // 13. Unavailable -> Completed + executing staff attribution
    const rBack = await dccExec.correctDailyCleanJob({
      reportId: testJobId, expectedVersion: 9, status: 'completed', actualStaffId: fx.staff_2_id,
      reasonCode: 'wrong_staff_attribution', actor: 'test_admin', deps,
    });
    assert.strictEqual(String(rBack.job.assigned_staff_id), String(fx.staff_1_id));
    assert.strictEqual(String(rBack.job.actual_staff_id), String(fx.staff_2_id));
    pass('Unavailable -> Completed & executing staff corrected without changing assigned staff');

    // 14. Failed upload leaves DB record completely untouched (no partial commit!)
    const failDeps = {
      ...deps,
      uploadToCloudinary: async () => { throw new Error('Simulated Cloudinary outage'); },
    };
    await assert.rejects(
      () => dccExec.correctDailyCleanJob({
        reportId: testJobId, expectedVersion: 10, status: 'completed', reasonCode: 'wrong_image_uploaded',
        photoAction: 'upload',
        photoData: { base64: `data:image/png;base64,${TINY_PNG_3.toString('base64')}`, mimeType: 'image/png' },
        actor: 'test_admin', deps: failDeps,
      }),
      (e) => e.code === 'PHOTO_UPLOAD_FAILED'
    );
    const afterFail = await db.query(`SELECT version FROM public.dcc_daily_jobs WHERE id = $1`, [testJobId]);
    assert.strictEqual(Number(afterFail.rows[0].version), 10);
    pass('Failed upload leaves DB record unchanged (atomic rollback guarantee)');

    // 15. Reopen to Pending (auto_generated) -> verify SPOOFED client completedAt WITHOUT server capture session is REJECTED!
    const rOpen = await dccExec.correctDailyCleanJob({
      reportId: testJobId, expectedVersion: 10, status: 'auto_generated', reasonCode: 'admin_reversal', actor: 'test_admin', deps,
    });
    const futureSpoofedTs = new Date(Date.now() + 3600_000).toISOString();
    await assert.rejects(
      () => db.withTransaction((client) => entSvc.punchDccJobWithEntitlement(client, {
        jobDateIst: testDate,
        completedAt: futureSpoofedTs, // attacker spoofs future timestamp!
        captureSessionIssuedAt: null, // NO server-issued capture session!
        mutationId: crypto.randomUUID(),
        vehicleId: fx.vehicle_id,
        customerId: fx.customer_id,
        locationId: fx.location_id,
        assignedStaffId: fx.staff_1_id,
        actualStaffId: fx.staff_1_id,
        status: 'completed',
        isAdmin: false,
      })),
      (e) => e.code === 'FRESH_CAPTURE_SESSION_REQUIRED_AFTER_CORRECTION' && e.statusCode === 409
    );
    pass('Spoofed future client completedAt without server capture session REJECTED (409)');

    // 16. Stale server-issued capture session predating Admin correction is REJECTED
    const staleSessionTs = new Date(Date.parse(rOpen.job.corrected_at) - 60_000).toISOString();
    await assert.rejects(
      () => db.withTransaction((client) => entSvc.punchDccJobWithEntitlement(client, {
        jobDateIst: testDate,
        completedAt: futureSpoofedTs,
        captureSessionIssuedAt: staleSessionTs,
        mutationId: crypto.randomUUID(),
        vehicleId: fx.vehicle_id,
        customerId: fx.customer_id,
        locationId: fx.location_id,
        assignedStaffId: fx.staff_1_id,
        actualStaffId: fx.staff_1_id,
        status: 'completed',
        isAdmin: false,
      })),
      (e) => e.code === 'STALE_SUBMISSION_AFTER_CORRECTION' && e.statusCode === 409
    );
    pass('Stale server-issued capture session predating correction REJECTED (409)');

    // 17. Fresh server-issued capture session strictly AFTER Admin reopening SUCCEEDS
    const freshSessionTs = new Date(Date.parse(rOpen.job.corrected_at) + 60_000).toISOString();
    const freshOk = await db.withTransaction((client) => entSvc.punchDccJobWithEntitlement(client, {
      jobDateIst: testDate,
      completedAt: freshSessionTs,
      captureSessionIssuedAt: freshSessionTs,
      mutationId: crypto.randomUUID(),
      vehicleId: fx.vehicle_id,
      customerId: fx.customer_id,
      locationId: fx.location_id,
      assignedStaffId: fx.staff_1_id,
      actualStaffId: fx.staff_1_id,
      status: 'completed',
      photoUrl: 'https://res.cloudinary.com/cwp-test/image/upload/fresh_verified.jpg',
      isAdmin: false,
    }));
    assert.strictEqual(freshOk.job.status, 'completed');
    pass('Fresh server-issued capture session after Admin reopening SUCCEEDS');

    // 18. Historical entry rejects future dates & ineligible dates (no contract/booking)
    await assert.rejects(
      () => dccExec.recordHistoricalDccJob({
        vehicleId: fx.vehicle_id, jobDate: '2099-01-01', status: 'completed',
        reasonCode: 'missing_historical_entry', actor: 'test_admin', deps,
      }),
      (e) => e.code === 'FUTURE_DATE_FORBIDDEN'
    );
    await assert.rejects(
      () => dccExec.recordHistoricalDccJob({
        vehicleId: fx.vehicle_id, jobDate: '2020-01-01', status: 'completed',
        reasonCode: 'missing_historical_entry', actor: 'test_admin', deps,
      }),
      (e) => e.code === 'INELIGIBLE_SERVICE_DATE'
    );
    pass('Historical entry rejects future dates & ineligible dates without contract/booking');

    // 19. Audit trail & invalidated evidence retained for Admin-only inspection
    const hist = await dccExec.getDccCorrectionHistory({ reportId: testJobId });
    assert.ok(hist.corrections.length >= 10, `Expected >=10 audit entries, got ${hist.corrections.length}`);
    assert.ok(hist.evidenceHistory.filter((e) => e.is_invalidated).length >= 3);
    pass('Repeated Admin corrections & invalidated evidence retained in immutable audit history');

    console.log(`\nALL ${passed} EXTENDED INTEGRATION & SECURITY TESTS PASSED ON DB-DEV!`);
  } finally {
    for (const jid of [testJobId, testJobId2].filter(Boolean)) {
      await db.query(`DELETE FROM public.service_evidence_records WHERE audit_metadata->>'dccJobId' = $1`, [String(jid)]).catch(() => {});
      await db.query(`DELETE FROM public.audit_logs WHERE entity_type = 'dcc_daily_job' AND entity_id = $1`, [String(jid)]).catch(() => {});
      await db.query(`DELETE FROM public.dcc_daily_jobs WHERE id = $1`, [jid]).catch(() => {});
    }
    console.log('[TEST] Synthetic DB-DEV test rows cleaned up.');
  }
  process.exit(0);
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});

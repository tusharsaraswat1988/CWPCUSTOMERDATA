'use strict';

const assert = require('assert');
const http = require('http');
const { createWorkforcePgRepo } = require('../db/repositories/workforcePgRepo');
const { handleWorkforceRoute } = require('../routes/v1/workforceRouter');
const orgScopeService = require('../services/orgScopeService');
const mediaUploadService = require('../services/mediaUploadService');
const adminService = require('../services/adminService');
const staffPortalService = require('../services/staffPortalService');
const repos = require('../db/repositories');

const VALID_PNG_DATA_URI =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

async function run() {
  console.log('\n=== Staff Activation Sync & Private KYC Upload Test ===');

  // 1. Verify updateEmploymentState syncs is_active = FALSE / TRUE in SQL params
  {
    const queries = [];
    let currentRow = {
      id: '55555555-5555-4555-8555-555555555501',
      staff_code: 'STF99',
      name: 'Test Staff',
      phone: '9876543210',
      status: 'Inactive',
      employment_status: 'inactive',
      is_active: false,
      business_unit_id: '11111111-1111-4111-8111-111111111111',
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString()
    };
    const mockClient = {
      async query(sql, params = []) {
        queries.push({ sql, params });
        if (sql.includes("to_regclass('public.staff')")) return { rows: [{ ready: true }] };
        if (sql.includes('FROM public.staff WHERE id = $1::uuid')) return { rows: [currentRow] };
        if (/^UPDATE public\.staff\b/.test(sql.trim())) {
          currentRow = {
            ...currentRow,
            status: params[1],
            employment_status: params[2],
            exit_date: params[3],
            is_active: params[4]
          };
          return { rows: [currentRow] };
        }
        return { rows: [] };
      }
    };
    const mockDb = {
      async query(sql, params) { return mockClient.query(sql, params); },
      async withTransaction(fn) { return fn(mockClient); }
    };
    const wfPg = createWorkforcePgRepo({ db: mockDb });
    const activated = await wfPg.updateEmploymentState({
      staffId: currentRow.id,
      newStatus: 'active',
      actor: 'admin'
    });
    assert.strictEqual(activated.status, 'active');
    assert.strictEqual(activated.accessRevoked, false);
    assert.strictEqual(currentRow.is_active, true, 'Activating staff must set is_active = TRUE');

    const deactivated = await wfPg.updateEmploymentState({
      staffId: currentRow.id,
      newStatus: 'inactive',
      actor: 'admin'
    });
    assert.strictEqual(deactivated.status, 'inactive');
    assert.strictEqual(deactivated.accessRevoked, true);
    assert.strictEqual(currentRow.is_active, false, 'Deactivating staff must set is_active = FALSE');
    console.log('  PASS: 1. updateEmploymentState synchronizes public.staff.is_active');
  }

  // 2. Verify staffPortalService.getStaffServiceHistory allows inactive when allowInactive=true (Admin view)
  {
    const db = require('../db');
    const origDbQuery = db.query;
    const origFindById = repos.staff.findById;
    const origFindJobs = repos.serviceJobs.findAll;

    db.query = async () => ({ rows: [] });
    repos.staff.findById = async () => ({
      id: '55555555-5555-4555-8555-555555555502',
      staff_code: 'STF03',
      name: 'Tushar',
      is_active: false,
      status: 'Inactive'
    });
    repos.serviceJobs.findAll = async () => [];

    try {
      await assert.rejects(
        () => staffPortalService.getStaffServiceHistory('55555555-5555-4555-8555-555555555502'),
        /Staff account is deactivated/
      );
      const adminRes = await staffPortalService.getStaffServiceHistory(
        '55555555-5555-4555-8555-555555555502',
        { allowInactive: true }
      );
      assert.strictEqual(adminRes.staffId, 'STF03');
      assert.strictEqual(adminRes.totalCount, 0);
      assert.deepStrictEqual(adminRes.history, []);
      console.log('  PASS: 2. Admin history endpoint allows inactive staff while Staff PWA still blocks');
    } finally {
      db.query = origDbQuery;
      repos.staff.findById = origFindById;
      repos.serviceJobs.findAll = origFindJobs;
    }
  }

  // 3. Verify POST /api/v1/workforce/staff/:id/kyc/upload via mocked Cloudinary + DB
  {
    const origFindById = repos.staff.findById;
    const origUpdateStaff = repos.staff.updateStaff;
    const origLogChange = repos.auditLogs.logChange;
    const origWithTx = require('../db').withTransaction;
    const cloudinary = mediaUploadService.cloudinary;
    const origUpload = cloudinary.uploader.upload;

    process.env.CLOUDINARY_CLOUD_NAME = 'mockcloud';
    process.env.CLOUDINARY_API_KEY = 'mockkey';
    process.env.CLOUDINARY_API_SECRET = 'mocksecret';

    let storedStaff = {
      id: '55555555-5555-4555-8555-555555555503',
      staff_code: 'STF03',
      name: 'Tushar Saraswat',
      business_unit_id: '11111111-1111-4111-8111-111111111111',
      documents: {},
      aadhar_number: null,
      pan_number: null,
      driving_license_number: null
    };

    require('../db').withTransaction = async (fn) => fn({});
    repos.staff.findById = async () => ({ ...storedStaff });
    repos.staff.updateStaff = async (_id, patch) => {
      if (patch.documents !== undefined) storedStaff.documents = patch.documents;
      if (patch.aadharNumber !== undefined) storedStaff.aadhar_number = patch.aadharNumber;
      return { ...storedStaff };
    };
    repos.auditLogs.logChange = async () => ({});
    cloudinary.uploader.upload = async (_uri, opts) => ({
      public_id: opts.public_id,
      resource_type: opts.resource_type,
      format: 'png',
      bytes: 68
    });

    const server = http.createServer(async (req, res) => {
      const parsed = new URL(req.url, 'http://localhost');
      const subPath = parsed.pathname.slice('/api/v1/workforce'.length);
      const role = req.headers['x-role'] || 'superadmin';
      const scope = orgScopeService.buildActorScope({ role, actorId: 'adm-1', username: 'admin' });
      try {
        await handleWorkforceRoute({
          method: req.method,
          subPath,
          query: parsed.searchParams,
          req,
          res,
          authContext: { actorType: 'admin', actor: { role, username: 'admin' }, scope }
        });
      } catch (err) {
        res.writeHead(err.statusCode || 500, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ success: false, error: err.message }));
      }
    });

    await new Promise((resolve) => server.listen(0, resolve));
    const port = server.address().port;

    try {
      const okRes = await fetch(`http://127.0.0.1:${port}/api/v1/workforce/staff/${storedStaff.id}/kyc/upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-role': 'superadmin' },
        body: JSON.stringify({
          docType: 'aadhaarFront',
          docNumber: '799084323700',
          file: { name: 'aadhaar.png', type: 'image/png', dataUrl: VALID_PNG_DATA_URI }
        })
      });
      assert.strictEqual(okRes.status, 201);
      const okJson = await okRes.json();
      assert.strictEqual(okJson.success, true);
      assert.strictEqual(okJson.data.docType, 'aadhaarFront');
      assert.strictEqual(okJson.data.kycSummary.aadharMasked, 'XXXXXXXX3700');
      assert.strictEqual(okJson.data.kycSummary.kycFiles.aadhaarFront.uploaded, true);
      assert.strictEqual(okJson.data.kycSummary.kycFiles.aadhaarFront.publicId, undefined, 'Must never expose publicId');

      const badRes = await fetch(`http://127.0.0.1:${port}/api/v1/workforce/staff/${storedStaff.id}/kyc/upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-role': 'superadmin' },
        body: JSON.stringify({
          docType: 'aadhaarFront',
          file: { name: 'bad.html', type: 'text/html', dataUrl: 'data:text/html;base64,PGh0bWw+' }
        })
      });
      assert.strictEqual(badRes.status, 400);

      const deniedRes = await fetch(`http://127.0.0.1:${port}/api/v1/workforce/staff/${storedStaff.id}/kyc/upload`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-role': 'supervisor' },
        body: JSON.stringify({
          docType: 'aadhaarFront',
          file: { name: 'aadhaar.png', type: 'image/png', dataUrl: VALID_PNG_DATA_URI }
        })
      });
      assert.strictEqual(deniedRes.status, 403);
      console.log('  PASS: 3. Private KYC file upload endpoint validates magic bytes, enforces RBAC, and masks response');
    } finally {
      server.close();
      delete process.env.CLOUDINARY_CLOUD_NAME;
      delete process.env.CLOUDINARY_API_KEY;
      delete process.env.CLOUDINARY_API_SECRET;
      require('../db').withTransaction = origWithTx;
      repos.staff.findById = origFindById;
      repos.staff.updateStaff = origUpdateStaff;
      repos.auditLogs.logChange = origLogChange;
      cloudinary.uploader.upload = origUpload;
    }
  }

  console.log('\nALL STAFF ACTIVATION & KYC UPLOAD TESTS PASSED!\n');
}

run().catch((err) => {
  console.error('TEST FAILED:', err);
  process.exit(1);
});

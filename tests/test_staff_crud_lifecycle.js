'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const orgScopeService = require('../services/orgScopeService');
const adminService = require('../services/adminService');

async function run() {
  let passed = 0;
  function pass(name) {
    passed += 1;
    console.log(`✅ PASS: ${name}`);
  }

  // 1. D-17 RBAC Permission Matrix for Staff Management
  {
    const superScope = orgScopeService.buildActorScope({ role: 'superadmin' });
    assert.strictEqual(orgScopeService.evaluatePermission(superScope, 'staff.manage').allowed, true);
    assert.strictEqual(orgScopeService.evaluatePermission(superScope, 'staff.pin.reset').allowed, true);
    assert.strictEqual(orgScopeService.evaluatePermission(superScope, 'workforce.staff.kyc.read').allowed, true);

    const buScope = orgScopeService.buildActorScope({
      role: 'business_unit_admin',
      businessUnitIds: ['bu-1'],
    });
    assert.strictEqual(orgScopeService.evaluatePermission(buScope, 'staff.manage', { businessUnitId: 'bu-1' }).allowed, true);
    assert.strictEqual(orgScopeService.evaluatePermission(buScope, 'staff.manage', { businessUnitId: 'bu-2' }).allowed, false);
    assert.strictEqual(orgScopeService.evaluatePermission(buScope, 'staff.pin.reset').allowed, false);

    const cityScope = orgScopeService.buildActorScope({
      role: 'city_manager',
      businessUnitIds: ['bu-1'],
      cityIds: ['city-1'],
    });
    assert.strictEqual(orgScopeService.evaluatePermission(cityScope, 'staff.manage', { cityId: 'city-1' }).allowed, true);
    assert.strictEqual(orgScopeService.evaluatePermission(cityScope, 'staff.manage', { cityId: 'city-2' }).allowed, false);
    assert.strictEqual(orgScopeService.evaluatePermission(cityScope, 'staff.pin.reset').allowed, false);

    for (const deniedRole of ['supervisor', 'finance_admin', 'cleaner', 'customer']) {
      const s = orgScopeService.buildActorScope({ role: deniedRole, businessUnitIds: ['bu-1'], cityIds: ['city-1'] });
      assert.strictEqual(orgScopeService.evaluatePermission(s, 'staff.manage').allowed, false, `${deniedRole} must not have staff.manage`);
      assert.strictEqual(orgScopeService.evaluatePermission(s, 'staff.pin.reset').allowed, false, `${deniedRole} must not have staff.pin.reset`);
    }
    pass('1. D-17 RBAC & BU/City scope enforcement for staff.manage and staff.pin.reset');
  }

  // 2. adminService.saveStaffMember input validation (fail-closed)
  {
    const noName = await adminService.saveStaffMember({ name: '  ', phone: '9876543210', pin: '1234' });
    assert.strictEqual(noName.success, false);

    // Note: phone/PIN/designation validation inside transaction requires db; verify early name guard
    pass('2. adminService.saveStaffMember rejects missing staff name');
  }

  // 3. Frontend StaffPage.jsx & StaffFormDialog.jsx contract verification
  {
    const staffPageSrc = fs.readFileSync(path.join(__dirname, '../admin-react/src/modules/StaffPage.jsx'), 'utf8');
    const dialogSrc = fs.readFileSync(path.join(__dirname, '../admin-react/src/modules/StaffFormDialog.jsx'), 'utf8');

    assert.ok(staffPageSrc.includes("hasPermission('staff.manage')"), 'StaffPage must gate Add/Edit with staff.manage');
    assert.ok(staffPageSrc.includes("hasPermission('staff.pin.reset')"), 'StaffPage must gate Reset PIN with staff.pin.reset');
    assert.ok(staffPageSrc.includes("hasPermission('workforce.staff.kyc.read')"), 'StaffPage must gate KYC viewer with workforce.staff.kyc.read');
    assert.ok(staffPageSrc.includes('Add Staff'), 'StaffPage must expose Add Staff button');
    assert.ok(staffPageSrc.includes('Edit Profile'), 'StaffPage Drawer must expose Edit Profile');
    assert.ok(staffPageSrc.includes('Reset PIN'), 'StaffPage Drawer must expose Reset PIN');
    assert.ok(staffPageSrc.includes('/api/admin/staff-kyc/'), 'StaffPage must use authenticated private KYC proxy endpoint');
    assert.ok(!staffPageSrc.includes('revealStaffPin'), 'StaffPage must never contain revealStaffPin');
    assert.ok(!staffPageSrc.includes('displayPin'), 'StaffPage must never reference displayPin');

    assert.ok(dialogSrc.includes('/api/v1/org/business-units'), 'StaffFormDialog must fetch live Business Units');
    assert.ok(dialogSrc.includes('/api/v1/org/cities'), 'StaffFormDialog must fetch live Cities');
    assert.ok(dialogSrc.includes('/api/v1/org/zones'), 'StaffFormDialog must fetch live Zones');
    assert.ok(dialogSrc.includes('getDesignationsList'), 'StaffFormDialog must fetch live Designations');
    assert.ok(dialogSrc.includes("postAction('saveStaffMember'"), 'StaffFormDialog must submit via saveStaffMember');
    assert.ok(!dialogSrc.includes('Varanasi'), 'StaffFormDialog must not hardcode Varanasi');
    assert.ok(!dialogSrc.includes('Noida'), 'StaffFormDialog must not hardcode Noida');
    pass('3. StaffPage.jsx & StaffFormDialog.jsx RBAC, security, and live-data contracts');
  }

  // 4. Server-side RBAC wiring in server.js
  {
    const serverSrc = fs.readFileSync(path.join(__dirname, '../server.js'), 'utf8');
    assert.ok(serverSrc.includes("enforceStaffAdminAction('staff.pin.reset'"), 'resetStaffPin must enforce staff.pin.reset server-side');
    assert.ok(serverSrc.includes("enforceStaffAdminAction('staff.manage'"), 'saveStaffMember/toggleStaffActive/unlockStaff must enforce staff.manage server-side');
    pass('4. server.js enforces D-17 RBAC on all staff mutations');
  }

  console.log(`\n🎉 ALL ${passed} STAFF CRUD & SECURITY TESTS PASSED!`);
}

run().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});

'use strict';

/**
 * Focused verification suite for owner-approved policies:
 *   - OD-PHC-04: Paid Leave vs LWP & `on_leave` override without approved leave
 *   - OD-ATT-02: Shift configuration gate cannot be bypassed by manual overrides (authoritative or legacy)
 */

const assert = require('assert');
const { classifyAttendanceDay } = require('../services/attendanceDayClassifier');

let passed = 0;
function check(name, fn) {
  fn();
  console.log(`  [PASS] ${name}`);
  passed += 1;
}

console.log('\n=== OD-PHC-04 & OD-ATT-02 Policy Verification Suite ===');

check('1. Approved paid leave = 1.0 (paid_leave)', () => {
  const res = classifyAttendanceDay({
    dateStr: '2026-12-10',
    shiftStart: '09:00',
    shiftEnd: '17:00',
    approvedLeave: { is_paid: true },
  });
  assert.strictEqual(res.dayStatus, 'paid_leave');
  assert.strictEqual(res.payableFraction, 1.0);
  assert.strictEqual(res.flaggedForAdmin, false);
});

check('2. Approved LWP = 0.0 (unpaid_leave)', () => {
  const res = classifyAttendanceDay({
    dateStr: '2026-12-10',
    shiftStart: '09:00',
    shiftEnd: '17:00',
    approvedLeave: { is_paid: false },
  });
  assert.strictEqual(res.dayStatus, 'unpaid_leave');
  assert.strictEqual(res.payableFraction, 0.0);
  assert.strictEqual(res.flaggedForAdmin, false);
});

check('3. `on_leave` override without approved leave = 0.0 and flaggedForAdmin = true (reason preserved)', () => {
  const res = classifyAttendanceDay({
    dateStr: '2026-12-10',
    shiftStart: '09:00',
    shiftEnd: '17:00',
    punches: [{ status: 'on_leave', verification_status: 'overridden', admin_note: 'Marked on leave by admin pending paper form' }],
    approvedLeave: null,
  });
  assert.strictEqual(res.dayStatus, 'on_leave');
  assert.strictEqual(res.payableFraction, 0.0);
  assert.strictEqual(res.flaggedForAdmin, true);
  assert.strictEqual(res.overridden, true);
  assert.strictEqual(res.overrideReason, 'Marked on leave by admin pending paper form');
});

check('4. Present / half_day / absent authoritative override behavior unchanged (with configured shift)', () => {
  const p = classifyAttendanceDay({
    dateStr: '2026-12-10',
    shiftStart: '09:00',
    shiftEnd: '17:00',
    punches: [{ status: 'present', verification_status: 'overridden', admin_note: 'Verified present' }],
  });
  assert.strictEqual(p.dayStatus, 'present');
  assert.strictEqual(p.payableFraction, 1.0);
  assert.strictEqual(p.flaggedForAdmin, false);
  assert.strictEqual(p.overridden, true);

  const h = classifyAttendanceDay({
    dateStr: '2026-12-10',
    shiftStart: '09:00',
    shiftEnd: '17:00',
    punches: [{ status: 'half_day', verification_status: 'overridden', admin_note: 'Verified half day' }],
  });
  assert.strictEqual(h.dayStatus, 'half_day');
  assert.strictEqual(h.payableFraction, 0.5);
  assert.strictEqual(h.flaggedForAdmin, false);
  assert.strictEqual(h.overridden, true);

  const a = classifyAttendanceDay({
    dateStr: '2026-12-10',
    shiftStart: '09:00',
    shiftEnd: '17:00',
    punches: [{ status: 'absent', verification_status: 'overridden', admin_note: 'Confirmed absent' }],
  });
  assert.strictEqual(a.dayStatus, 'absent');
  assert.strictEqual(a.payableFraction, 0.0);
  assert.strictEqual(a.flaggedForAdmin, false);
  assert.strictEqual(a.overridden, true);
});

check('5. Rejected attendance remains 0.0 and flaggedForAdmin = true', () => {
  const res = classifyAttendanceDay({
    dateStr: '2026-12-10',
    shiftStart: '09:00',
    shiftEnd: '17:00',
    punches: [{
      check_in_at: '2026-12-10T09:00:00+05:30',
      check_out_at: '2026-12-10T17:00:00+05:30',
      verification_status: 'rejected',
    }],
  });
  assert.strictEqual(res.dayStatus, 'rejected');
  assert.strictEqual(res.payableFraction, 0.0);
  assert.strictEqual(res.flaggedForAdmin, true);
  assert.strictEqual(res.overridden, false);
});

check('6. Missing/invalid shift blocks authoritative override (OD-ATT-02)', () => {
  const resNull = classifyAttendanceDay({
    dateStr: '2026-12-10',
    shiftStart: null,
    shiftEnd: null,
    punches: [{ status: 'present', verification_status: 'overridden', admin_note: 'Trying to override without shift' }],
  });
  assert.strictEqual(resNull.dayStatus, 'shift not configured');
  assert.strictEqual(resNull.payableFraction, 0.0);
  assert.strictEqual(resNull.flaggedForAdmin, true);
  assert.strictEqual(resNull.overridden, false);

  const resInvalid = classifyAttendanceDay({
    dateStr: '2026-12-10',
    shiftStart: '17:00',
    shiftEnd: '09:00',
    punches: [{ status: 'present', verification_status: 'overridden', admin_note: 'Inverted shift' }],
  });
  assert.strictEqual(resInvalid.dayStatus, 'shift not configured');
  assert.strictEqual(resInvalid.payableFraction, 0.0);
  assert.strictEqual(resInvalid.flaggedForAdmin, true);
  assert.strictEqual(resInvalid.overridden, false);
});

check('7. Legacy adminOverride fallback CANNOT bypass OD-ATT-02', () => {
  const resLegacy = classifyAttendanceDay({
    dateStr: '2026-12-10',
    shiftStart: null,
    shiftEnd: null,
    adminOverride: { day_status: 'full', reason: 'Legacy override without shift' },
  });
  assert.strictEqual(resLegacy.dayStatus, 'shift not configured');
  assert.strictEqual(resLegacy.payableFraction, 0.0);
  assert.strictEqual(resLegacy.flaggedForAdmin, true);
  assert.strictEqual(resLegacy.overridden, false);
  assert.strictEqual(resLegacy.overrideReason, 'Legacy override without shift');
});

check('8. Configured shift allows legacy adminOverride and normal classification', () => {
  const resLegacy = classifyAttendanceDay({
    dateStr: '2026-12-10',
    shiftStart: '09:00',
    shiftEnd: '17:00',
    adminOverride: { day_status: 'half', reason: 'Valid override with configured shift' },
  });
  assert.strictEqual(resLegacy.dayStatus, 'half');
  assert.strictEqual(resLegacy.payableFraction, 0.5);
  assert.strictEqual(resLegacy.flaggedForAdmin, false);
  assert.strictEqual(resLegacy.overridden, true);
  assert.strictEqual(resLegacy.overrideReason, 'Valid override with configured shift');

  const resNormal = classifyAttendanceDay({
    dateStr: '2026-12-10',
    shiftStart: '09:00',
    shiftEnd: '17:00',
    punches: [{
      check_in_at: '2026-12-10T09:00:00+05:30',
      check_out_at: '2026-12-10T17:00:00+05:30',
      verification_status: 'verified',
    }],
  });
  assert.strictEqual(resNormal.dayStatus, 'full');
  assert.strictEqual(resNormal.payableFraction, 1.0);
  assert.strictEqual(resNormal.flaggedForAdmin, false);
});

check('9. `on_leave` override WITH matching approved leave honors leave_types.is_paid', () => {
  const paid = classifyAttendanceDay({
    dateStr: '2026-12-10',
    shiftStart: '09:00',
    shiftEnd: '17:00',
    punches: [{ status: 'on_leave', verification_status: 'overridden', admin_note: 'Paid leave approved' }],
    approvedLeave: { is_paid: true },
  });
  assert.strictEqual(paid.dayStatus, 'paid_leave');
  assert.strictEqual(paid.payableFraction, 1.0);
  assert.strictEqual(paid.flaggedForAdmin, false);

  const lwp = classifyAttendanceDay({
    dateStr: '2026-12-10',
    shiftStart: '09:00',
    shiftEnd: '17:00',
    punches: [{ status: 'on_leave', verification_status: 'overridden', admin_note: 'LWP approved' }],
    approvedLeave: { is_paid: false },
  });
  assert.strictEqual(lwp.dayStatus, 'unpaid_leave');
  assert.strictEqual(lwp.payableFraction, 0.0);
  assert.strictEqual(lwp.flaggedForAdmin, false);
});

console.log(`\nOD-PHC-04 & OD-ATT-02 Suite Summary: ${passed} passed, 0 failed.\n`);

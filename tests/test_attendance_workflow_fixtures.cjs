'use strict';
const assert = require('node:assert/strict');
const { classifyAttendanceDay } = require('../services/attendanceDayClassifier');
const base = { dateStr: '2026-12-26', shiftStart: '09:00', shiftEnd: '17:00' };
const verified = { check_in_at: '09:00', check_out_at: '13:00', verification_status: 'verified' };
const pending = { check_in_at: '13:00', check_out_at: '17:00', verification_status: 'pending' };
const mixed = classifyAttendanceDay({ ...base, punches: [verified, pending] });
assert.equal(mixed.dayStatus, 'unverified');
assert.equal(mixed.flaggedForAdmin, true);
assert.equal(classifyAttendanceDay({ ...base, punches: [pending] }).dayStatus, 'unverified');
assert.equal(classifyAttendanceDay({ ...base, punches: [verified, pending], policy: { requireVerifiedAttendance: false } }).dayStatus, 'full');
assert.equal(classifyAttendanceDay({ ...base, shiftStart: null, punches: [verified] }).dayStatus, 'shift not configured');
const night = classifyAttendanceDay({ dateStr: '2026-12-26', shiftStart: '22:00', shiftEnd: '06:00', isOvernight: true,
  punches: [{ check_in_at: '2026-12-26T22:00:00+05:30', check_out_at: '2026-12-27T06:00:00+05:30', verification_status: 'verified' }] });
assert.equal(night.dayStatus, 'full');
assert.equal(night.workedMinutes, 480);
console.log('Attendance workflow fixtures passed');

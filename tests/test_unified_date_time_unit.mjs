import assert from 'node:assert/strict';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const adminDtUrl = pathToFileURL(path.resolve('admin-react/src/lib/dateTime.js')).href;
const staffDtUrl = pathToFileURL(path.resolve('staff-react/src/lib/dateTime.js')).href;

const dt = await import(adminDtUrl);
const staffDt = await import(staffDtUrl);

let passed = 0;
function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`✅ PASS: ${name}`);
  } catch (err) {
    console.error(`❌ FAIL: ${name}`);
    console.error(err);
    process.exitCode = 1;
  }
}

console.log('===============================================================');
console.log('🚀 RUNNING UNIFIED DATE & TIME UNIT TEST SUITE');
console.log('===============================================================');

test('1. Date-only calendar keys never shift across timezones', () => {
  assert.equal(dt.formatIstDateKey('2026-12-19'), '2026-12-19');
  assert.equal(dt.extractIstDate('2026-12-19'), '2026-12-19');
  assert.equal(dt.formatIstDateDisplay('2026-12-19'), '19/12/2026 · Saturday');
  assert.equal(dt.formatIstDateDisplay('2026-12-19', { compact: true }), '19 Dec 2026');
});

test('2. ISO UTC timestamps convert accurately to IST across midnight boundary', () => {
  // 18:30:00 UTC === 00:00:00 AM IST next day
  assert.equal(dt.formatIstDateKey('2026-12-19T18:30:00.000Z'), '2026-12-20');
  assert.equal(dt.formatIstDateDisplay('2026-12-19T18:30:00.000Z'), '20/12/2026 · Sunday');
  assert.equal(dt.formatIstTime('2026-12-19T18:30:00.000Z'), '12:00:00 AM');
  assert.equal(
    dt.formatIstDateTime('2026-12-19T18:30:00.000Z'),
    '20/12/2026 · Sunday · 12:00:00 AM'
  );
  // 18:29:59 UTC === 11:59:59 PM IST same day
  assert.equal(dt.formatIstDateKey('2026-12-19T18:29:59.000Z'), '2026-12-19');
  assert.equal(dt.formatIstTime('2026-12-19T18:29:59.000Z'), '11:59:59 PM');
});

test('3. ISO timestamps with explicit offsets format in IST', () => {
  // 2026-12-19T00:15:00-05:00 = 05:15:00 UTC = 10:45:00 AM IST same day
  assert.equal(
    dt.formatIstDateTime('2026-12-19T00:15:00-05:00'),
    '19/12/2026 · Saturday · 10:45:00 AM'
  );
  // 2026-12-19T23:45:10+05:30 = 11:45:10 PM IST
  assert.equal(dt.formatIstTime('2026-12-19T23:45:10+05:30'), '11:45:10 PM');
  assert.equal(dt.formatIstDateTimeCompact('2026-12-19T23:45:10+05:30'), '19 Dec · 11:45 PM');
});

test('4. Month, year, and leap year boundaries in shiftIstDate', () => {
  assert.equal(dt.shiftIstDate('2026-12-31', 1), '2027-01-01');
  assert.equal(dt.shiftIstDate('2026-01-01', -1), '2025-12-31');
  assert.equal(dt.shiftIstDate('2024-02-28', 1), '2024-02-29');
  assert.equal(dt.shiftIstDate('2024-02-29', 1), '2024-03-01');
  assert.equal(dt.shiftIstDate('2025-02-28', 1), '2025-03-01');
});

test('5. Invalid and empty values handled safely without Invalid Date', () => {
  for (const bad of [null, undefined, '', '   ', 'not-a-date', '2026-13-01', '2026-02-30', '2025-02-29', NaN]) {
    assert.equal(dt.isValidDateValue(bad), false);
    assert.equal(dt.formatIstDateKey(bad), '');
    assert.equal(dt.formatIstDateDisplay(bad), '—');
    assert.equal(dt.formatIstTime(bad), '—');
    assert.equal(dt.formatIstDateTime(bad), '—');
    assert.equal(dt.formatIstDateTimeCompact(bad), '—');
  }
  assert.equal(dt.isValidDateValue('2024-02-29'), true);
  assert.equal(dt.isValidDateValue('2026-12-19T08:30:00Z'), true);
});

test('6. Time-only 24h/12h validation and AM/PM + seconds formatting', () => {
  assert.equal(dt.isValidTimeValue('00:05'), true);
  assert.equal(dt.isValidTimeValue('23:59:59'), true);
  assert.equal(dt.isValidTimeValue('24:00'), false);
  assert.equal(dt.isValidTimeValue('12:60'), false);

  assert.equal(dt.formatIstTime('00:05'), '12:05:00 AM');
  assert.equal(dt.formatIstTime('12:05'), '12:05:00 PM');
  assert.equal(dt.formatIstTime('13:45:30'), '01:45:30 PM');
  assert.equal(dt.formatIstTime('13:45:30', { includeSeconds: false }), '01:45 PM');
  assert.equal(dt.formatIstTime('13:45:30', { compact: true }), '01:45 PM');
  assert.equal(dt.formatIstTime('08:30:00', { showTz: true }), '08:30:00 AM IST');
});

test('7. Relative dates retain actual formatted date when paired', () => {
  assert.equal(dt.formatRelativeIstDate('2026-12-19', '2026-12-19'), 'Today');
  assert.equal(dt.formatRelativeIstDate('2026-12-18', '2026-12-19'), 'Yesterday');
  assert.equal(dt.formatRelativeIstDate('2026-12-20', '2026-12-19'), 'Tomorrow');
  assert.equal(dt.formatRelativeIstDate('2026-12-25', '2026-12-19'), '25/12/2026 · Friday');
  assert.equal(
    dt.formatIstDateWithRelative('2026-12-19', '2026-12-19'),
    'Today · 19/12/2026 · Saturday'
  );
});

test('8. IST datetime round-trip (istDateTimeLocalToIso <-> isoToIstDateTimeParts)', () => {
  const iso = dt.istDateTimeLocalToIso('2026-12-19', '00:15');
  // 2026-12-19 00:15 IST === 2026-12-18T18:45:00.000Z
  assert.equal(iso, '2026-12-18T18:45:00.000Z');
  const parts = dt.isoToIstDateTimeParts(iso);
  assert.deepEqual(parts, { date: '2026-12-19', time: '00:15' });
});

test('9. Calendar grid generation returns 42 deterministic cells', () => {
  const grid = dt.getMonthCalendarDays(2026, 12);
  assert.equal(grid.length, 42);
  const dec19 = grid.find((c) => c.ymd === '2026-12-19');
  assert.ok(dec19);
  assert.equal(dec19.inMonth, true);
  assert.equal(dec19.weekdayIndex, 6); // Saturday
});

test('10. Staff PWA dateTime module re-exports identical functions', () => {
  assert.equal(staffDt.formatIstDateDisplay('2026-12-19'), dt.formatIstDateDisplay('2026-12-19'));
  assert.equal(staffDt.formatIstTime('2026-12-19T18:30:00.000Z'), dt.formatIstTime('2026-12-19T18:30:00.000Z'));
  assert.equal(staffDt.formatIstDateTime('2026-12-19T18:30:00.000Z'), dt.formatIstDateTime('2026-12-19T18:30:00.000Z'));
});

console.log(`\n🎉 UNIFIED DATE & TIME UNIT TEST SUMMARY: ${passed} passed`);

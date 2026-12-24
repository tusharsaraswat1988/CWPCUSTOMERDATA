/**
 * Shared staff active/capability predicates for Admin Portal selectors.
 * Note: GET /api/v1/workforce/staff returns `status` and `employment_status`
 * without `is_active`, so we treat staff as active unless explicitly inactive.
 */

export function isStaffActive(staff) {
  if (!staff) return false;
  const statusStr = String(staff.status || staff.employment_status || '').trim().toLowerCase();
  if (
    staff.is_active === false
    || staff.active === false
    || staff.isActive === false
    || staff.active === 'No'
    || statusStr === 'inactive'
    || statusStr === 'terminated'
    || statusStr === 'exited'
  ) {
    return false;
  }
  return true;
}

export function staffMatchesCategory(staff, category) {
  if (!isStaffActive(staff)) return false;
  const cat = String(category || '').toLowerCase();
  if (cat === 'dcc') return staff.can_dcc !== false && Boolean(staff.can_dcc ?? true);
  if (cat === 'car_wash') return Boolean(staff.can_car_wash ?? staff.can_wash ?? false);
  if (cat === 'solar') return Boolean(staff.can_solar ?? false);
  if (cat === 'detailing') return Boolean(staff.can_detailing ?? false);
  return true;
}

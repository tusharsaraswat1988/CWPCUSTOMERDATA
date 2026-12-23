/**
 * Repository for table: staff (BRD v1.0)
 * Manages Staff Master & 4 Boolean Capabilities:
 * can_dcc, can_car_wash, can_solar, can_detailing
 */

'use strict';

const db = require('../index');

const CAPABILITY_COLUMN_MAP = {
  dcc: 'can_dcc',
  daily_car_cleaning: 'can_dcc',
  car_wash: 'can_car_wash',
  car_washing: 'can_car_wash',
  solar: 'can_solar',
  solar_cleaning: 'can_solar',
  detailing: 'can_detailing',
  interior_detailing: 'can_detailing',
  exterior_detailing: 'can_detailing'
};

function normalizeStaffRow(row) {
  if (!row) return null;
  let docs = row.documents || {};
  if (typeof docs === 'string') {
    try { docs = JSON.parse(docs); } catch (_) { docs = {}; }
  }
  return {
    ...row,
    documents: docs,
    is_active: String(row.status || '').trim().toLowerCase() === 'active' && row.is_active !== false,
    salary: row.salary_amount !== undefined ? row.salary_amount : null,
    date_of_joining: row.joining_date || null,
    designation_id: row.designation_id ? String(row.designation_id).trim().toLowerCase() : 'cleaner',
    reports_to_id: row.reports_to_id || null,
    team_name: row.team_name || null,
    business_unit_id: row.business_unit_id || null,
    city_id: row.city_id || null,
    zone_id: row.zone_id || null,
    employment_type: row.employment_type || 'full_time',
    employment_status: row.employment_status || (row.status === 'Active' ? 'active' : 'inactive'),
    emergency_contact_name: row.emergency_contact_name || null,
    emergency_contact_phone: row.emergency_contact_phone || null,
    emergency_contact_relation: row.emergency_contact_relation || null,
    shift_start_time: row.shift_start_time ? String(row.shift_start_time).slice(0, 5) : null,
    shift_end_time: row.shift_end_time ? String(row.shift_end_time).slice(0, 5) : null,
    capabilities: {
      dcc: Boolean(row.can_dcc),
      car_wash: Boolean(row.can_car_wash),
      solar: Boolean(row.can_solar),
      detailing: Boolean(row.can_detailing)
    }
  };
}

function normalizeStatus(status, isActive) {
  if (status !== undefined && status !== null) {
    const s = String(status).trim().toLowerCase();
    if (s === 'inactive' || s === 'false') return 'Inactive';
    return 'Active';
  }
  if (isActive !== undefined && isActive !== null) {
    return Boolean(isActive) ? 'Active' : 'Inactive';
  }
  return 'Active';
}

async function findAll({ includeInactive = true, capability = null, client = null } = {}) {
  const runner = client || db;
  const conditions = ['deleted_at IS NULL'];

  if (!includeInactive) {
    conditions.push("status = 'Active'");
  }

  if (capability) {
    const capCol = CAPABILITY_COLUMN_MAP[String(capability).trim().toLowerCase()];
    if (!capCol) {
      throw new Error(`Invalid staff capability filter '${capability}'.`);
    }
    conditions.push(`${capCol} = TRUE`);
  }

  const sql = `
    SELECT * FROM public.staff
    WHERE ${conditions.join(' AND ')}
    ORDER BY staff_code ASC
  `;
  const res = await runner.query(sql);
  return res.rows.map(normalizeStaffRow);
}

async function findById(id, client = null) {
  if (!id) return null;
  const target = String(id).trim();
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(target);
  if (!isUuid) {
    return findByStaffCode(target, client);
  }

  const runner = client || db;
  const res = await runner.query(
    'SELECT * FROM public.staff WHERE id = $1 AND deleted_at IS NULL LIMIT 1',
    [target]
  );
  return res.rows[0] ? normalizeStaffRow(res.rows[0]) : null;
}

async function findByStaffCode(staffCode, client = null) {
  if (!staffCode) return null;
  const target = String(staffCode).trim();
  const runner = client || db;
  const res = await runner.query(
    'SELECT * FROM public.staff WHERE UPPER(staff_code) = UPPER($1) AND deleted_at IS NULL LIMIT 1',
    [target]
  );
  if (res.rows[0]) return normalizeStaffRow(res.rows[0]);

  // If input matches UUID format, fall back to lookup by id
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(target);
  if (isUuid) {
    return findById(target, runner);
  }
  return null;
}

async function findByPhone(phone, client = null) {
  if (!phone) return null;
  const runner = client || db;
  const res = await runner.query(
    'SELECT * FROM public.staff WHERE phone = $1 AND deleted_at IS NULL LIMIT 1',
    [String(phone).trim()]
  );
  return res.rows[0] ? normalizeStaffRow(res.rows[0]) : null;
}

async function createStaff({
  staffCode,
  name,
  phone,
  canDcc = false,
  canCarWash = false,
  canSolar = false,
  canDetailing = false,
  can_dcc,
  can_car_wash,
  can_solar,
  can_detailing,
  status,
  isActive,
  photoUrl = null,
  weeklyOff = null,
  weekly_off = null,
  salaryAmount = null,
  salary = null,
  joiningDate = null,
  dateOfJoining = null,
  address = null,
  documents = {},
  designationId = 'cleaner',
  designation_id,
  reportsToId = null,
  reports_to_id,
  teamName = null,
  team_name,
  businessUnitId = null,
  business_unit_id,
  cityId = null,
  city_id,
  zoneId = null,
  zone_id,
  employmentType = 'full_time',
  employment_type,
  employmentStatus = null,
  employment_status,
  emergencyContactName = null,
  emergency_contact_name,
  emergencyContactPhone = null,
  emergency_contact_phone,
  emergencyContactRelation = null,
  emergency_contact_relation,
  shiftStartTime = null,
  shift_start_time,
  shiftEndTime = null,
  shift_end_time,
  aadharNumber = undefined,
  aadhar_number,
  panNumber = undefined,
  pan_number,
  drivingLicenseNumber = undefined,
  driving_license_number
}, client = null) {
  const runner = client || db;
  const code = String(staffCode || '').trim().toUpperCase();
  const stfName = String(name || '').trim();
  const stfPhone = String(phone || '').trim();
  if (!code || !stfName || !stfPhone) {
    throw new Error('staffCode, name, and phone are required.');
  }

  const effDcc = Boolean(can_dcc !== undefined ? can_dcc : canDcc);
  const effCarWash = Boolean(can_car_wash !== undefined ? can_car_wash : canCarWash);
  const effSolar = Boolean(can_solar !== undefined ? can_solar : canSolar);
  const effDetailing = Boolean(can_detailing !== undefined ? can_detailing : canDetailing);
  const effStatus = normalizeStatus(status, isActive);
  const effSalary = salaryAmount !== undefined && salaryAmount !== null && salaryAmount !== ''
    ? Number(salaryAmount)
    : (salary !== undefined && salary !== null && salary !== '' ? Number(salary) : null);
  const effJoining = joiningDate || dateOfJoining || null;
  const effWeeklyOff = weeklyOff !== undefined ? weeklyOff : weekly_off;
  const effDocs = (documents && typeof documents === 'object') ? documents : {};
  const effDesignationId = String((designation_id !== undefined ? designation_id : designationId) || 'cleaner').trim().toLowerCase() || 'cleaner';
  const effReportsToId = (reports_to_id !== undefined ? reports_to_id : reportsToId) || null;
  const rawTeam = team_name !== undefined ? team_name : teamName;
  const effTeamName = rawTeam ? String(rawTeam).trim() : null;
  const effBuId = (business_unit_id !== undefined ? business_unit_id : businessUnitId) || null;
  const effCityId = (city_id !== undefined ? city_id : cityId) || null;
  const effZoneId = (zone_id !== undefined ? zone_id : zoneId) || null;
  const effEmpType = String((employment_type !== undefined ? employment_type : employmentType) || 'full_time').trim().toLowerCase() || 'full_time';
  const rawEmpStatus = employment_status !== undefined ? employment_status : employmentStatus;
  const effEmpStatus = rawEmpStatus
    ? String(rawEmpStatus).trim().toLowerCase()
    : (effStatus === 'Active' ? 'active' : 'inactive');
  const rawEmgName = emergency_contact_name !== undefined ? emergency_contact_name : emergencyContactName;
  const effEmgName = rawEmgName ? String(rawEmgName).trim() : null;
  const rawEmgPhone = emergency_contact_phone !== undefined ? emergency_contact_phone : emergencyContactPhone;
  const effEmgPhone = rawEmgPhone ? String(rawEmgPhone).trim() : null;
  const rawEmgRel = emergency_contact_relation !== undefined ? emergency_contact_relation : emergencyContactRelation;
  const effEmgRel = rawEmgRel ? String(rawEmgRel).trim() : null;
  const rawShiftStart = shift_start_time !== undefined ? shift_start_time : shiftStartTime;
  const effShiftStart = rawShiftStart ? String(rawShiftStart).trim().slice(0, 5) : null;
  const rawShiftEnd = shift_end_time !== undefined ? shift_end_time : shiftEndTime;
  const effShiftEnd = rawShiftEnd ? String(rawShiftEnd).trim().slice(0, 5) : null;
  const rawAadhar = aadhar_number !== undefined ? aadhar_number : aadharNumber;
  const effAadhar = rawAadhar ? String(rawAadhar).trim() : null;
  const rawPan = pan_number !== undefined ? pan_number : panNumber;
  const effPan = rawPan ? String(rawPan).trim().toUpperCase() : null;
  const rawDl = driving_license_number !== undefined ? driving_license_number : drivingLicenseNumber;
  const effDl = rawDl ? String(rawDl).trim().toUpperCase() : null;

  const res = await runner.query(
    `INSERT INTO public.staff (
       staff_code, name, phone, can_dcc, can_car_wash, can_solar, can_detailing,
       status, is_active, photo_url, weekly_off, salary_amount, joining_date, address, documents,
       designation_id, reports_to_id, team_name,
       business_unit_id, city_id, zone_id, employment_type, employment_status,
       emergency_contact_name, emergency_contact_phone, emergency_contact_relation,
       shift_start_time, shift_end_time, aadhar_number, pan_number, driving_license_number
     ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27::time, $28::time, $29, $30, $31)
     RETURNING *`,
    [
      code,
      stfName,
      stfPhone,
      effDcc,
      effCarWash,
      effSolar,
      effDetailing,
      effStatus,
      effStatus === 'Active',
      photoUrl ? String(photoUrl).trim() : null,
      effWeeklyOff ? String(effWeeklyOff).trim() : null,
      effSalary,
      effJoining,
      address ? String(address).trim() : null,
      JSON.stringify(effDocs),
      effDesignationId,
      effReportsToId,
      effTeamName,
      effBuId,
      effCityId,
      effZoneId,
      effEmpType,
      effEmpStatus,
      effEmgName,
      effEmgPhone,
      effEmgRel,
      effShiftStart,
      effShiftEnd,
      effAadhar,
      effPan,
      effDl
    ]
  );
  return normalizeStaffRow(res.rows[0]);
}

async function updateStaff(id, updateData = {}, client = null) {
  if (!id) throw new Error('Staff ID is required.');
  const runner = client || db;
  const updates = [];
  const params = [id];

  const {
    name,
    phone,
    canDcc,
    canCarWash,
    canSolar,
    canDetailing,
    can_dcc,
    can_car_wash,
    can_solar,
    can_detailing,
    status,
    isActive,
    photoUrl,
    weeklyOff,
    weekly_off,
    salaryAmount,
    salary,
    joiningDate,
    dateOfJoining,
    date_of_joining,
    address,
    documents,
    designationId,
    designation_id,
    reportsToId,
    reports_to_id,
    teamName,
    team_name,
    businessUnitId,
    business_unit_id,
    cityId,
    city_id,
    zoneId,
    zone_id,
    shiftStartTime,
    shift_start_time,
    shiftEndTime,
    shift_end_time,
    employmentType,
    employment_type,
    employmentStatus,
    employment_status,
    emergencyContactName,
    emergency_contact_name,
    emergencyContactPhone,
    emergency_contact_phone,
    emergencyContactRelation,
    emergency_contact_relation,
    aadharNumber,
    aadhar_number,
    panNumber,
    pan_number,
    drivingLicenseNumber,
    driving_license_number
  } = updateData;

  if (name !== undefined) {
    params.push(String(name || '').trim());
    updates.push(`name = $${params.length}`);
  }
  if (phone !== undefined) {
    params.push(String(phone || '').trim());
    updates.push(`phone = $${params.length}`);
  }
  const effDcc = can_dcc !== undefined ? can_dcc : canDcc;
  if (effDcc !== undefined) {
    params.push(Boolean(effDcc));
    updates.push(`can_dcc = $${params.length}`);
  }
  const effCarWash = can_car_wash !== undefined ? can_car_wash : canCarWash;
  if (effCarWash !== undefined) {
    params.push(Boolean(effCarWash));
    updates.push(`can_car_wash = $${params.length}`);
  }
  const effSolar = can_solar !== undefined ? can_solar : canSolar;
  if (effSolar !== undefined) {
    params.push(Boolean(effSolar));
    updates.push(`can_solar = $${params.length}`);
  }
  const effDetailing = can_detailing !== undefined ? can_detailing : canDetailing;
  if (effDetailing !== undefined) {
    params.push(Boolean(effDetailing));
    updates.push(`can_detailing = $${params.length}`);
  }
  if (status !== undefined || isActive !== undefined) {
    const nextStatus = normalizeStatus(status, isActive);
    params.push(nextStatus);
    updates.push(`status = $${params.length}`);
    params.push(nextStatus === 'Active');
    updates.push(`is_active = $${params.length}`);
  }
  if (photoUrl !== undefined) {
    params.push(photoUrl ? String(photoUrl).trim() : null);
    updates.push(`photo_url = $${params.length}`);
  }
  const effWeeklyOff = weeklyOff !== undefined ? weeklyOff : weekly_off;
  if (effWeeklyOff !== undefined) {
    params.push(effWeeklyOff ? String(effWeeklyOff).trim() : null);
    updates.push(`weekly_off = $${params.length}`);
  }
  const effSalary = salaryAmount !== undefined ? salaryAmount : salary;
  if (effSalary !== undefined) {
    params.push(effSalary !== null && effSalary !== '' ? Number(effSalary) : null);
    updates.push(`salary_amount = $${params.length}`);
  }
  const effJoining = joiningDate !== undefined ? joiningDate : (dateOfJoining !== undefined ? dateOfJoining : date_of_joining);
  if (effJoining !== undefined) {
    params.push(effJoining || null);
    updates.push(`joining_date = $${params.length}`);
  }
  if (address !== undefined) {
    params.push(address ? String(address).trim() : null);
    updates.push(`address = $${params.length}`);
  }
  if (documents !== undefined) {
    const docsObj = typeof documents === 'string' ? JSON.parse(documents) : (documents || {});
    params.push(JSON.stringify(docsObj));
    updates.push(`documents = $${params.length}::jsonb`);
  }
  const effDesignationId = designation_id !== undefined ? designation_id : designationId;
  if (effDesignationId !== undefined) {
    params.push(String(effDesignationId || 'cleaner').trim().toLowerCase() || 'cleaner');
    updates.push(`designation_id = $${params.length}`);
  }
  const effReportsToId = reports_to_id !== undefined ? reports_to_id : reportsToId;
  if (effReportsToId !== undefined) {
    params.push(effReportsToId || null);
    updates.push(`reports_to_id = $${params.length}`);
  }
  const effTeamName = team_name !== undefined ? team_name : teamName;
  if (effTeamName !== undefined) {
    params.push(effTeamName ? String(effTeamName).trim() : null);
    updates.push(`team_name = $${params.length}`);
  }
  const effBuId = business_unit_id !== undefined ? business_unit_id : businessUnitId;
  if (effBuId !== undefined) {
    params.push(effBuId || null);
    updates.push(`business_unit_id = $${params.length}`);
  }
  const effCityId = city_id !== undefined ? city_id : cityId;
  if (effCityId !== undefined) {
    params.push(effCityId || null);
    updates.push(`city_id = $${params.length}`);
  }
  const effZoneId = zone_id !== undefined ? zone_id : zoneId;
  if (effZoneId !== undefined) {
    params.push(effZoneId || null);
    updates.push(`zone_id = $${params.length}`);
  }
  const effEmpType = employment_type !== undefined ? employment_type : employmentType;
  if (effEmpType !== undefined) {
    params.push(String(effEmpType || 'full_time').trim().toLowerCase() || 'full_time');
    updates.push(`employment_type = $${params.length}`);
  }
  const effEmpStatus = employment_status !== undefined ? employment_status : employmentStatus;
  if (effEmpStatus !== undefined) {
    params.push(String(effEmpStatus || 'active').trim().toLowerCase() || 'active');
    updates.push(`employment_status = $${params.length}`);
  }
  const effEmgName = emergency_contact_name !== undefined ? emergency_contact_name : emergencyContactName;
  if (effEmgName !== undefined) {
    params.push(effEmgName ? String(effEmgName).trim() : null);
    updates.push(`emergency_contact_name = $${params.length}`);
  }
  const effEmgPhone = emergency_contact_phone !== undefined ? emergency_contact_phone : emergencyContactPhone;
  if (effEmgPhone !== undefined) {
    params.push(effEmgPhone ? String(effEmgPhone).trim() : null);
    updates.push(`emergency_contact_phone = $${params.length}`);
  }
  const effEmgRel = emergency_contact_relation !== undefined ? emergency_contact_relation : emergencyContactRelation;
  if (effEmgRel !== undefined) {
    params.push(effEmgRel ? String(effEmgRel).trim() : null);
    updates.push(`emergency_contact_relation = $${params.length}`);
  }
  const effShiftStart = shift_start_time !== undefined ? shift_start_time : shiftStartTime;
  if (effShiftStart !== undefined) {
    params.push(effShiftStart ? String(effShiftStart).trim().slice(0, 5) : null);
    updates.push(`shift_start_time = $${params.length}::time`);
  }
  const effShiftEnd = shift_end_time !== undefined ? shift_end_time : shiftEndTime;
  if (effShiftEnd !== undefined) {
    params.push(effShiftEnd ? String(effShiftEnd).trim().slice(0, 5) : null);
    updates.push(`shift_end_time = $${params.length}::time`);
  }
  const effAadhar = aadhar_number !== undefined ? aadhar_number : aadharNumber;
  if (effAadhar !== undefined) {
    params.push(effAadhar ? String(effAadhar).trim() : null);
    updates.push(`aadhar_number = $${params.length}`);
  }
  const effPan = pan_number !== undefined ? pan_number : panNumber;
  if (effPan !== undefined) {
    params.push(effPan ? String(effPan).trim().toUpperCase() : null);
    updates.push(`pan_number = $${params.length}`);
  }
  const effDl = driving_license_number !== undefined ? driving_license_number : drivingLicenseNumber;
  if (effDl !== undefined) {
    params.push(effDl ? String(effDl).trim().toUpperCase() : null);
    updates.push(`driving_license_number = $${params.length}`);
  }

  updates.push('updated_at = CURRENT_TIMESTAMP');

  const res = await runner.query(
    `UPDATE public.staff
     SET ${updates.join(', ')}
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING *`,
    params
  );
  return res.rows[0] ? normalizeStaffRow(res.rows[0]) : null;
}

async function toggleActive(id, isActive, client = null) {
  const runner = client || db;
  const nextActive = Boolean(isActive);
  const nextStatus = nextActive ? 'Active' : 'Inactive';
  const res = await runner.query(
    `UPDATE public.staff
     SET status = $2, is_active = $3, updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING *`,
    [id, nextStatus, nextActive]
  );
  return res.rows[0] ? normalizeStaffRow(res.rows[0]) : null;
}

async function softDelete(id, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.staff
     SET deleted_at = CURRENT_TIMESTAMP, status = 'Inactive', is_active = FALSE, updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND deleted_at IS NULL
     RETURNING *`,
    [id]
  );
  return res.rows[0] ? normalizeStaffRow(res.rows[0]) : null;
}

async function countStaff({ activeOnly = false, client = null } = {}) {
  const runner = client || db;
  const activeFilter = activeOnly ? "AND status = 'Active'" : '';
  const res = await runner.query(
    `SELECT count(*)::int AS count FROM public.staff WHERE deleted_at IS NULL ${activeFilter}`
  );
  return res.rows[0].count;
}

module.exports = {
  CAPABILITY_COLUMN_MAP,
  normalizeStaffRow,
  findAll,
  findById,
  findByStaffCode,
  findByPhone,
  createStaff,
  updateStaff,
  toggleActive,
  softDelete,
  countStaff
};

/**
 * WS-2A: Workforce, Attendance, Shifts, Leave, Training & Operations PostgreSQL Repository
 * Target Migrations:
 *   - 045_staff_attendance_and_locations.sql
 *   - 056_phase7_workforce_attendance_payroll.sql
 *
 * Enforces:
 *   - Parameterized SQL only ($1, $2, ...)
 *   - Explicit transaction boundaries (BEGIN / COMMIT / ROLLBACK)
 *   - Zero silent fallback to in-memory stores (503 PERSISTENCE_UNAVAILABLE if tables missing)
 *   - D-17 RBAC & BU/City/Zone scope containment
 *   - D-18 zero-salary exposure on all /me/* queries
 *   - Private KYC storage keys only (never public URLs)
 */
'use strict';

const defaultDb = require('../index');
const orgScopeService = require('../../services/orgScopeService');
const operationalCalendarService = require('../../services/operationalCalendarService');
const workforceScheduleResolver = require('../../services/workforceScheduleResolver');
const mediaSecurityService = require('../../services/mediaSecurityService');
const staffAttendanceRepo = require('./staffAttendanceRepo');
const { createGeofencePgRepo } = require('./geofencePgRepo');
const { withTransaction, createPersistenceUnavailableError } = require('./catalogueEntitlementsPgRepo');

const EMPLOYMENT_TYPES = Object.freeze(['full_time', 'part_time', 'contract', 'trainee', 'daily_wage']);
const EMPLOYMENT_STATUSES = Object.freeze(['active', 'inactive', 'suspended', 'terminated', 'training']);
const KYC_DOC_TYPES = Object.freeze(['aadhaar', 'pan', 'driving_license', 'police_verification', 'bank_passbook', 'other']);
const LOG_ATTENDANCE_STATUSES = Object.freeze(['present', 'half_day', 'absent', 'on_leave', 'weekly_off']);
const ALL_ATTENDANCE_STATUSES = Object.freeze([
  'present', 'half_day', 'absent', 'on_leave', 'weekly_off', 'holiday', 'late', 'early_departure', 'missing', 'training'
]);

function createWorkforceError(message, statusCode = 400, code = 'WORKFORCE_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function assertPrivateStorageKey(storageKey) {
  const key = String(storageKey || '').trim();
  if (!key) {
    throw createWorkforceError('Private storageKey is required for KYC document', 400, 'KYC_STORAGE_KEY_REQUIRED');
  }
  if (/^https?:\/\//i.test(key) || key.startsWith('/uploads/') || key.includes('public/')) {
    throw createWorkforceError(
      'KYC documents must use private storage keys and never public URLs',
      400,
      'KYC_PUBLIC_URL_FORBIDDEN'
    );
  }
  return key;
}

function toIstMinutes(isoTimestamp) {
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return null;
  const ist = new Date(d.getTime() + 330 * 60 * 1000);
  return ist.getUTCHours() * 60 + ist.getUTCMinutes();
}

function mapToAttendanceLogStatus(status) {
  if (LOG_ATTENDANCE_STATUSES.includes(status)) return status;
  if (status === 'holiday') return 'weekly_off';
  if (status === 'missing') return 'absent';
  return 'present'; // late, early_departure, training
}

function appendOrgScopeFilter(scope, where, params, { buExpr = 'business_unit_id', cityExpr = 'city_id', zoneExpr = 'zone_id' } = {}) {
  if (!scope || scope.isSuperadmin) return true;
  if (scope.role === 'city_manager') {
    const cityList = Array.from(scope.cityIds || []);
    if (cityList.length === 0) return false;
    params.push(cityList);
    where.push(`${cityExpr} = ANY($${params.length}::uuid[])`);
    return true;
  }
  if (scope.role === 'supervisor') {
    const zoneList = Array.from(scope.zoneIds || []);
    if (zoneList.length === 0) return false;
    params.push(zoneList);
    where.push(`${zoneExpr} = ANY($${params.length}::uuid[])`);
    return true;
  }
  const buList = Array.from(scope.businessUnitIds || []);
  if (buList.length === 0) return false;
  params.push(buList);
  where.push(`${buExpr} = ANY($${params.length}::uuid[])`);
  return true;
}

function createWorkforcePgRepo({ db = defaultDb } = {}) {
  const REQUIRED_TABLES = [
    'public.staff',
    'public.staff_attendance_locations',
    'public.staff_attendance_logs',
    'public.designations',
    'public.staff_employment_periods',
    'public.staff_kyc_documents',
    'public.staff_employment_audit_events',
    'public.shift_definitions',
    'public.staff_weekly_off_schedules',
    'public.leave_types',
    'public.leave_requests',
    'public.attendance_audit_events',
    'public.staff_operational_assignments',
    'public.work_substitution_history'
  ];

  async function checkReadiness(client = null) {
    const runner = client || db;
    const res = await runner.query(
      `SELECT (
         to_regclass('public.staff') IS NOT NULL AND
         to_regclass('public.staff_attendance_locations') IS NOT NULL AND
         to_regclass('public.staff_attendance_logs') IS NOT NULL AND
         to_regclass('public.designations') IS NOT NULL AND
         to_regclass('public.staff_employment_periods') IS NOT NULL AND
         to_regclass('public.staff_kyc_documents') IS NOT NULL AND
         to_regclass('public.staff_employment_audit_events') IS NOT NULL AND
         to_regclass('public.shift_definitions') IS NOT NULL AND
         to_regclass('public.staff_weekly_off_schedules') IS NOT NULL AND
         to_regclass('public.leave_types') IS NOT NULL AND
         to_regclass('public.leave_requests') IS NOT NULL AND
         to_regclass('public.attendance_audit_events') IS NOT NULL AND
         to_regclass('public.staff_operational_assignments') IS NOT NULL AND
         to_regclass('public.work_substitution_history') IS NOT NULL
       ) AS ready`
    );
    const ready = Boolean(res.rows[0] && res.rows[0].ready);
    return {
      ready,
      persistenceMode: ready ? 'postgresql' : 'unavailable',
      requiredMigrations: ['045_staff_attendance_and_locations.sql', '056_phase7_workforce_attendance_payroll.sql'],
      requiredTables: REQUIRED_TABLES
    };
  }

  async function assertReady(client = null) {
    const status = await checkReadiness(client);
    if (!status.ready) {
      throw createPersistenceUnavailableError(
        'Workforce & Attendance PostgreSQL schema (migrations 045/056) is not ready'
      );
    }
    return status;
  }

  function formatPgDateOnly(value) {
    if (!value) return null;
    if (value instanceof Date) {
      if (Number.isNaN(value.getTime())) return null;
      return operationalCalendarService.formatIstDate(value);
    }
    const str = String(value).trim();
    const match = str.match(/^(\d{4}-\d{2}-\d{2})/);
    if (match) return match[1];
    const parsed = new Date(str);
    if (Number.isNaN(parsed.getTime())) return null;
    return operationalCalendarService.formatIstDate(parsed);
  }

  function normalizeStaffRow(r) {
    if (!r) return null;
    const rawEmp = r.employment_status || (String(r.status || '').toLowerCase() === 'inactive' ? 'inactive' : 'active');
    const empStatus = (r.is_active === false && (rawEmp === 'active' || rawEmp === 'training')) ? 'inactive' : rawEmp;
    return {
      id: r.id,
      staffCode: r.staff_code,
      fullName: r.name,
      phone: r.phone,
      businessUnitId: r.business_unit_id || null,
      cityId: r.city_id || null,
      zoneId: r.zone_id || null,
      designationCode: r.designation_id || 'cleaner',
      employmentType: r.employment_type || 'full_time',
      status: empStatus,
      supervisorId: r.reports_to_id || null,
      teamName: r.team_name || null,
      joiningDate: formatPgDateOnly(r.joining_date),
      exitDate: formatPgDateOnly(r.exit_date),
      emergencyContact: (r.emergency_contact_name || r.emergency_contact_phone) ? {
        name: r.emergency_contact_name || null,
        phone: r.emergency_contact_phone || null,
        relation: r.emergency_contact_relation || null
      } : null,
      accessRevoked: empStatus === 'terminated' || empStatus === 'suspended' || empStatus === 'inactive',
      createdAt: r.created_at,
      updatedAt: r.updated_at
    };
  }

  function normalizeMeProfile(r) {
    if (!r) return null;
    const empStatus = r.employment_status || (String(r.status || '').toLowerCase() === 'inactive' ? 'inactive' : 'active');
    return {
      id: r.id,
      staffCode: r.staff_code,
      fullName: r.name,
      designationCode: r.designation_id || 'cleaner',
      status: empStatus,
      zoneId: r.zone_id || null
    };
  }

  function formatNullableNumber(value) {
    if (value === null || value === undefined || value === '') return null;
    const n = Number(value);
    return Number.isFinite(n) ? n : null;
  }

  function normalizeAttendanceRow(r) {
    if (!r) return null;
    const rawDesignation = String(r.staff_designation_id || '').trim();
    const formattedDesignation = rawDesignation
      ? rawDesignation
          .split(/[_\s-]+/)
          .filter(Boolean)
          .map((part) => part.charAt(0).toUpperCase() + part.slice(1).toLowerCase())
          .join(' ')
      : null;
    return {
      id: r.id,
      staffId: r.staff_id,
      staffCode: r.staff_code || null,
      staffName: r.staff_name || null,
      staffDesignation: r.staff_designation || formattedDesignation || null,
      staffPhotoUrl: r.staff_photo_url || null,
      cityName: r.city_name || null,
      zoneName: r.zone_name || null,
      businessUnitId: r.business_unit_id || null,
      cityId: r.city_id || null,
      attendanceDate: formatPgDateOnly(r.attendance_date),
      shiftId: r.shift_id || null,
      shiftName: r.shift_name || null,
      shiftStartTime: r.shift_start_time ? String(r.shift_start_time).slice(0, 5) : null,
      shiftEndTime: r.shift_end_time ? String(r.shift_end_time).slice(0, 5) : null,
      status: r.status,
      checkinAt: r.checkin_at || null,
      checkinPhotoUrl: r.checkin_photo_url || null,
      checkinLat: formatNullableNumber(r.checkin_lat),
      checkinLng: formatNullableNumber(r.checkin_lng),
      checkinAccuracyMeters: formatNullableNumber(r.checkin_accuracy_m),
      checkinLocationId: r.checkin_location_id || null,
      checkinLocationName: r.checkin_location_name || null,
      checkinDistanceMeters: formatNullableNumber(r.checkin_distance_m),
      checkinGeofenceStatus: r.checkin_geofence_status || 'not_configured',
      checkinGeofenceOutcome: r.checkin_geofence_outcome || null,
      checkinDeviceMismatch: Boolean(r.checkin_device_mismatch),
      checkoutAt: r.checkout_at || null,
      checkoutPhotoUrl: r.checkout_photo_url || null,
      checkoutLat: formatNullableNumber(r.checkout_lat),
      checkoutLng: formatNullableNumber(r.checkout_lng),
      checkoutAccuracyMeters: formatNullableNumber(r.checkout_accuracy_m),
      checkoutLocationId: r.checkout_location_id || null,
      checkoutLocationName: r.checkout_location_name || null,
      checkoutDistanceMeters: formatNullableNumber(r.checkout_distance_m),
      checkoutGeofenceStatus: r.checkout_geofence_status || 'not_configured',
      checkoutGeofenceOutcome: r.checkout_geofence_outcome || null,
      checkoutOutsideConfirmed: Boolean(r.checkout_outside_confirmed),
      checkoutDeviceMismatch: Boolean(r.checkout_device_mismatch),
      workedHours: Number(r.worked_hours || 0),
      overtimeMinutes: Number(r.overtime_minutes || 0),
      lateMinutes: Number(r.late_minutes || 0),
      earlyDepartureMinutes: Number(r.early_departure_minutes || 0),
      isLate: Boolean(r.is_late),
      isEarlyDeparture: Boolean(r.is_early_departure),
      verificationStatus: r.verification_status || 'pending',
      verifiedBy: r.verified_by || null,
      verifiedAt: r.verified_at || null,
      adminNote: r.admin_note || null,
      updatedBy: r.updated_by || null
    };
  }

  function normalizeAssignmentRow(r) {
    if (!r) return null;
    return {
      id: r.id,
      staffId: r.staff_id,
      businessUnitId: r.business_unit_id,
      cityId: r.city_id,
      zoneId: r.zone_id || null,
      teamName: r.team_name || null,
      routeId: r.route_id || null,
      assignmentDate: r.assignment_date ? String(r.assignment_date).slice(0, 10) : null,
      shiftId: r.shift_id || null,
      supervisorId: r.supervisor_id || null,
      assignmentType: r.assignment_type,
      substitutingForStaffId: r.substituting_for_staff_id || null,
      acceptanceStatus: r.acceptance_status,
      acceptedAt: r.accepted_at || null,
      isActive: Boolean(r.is_active),
      createdBy: r.created_by,
      createdAt: r.created_at
    };
  }

  function assertScopeForStaff(scope, staffRecord) {
    if (!scope || scope.isSuperadmin) return;
    if (scope.role === 'cleaner') {
      if (String(scope.staffId || scope.actorId || '') !== String(staffRecord.id)) {
        throw createWorkforceError('Cleaners can only access their own profile', 403, 'SELF_SCOPE_DENIED');
      }
      return;
    }
    if (staffRecord.businessUnitId) {
      orgScopeService.assertBusinessUnitAccess(scope, staffRecord.businessUnitId);
    }
    if (scope.role === 'city_manager' && staffRecord.cityId) {
      orgScopeService.assertCityAccess(scope, staffRecord.cityId, staffRecord.businessUnitId);
    }
    if (scope.role === 'supervisor' && staffRecord.zoneId) {
      orgScopeService.assertZoneAccess(scope, staffRecord.zoneId);
    }
  }

  async function fetchStaffByIdOrCode(staffIdOrCode, runner) {
    const clean = String(staffIdOrCode || '').trim();
    if (!clean) return null;
      const res = await runner.query(
      `SELECT id, staff_code, name, phone, status, designation_id, reports_to_id, team_name,
              primary_device_id, business_unit_id, city_id, zone_id, employment_type,
              employment_status, joining_date, exit_date,
              emergency_contact_name, emergency_contact_phone, emergency_contact_relation,
              created_at, updated_at
       FROM public.staff
       WHERE (id::text = $1 OR UPPER(staff_code) = UPPER($1))
         AND deleted_at IS NULL
       LIMIT 1`,
      [clean]
    );
    return res.rows[0] || null;
  }

  // --- Staff PWA Self-Scope (/me/*) — D-18 zero-salary ---

  async function getMeToday({ staffId, date = null, scope = null }, client = null) {
    const runner = client || db;
    await assertReady(runner);
    if (scope) orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const targetDate = date || operationalCalendarService.formatIstDate();

    const [staffRes, attRes, assignRes] = await Promise.all([
      runner.query(
        `SELECT id, staff_code, name, status, designation_id, zone_id, employment_status
         FROM public.staff
         WHERE id::text = $1 AND deleted_at IS NULL
         LIMIT 1`,
        [String(staffId)]
      ),
      runner.query(
        `SELECT id, staff_id, business_unit_id, city_id, attendance_date, shift_id, status,
                checkin_at, checkout_at, worked_hours, overtime_minutes, late_minutes,
                early_departure_minutes, is_late, is_early_departure,
                checkin_geofence_status, checkout_geofence_status,
                verification_status, verified_by, verified_at, admin_note
         FROM public.staff_attendance_logs
         WHERE staff_id = $1::uuid AND attendance_date = $2::date
         LIMIT 1`,
        [staffId, targetDate]
      ),
      runner.query(
        `SELECT id, staff_id, business_unit_id, city_id, zone_id, team_name, route_id,
                assignment_date, shift_id, supervisor_id, assignment_type,
                substituting_for_staff_id, acceptance_status, accepted_at, is_active,
                created_by, created_at
         FROM public.staff_operational_assignments
         WHERE staff_id = $1::uuid AND is_active = TRUE AND assignment_date = $2::date
         ORDER BY created_at ASC`,
        [staffId, targetDate]
      )
    ]);

    return {
      date: targetDate,
      profile: normalizeMeProfile(staffRes.rows[0] || null),
      attendance: normalizeAttendanceRow(attRes.rows[0] || null),
      assignments: assignRes.rows.map(normalizeAssignmentRow)
    };
  }

  async function listMeAssignments({ staffId, date = null, scope = null }, client = null) {
    const runner = client || db;
    await assertReady(runner);
    if (scope) orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const params = [staffId];
    const where = ['staff_id = $1::uuid', 'is_active = TRUE'];
    if (date) {
      params.push(date);
      where.push(`assignment_date = $${params.length}::date`);
    }
    const res = await runner.query(
      `SELECT id, staff_id, business_unit_id, city_id, zone_id, team_name, route_id,
              assignment_date, shift_id, supervisor_id, assignment_type,
              substituting_for_staff_id, acceptance_status, accepted_at, is_active,
              created_by, created_at
       FROM public.staff_operational_assignments
       WHERE ${where.join(' AND ')}
       ORDER BY assignment_date DESC, created_at ASC`,
      params
    );
    return res.rows.map(normalizeAssignmentRow);
  }

  async function acceptAssignment({ assignmentId, staffId, scope = null }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      if (scope && scope.role === 'cleaner') {
        orgScopeService.assertPermission(scope, 'workforce.operations.self');
      }
      const curRes = await client.query(
        `SELECT * FROM public.staff_operational_assignments WHERE id = $1::uuid FOR UPDATE`,
        [assignmentId]
      );
      const row = curRes.rows[0];
      if (!row) {
        throw createWorkforceError('Assignment not found', 404, 'ASSIGNMENT_NOT_FOUND');
      }
      if (scope && scope.role === 'cleaner' && String(scope.staffId || scope.actorId || '') !== String(row.staff_id)) {
        throw createWorkforceError('Cannot accept another staff member assignment', 403, 'SELF_SCOPE_DENIED');
      }
      if (String(row.staff_id) !== String(staffId)) {
        throw createWorkforceError('Assignment does not belong to staff member', 403, 'ASSIGNMENT_OWNER_MISMATCH');
      }
      const upd = await client.query(
        `UPDATE public.staff_operational_assignments
         SET acceptance_status = 'accepted', accepted_at = CURRENT_TIMESTAMP
         WHERE id = $1::uuid
         RETURNING *`,
        [assignmentId]
      );
      return normalizeAssignmentRow(upd.rows[0]);
    });
  }

  // --- Objective A: Workforce Master ---

  async function listStaff({ scope = null, businessUnitId = null, cityId = null, zoneId = null, status = null } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    if (scope) {
      if (scope.role === 'cleaner') {
        throw createWorkforceError('Cleaners cannot list staff directory', 403, 'DIRECTORY_FORBIDDEN');
      }
      orgScopeService.assertPermission(scope, 'workforce.staff.read');
    }
    const params = [];
    const where = ['deleted_at IS NULL'];
    if (businessUnitId) {
      params.push(businessUnitId);
      where.push(`business_unit_id = $${params.length}::uuid`);
    }
    if (cityId) {
      params.push(cityId);
      where.push(`city_id = $${params.length}::uuid`);
    }
    if (zoneId) {
      params.push(zoneId);
      where.push(`zone_id = $${params.length}::uuid`);
    }
    if (status) {
      params.push(status);
      where.push(`employment_status = $${params.length}`);
    }
    if (!appendOrgScopeFilter(scope, where, params)) return [];
    const res = await runner.query(
      `SELECT id, staff_code, name, phone, status, designation_id, reports_to_id, team_name,
              business_unit_id, city_id, zone_id, employment_type, employment_status,
              joining_date, exit_date, emergency_contact_name, emergency_contact_phone,
              emergency_contact_relation, can_dcc, can_car_wash, can_solar, can_detailing,
              address, photo_url, documents,
              aadhar_number, pan_number, driving_license_number,
              created_at, updated_at
       FROM public.staff
       WHERE ${where.join(' AND ')}
       ORDER BY name ASC`,
      params
    );

    const rows = res.rows || [];
    if (rows.length === 0) return [];

    const staffIds = rows.map((r) => r.id).filter(Boolean);
    const [authRes, sessRes, buRes, cityRes, zoneRes, routeRes, kycDocRes] = await Promise.all([
      runner.query(
        'SELECT staff_id, (pin_hash IS NOT NULL) AS has_pin, failed_attempts, locked_until FROM public.staff_auth WHERE staff_id = ANY($1::uuid[])',
        [staffIds]
      ).catch(() => ({ rows: [] })),
      runner.query(
        `SELECT DISTINCT ON (staff_id) staff_id, device_id
         FROM public.auth_sessions
         WHERE user_type = 'staff' AND staff_id = ANY($1::uuid[])
           AND revoked_at IS NULL AND expires_at > CURRENT_TIMESTAMP
         ORDER BY staff_id, created_at DESC`,
        [staffIds]
      ).catch(() => ({ rows: [] })),
      runner.query('SELECT id, name FROM public.business_units').catch(() => ({ rows: [] })),
      runner.query('SELECT id, name FROM public.cities').catch(() => ({ rows: [] })),
      runner.query('SELECT id, name FROM public.zones').catch(() => ({ rows: [] })),
      runner.query(
        `SELECT staff_id, STRING_AGG(name, ', ' ORDER BY name) AS route_names
         FROM public.routes
         WHERE deleted_at IS NULL AND is_active = TRUE AND staff_id = ANY($1::uuid[])
         GROUP BY staff_id`,
        [staffIds]
      ).catch(() => ({ rows: [] })),
      runner.query(
        `SELECT staff_id, doc_type, doc_number_masked
         FROM public.staff_kyc_documents
         WHERE staff_id = ANY($1::uuid[])`,
        [staffIds]
      ).catch(() => ({ rows: [] }))
    ]);

    const authByStaff = new Map((authRes.rows || []).map((a) => [String(a.staff_id), a]));
    const sessByStaff = new Map((sessRes.rows || []).map((s) => [String(s.staff_id), s]));
    const buNameById = new Map((buRes.rows || []).map((b) => [String(b.id), b.name]));
    const cityNameById = new Map((cityRes.rows || []).map((c) => [String(c.id), c.name]));
    const zoneNameById = new Map((zoneRes.rows || []).map((z) => [String(z.id), z.name]));
    const routeNameByStaffId = new Map((routeRes.rows || []).map((r) => [String(r.staff_id), r.route_names]));
    const kycDocsByStaff = new Map();
    for (const k of (kycDocRes.rows || [])) {
      const key = String(k.staff_id);
      if (!kycDocsByStaff.has(key)) kycDocsByStaff.set(key, []);
      kycDocsByStaff.get(key).push(k);
    }
    const staffById = new Map(rows.map((r) => [String(r.id), r]));

    return rows.map((r) => {
      const base = normalizeStaffRow(r);
      const auth = authByStaff.get(String(r.id)) || null;
      const sess = sessByStaff.get(String(r.id)) || null;
      const supervisor = r.reports_to_id ? (staffById.get(String(r.reports_to_id)) || null) : null;
      const desigId = String(r.designation_id || 'cleaner').trim().toLowerCase() === 'supervisor' ? 'supervisor' : 'cleaner';
      const kycSummary = mediaSecurityService.buildMaskedKycSummary(r);
      const extraKycDocs = kycDocsByStaff.get(String(r.id)) || [];
      const hasKycDocs = extraKycDocs.length > 0;
      const aadharDoc = extraKycDocs.find((d) => d.doc_type === 'aadhaar');
      const panDoc = extraKycDocs.find((d) => d.doc_type === 'pan');
      const dlDoc = extraKycDocs.find((d) => d.doc_type === 'driving_license');
      const isLocked = Boolean(auth && auth.locked_until && new Date() < new Date(auth.locked_until));

      return {
        ...base,
        dbId: r.id,
        name: r.name,
        photoUrl: r.photo_url || '',
        designationId: desigId,
        designationName: desigId === 'supervisor' ? 'Supervisor' : 'Cleaner',
        isSupervisory: desigId === 'supervisor',
        hasPin: Boolean(auth && auth.has_pin),
        isLocked,
        failedAttempts: auth ? Number(auth.failed_attempts || 0) : 0,
        lockedUntil: auth && auth.locked_until ? auth.locked_until : null,
        hasActiveSession: Boolean(sess),
        activeDeviceId: sess ? sess.device_id : null,
        can_dcc: Boolean(r.can_dcc),
        can_car_wash: Boolean(r.can_car_wash),
        can_solar: Boolean(r.can_solar),
        can_detailing: Boolean(r.can_detailing),
        reportsToId: r.reports_to_id || null,
        reportsToName: supervisor ? supervisor.name : '',
        reportsToCode: supervisor ? supervisor.staff_code : '',
        dateOfJoining: base.joiningDate || '',
        address: r.address || '',
        businessUnitName: r.business_unit_id ? (buNameById.get(String(r.business_unit_id)) || '') : '',
        cityName: r.city_id ? (cityNameById.get(String(r.city_id)) || '') : '',
        zoneName: r.zone_id ? (zoneNameById.get(String(r.zone_id)) || '') : '',
        routeName: routeNameByStaffId.get(String(r.id)) || '',
        employmentStatus: base.status,
        emergencyContactName: r.emergency_contact_name || '',
        emergencyContactPhone: r.emergency_contact_phone || '',
        emergencyContactRelation: r.emergency_contact_relation || '',
        aadharMasked: kycSummary.aadharMasked || (aadharDoc ? aadharDoc.doc_number_masked : '') || '',
        panMasked: kycSummary.panMasked || (panDoc ? panDoc.doc_number_masked : '') || '',
        drivingLicenseMasked: kycSummary.drivingLicenseMasked || (dlDoc ? dlDoc.doc_number_masked : '') || '',
        kycFiles: kycSummary.kycFiles,
        hasKyc: Boolean(
          hasKycDocs ||
          kycSummary.hasAadhar ||
          kycSummary.hasPan ||
          kycSummary.hasDrivingLicense ||
          Object.keys(kycSummary.kycFiles || {}).length > 0
        )
      };
    });
  }

  async function registerStaff({
    id = null,
    staffCode,
    fullName,
    phone,
    businessUnitId,
    cityId = null,
    zoneId = null,
    designationCode = 'cleaner',
    employmentType = 'full_time',
    status = 'active',
    supervisorId = null,
    joiningDate = operationalCalendarService.formatIstDate(),
    emergencyContact = null,
    actor = 'admin',
    scope = null
  }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      if (scope) {
        orgScopeService.assertPermission(scope, 'staff.manage');
        orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
        if (cityId) orgScopeService.assertCityAccess(scope, cityId, businessUnitId);
      }
      const cleanCode = String(staffCode || '').trim().toUpperCase();
      const cleanName = String(fullName || '').trim();
      const cleanPhone = String(phone || '').trim();
      if (!cleanCode) throw createWorkforceError('staffCode is required', 400, 'STAFF_CODE_REQUIRED');
      if (!cleanName) throw createWorkforceError('fullName is required', 400, 'FULL_NAME_REQUIRED');
      if (!cleanPhone) throw createWorkforceError('phone is required', 400, 'STAFF_PHONE_REQUIRED');
      if (!businessUnitId) throw createWorkforceError('businessUnitId is required', 400, 'BU_REQUIRED');
      if (!EMPLOYMENT_TYPES.includes(employmentType)) {
        throw createWorkforceError(`Invalid employmentType: ${employmentType}`, 400, 'INVALID_EMPLOYMENT_TYPE');
      }
      if (!EMPLOYMENT_STATUSES.includes(status)) {
        throw createWorkforceError(`Invalid employment status: ${status}`, 400, 'INVALID_STATUS');
      }

      const dupCode = await client.query(
        `SELECT id FROM public.staff
         WHERE business_unit_id = $1::uuid AND UPPER(staff_code) = UPPER($2) AND deleted_at IS NULL
         LIMIT 1`,
        [businessUnitId, cleanCode]
      );
      if (dupCode.rows[0]) {
        throw createWorkforceError(`Duplicate staffCode '${cleanCode}' in business unit`, 409, 'DUPLICATE_STAFF_CODE');
      }
      const dupPhone = await client.query(
        `SELECT id FROM public.staff
         WHERE phone = $1 AND deleted_at IS NULL AND employment_status <> 'terminated'
         LIMIT 1`,
        [cleanPhone]
      );
      if (dupPhone.rows[0]) {
        throw createWorkforceError(`Duplicate active phone '${cleanPhone}'`, 409, 'DUPLICATE_STAFF_PHONE');
      }

      const legacyStatus = (status === 'active' || status === 'training') ? 'Active' : 'Inactive';
      const isActiveBool = status === 'active' || status === 'training';
      const ecName = emergencyContact && emergencyContact.name ? String(emergencyContact.name).trim() : null;
      const ecPhone = emergencyContact && emergencyContact.phone ? String(emergencyContact.phone).trim() : null;
      const ecRel = emergencyContact && emergencyContact.relation ? String(emergencyContact.relation).trim() : null;

      const staffRes = await client.query(
        `INSERT INTO public.staff (
           id, staff_code, name, phone, status, designation_id, reports_to_id,
           business_unit_id, city_id, zone_id, employment_type, employment_status,
           joining_date, emergency_contact_name, emergency_contact_phone, emergency_contact_relation,
           is_active
         ) VALUES (
           COALESCE($1::uuid, gen_random_uuid()), $2, $3, $4, $5, $6, $7::uuid,
           $8::uuid, $9::uuid, $10::uuid, $11, $12,
           $13::date, $14, $15, $16, $17
         ) RETURNING *`,
        [
          id || null, cleanCode, cleanName, cleanPhone, legacyStatus, designationCode, supervisorId || null,
          businessUnitId, cityId || null, zoneId || null, employmentType, status,
          joiningDate, ecName, ecPhone, ecRel, isActiveBool
        ]
      );
      const staff = normalizeStaffRow(staffRes.rows[0]);

      const periodRes = await client.query(
        `INSERT INTO public.staff_employment_periods (
           staff_id, business_unit_id, city_id, zone_id, designation_code,
           employment_type, supervisor_id, joining_date, status,
           change_reason, is_current, created_by
         ) VALUES (
           $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5,
           $6, $7::uuid, $8::date, $9,
           'Initial onboarding', TRUE, $10
         ) RETURNING *`,
        [
          staff.id, businessUnitId, cityId || null, zoneId || null, designationCode,
          employmentType, supervisorId || null, joiningDate, status, actor
        ]
      );

      await client.query(
        `INSERT INTO public.staff_employment_audit_events (staff_id, event_type, after_state, actor, reason)
         VALUES ($1::uuid, 'staff_onboarded', $2::jsonb, $3, 'Initial onboarding')`,
        [staff.id, JSON.stringify(staff), actor]
      );

      return { staff, employmentPeriod: periodRes.rows[0] };
    });
  }

  async function getStaffProfile({ staffId, scope = null }, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const row = await fetchStaffByIdOrCode(staffId, runner);
    if (!row) throw createWorkforceError('Staff member not found', 404, 'STAFF_NOT_FOUND');
    const staff = normalizeStaffRow(row);
    if (scope) {
      if (scope.role !== 'cleaner') {
        orgScopeService.assertPermission(scope, 'workforce.staff.read');
      }
      assertScopeForStaff(scope, staff);
    }
    const [periodsRes, auditRes] = await Promise.all([
      runner.query(
        `SELECT * FROM public.staff_employment_periods WHERE staff_id = $1::uuid ORDER BY joining_date DESC, created_at DESC`,
        [staff.id]
      ),
      runner.query(
        `SELECT * FROM public.staff_employment_audit_events WHERE staff_id = $1::uuid ORDER BY created_at DESC`,
        [staff.id]
      )
    ]);
    return {
      ...staff,
      employmentHistory: periodsRes.rows,
      auditHistory: auditRes.rows
    };
  }

  async function listKycDocuments({ staffId, scope = null }, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const row = await fetchStaffByIdOrCode(staffId, runner);
    if (!row) throw createWorkforceError('Staff member not found', 404, 'STAFF_NOT_FOUND');
    const staff = normalizeStaffRow(row);
    if (scope) {
      orgScopeService.assertPermission(scope, 'workforce.staff.kyc.read');
      assertScopeForStaff(scope, staff);
    }
    const res = await runner.query(
      `SELECT * FROM public.staff_kyc_documents WHERE staff_id = $1::uuid ORDER BY created_at DESC`,
      [staff.id]
    );
    return res.rows;
  }

  async function addKycDocument({ staffId, docType, docNumberMasked, storageKey, expiresAt = null, actor = 'admin', scope = null }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const row = await fetchStaffByIdOrCode(staffId, client);
      if (!row) throw createWorkforceError('Staff member not found', 404, 'STAFF_NOT_FOUND');
      const staff = normalizeStaffRow(row);
      if (scope) {
        orgScopeService.assertPermission(scope, 'staff.manage');
        assertScopeForStaff(scope, staff);
      }
      if (!KYC_DOC_TYPES.includes(docType)) {
        throw createWorkforceError(`Invalid KYC docType: ${docType}`, 400, 'INVALID_KYC_TYPE');
      }
      const validKey = assertPrivateStorageKey(storageKey);

      const res = await client.query(
        `INSERT INTO public.staff_kyc_documents (
           staff_id, doc_type, doc_number_masked, storage_key, verification_status, expires_at
         ) VALUES ($1::uuid, $2, $3, $4, 'pending', $5::date)
         RETURNING *`,
        [staff.id, docType, String(docNumberMasked || 'XXXX').trim(), validKey, expiresAt || null]
      );
      const doc = res.rows[0];
      await client.query(
        `INSERT INTO public.staff_employment_audit_events (staff_id, event_type, after_state, actor)
         VALUES ($1::uuid, 'kyc_document_added', $2::jsonb, $3)`,
        [staff.id, JSON.stringify({ id: doc.id, docType: doc.doc_type }), actor]
      );
      return doc;
    });
  }

  async function transferStaff({
    staffId,
    toBusinessUnitId = null,
    toCityId = null,
    toZoneId = null,
    toSupervisorId = undefined,
    toDesignationCode = null,
    effectiveDate = operationalCalendarService.formatIstDate(),
    reason = 'Operational transfer',
    actor = 'admin',
    scope = null
  }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const curRes = await client.query(
        `SELECT * FROM public.staff WHERE id = $1::uuid AND deleted_at IS NULL FOR UPDATE`,
        [staffId]
      );
      const curRow = curRes.rows[0];
      if (!curRow) throw createWorkforceError('Staff member not found', 404, 'STAFF_NOT_FOUND');
      const staff = normalizeStaffRow(curRow);
      if (staff.status === 'terminated') {
        throw createWorkforceError('Cannot transfer a terminated staff member', 409, 'STAFF_TERMINATED');
      }
      const targetBu = toBusinessUnitId || staff.businessUnitId;
      if (scope) {
        orgScopeService.assertPermission(scope, 'workforce.staff.transfer');
        assertScopeForStaff(scope, staff);
        if (targetBu) orgScopeService.assertBusinessUnitAccess(scope, targetBu);
        if (toCityId) orgScopeService.assertCityAccess(scope, toCityId, targetBu);
      }

      await client.query(
        `UPDATE public.staff_employment_periods
         SET is_current = FALSE, exit_date = $2::date, updated_at = CURRENT_TIMESTAMP
         WHERE staff_id = $1::uuid AND is_current = TRUE`,
        [staff.id, effectiveDate]
      );

      const nextCity = toCityId !== null ? toCityId : staff.cityId;
      const nextZone = toZoneId !== null ? toZoneId : staff.zoneId;
      const nextSup = toSupervisorId !== undefined ? toSupervisorId : staff.supervisorId;
      const nextDesig = toDesignationCode || staff.designationCode;

      const updRes = await client.query(
        `UPDATE public.staff
         SET business_unit_id = $2::uuid,
             city_id = $3::uuid,
             zone_id = $4::uuid,
             reports_to_id = $5::uuid,
             designation_id = $6,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1::uuid
         RETURNING *`,
        [staff.id, targetBu, nextCity, nextZone, nextSup, nextDesig]
      );
      const updatedStaff = normalizeStaffRow(updRes.rows[0]);

      const newPeriodRes = await client.query(
        `INSERT INTO public.staff_employment_periods (
           staff_id, business_unit_id, city_id, zone_id, designation_code,
           employment_type, supervisor_id, joining_date, status,
           change_reason, is_current, created_by
         ) VALUES (
           $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5,
           $6, $7::uuid, $8::date, $9,
           $10, TRUE, $11
         ) RETURNING *`,
        [
          staff.id, targetBu, nextCity, nextZone, nextDesig,
          updatedStaff.employmentType, nextSup, effectiveDate, updatedStaff.status,
          reason, actor
        ]
      );

      await client.query(
        `INSERT INTO public.staff_employment_audit_events (
           staff_id, event_type, before_state, after_state, actor, reason
         ) VALUES ($1::uuid, 'staff_transferred', $2::jsonb, $3::jsonb, $4, $5)`,
        [
          staff.id,
          JSON.stringify({ businessUnitId: staff.businessUnitId, cityId: staff.cityId, zoneId: staff.zoneId }),
          JSON.stringify({ businessUnitId: updatedStaff.businessUnitId, cityId: updatedStaff.cityId, zoneId: updatedStaff.zoneId }),
          actor,
          reason
        ]
      );

      return { staff: updatedStaff, employmentPeriod: newPeriodRes.rows[0] };
    });
  }

  async function updateEmploymentState({ staffId, newStatus, exitDate = null, reason = null, actor = 'admin', scope = null }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const curRes = await client.query(
        `SELECT * FROM public.staff WHERE id = $1::uuid AND deleted_at IS NULL FOR UPDATE`,
        [staffId]
      );
      const curRow = curRes.rows[0];
      if (!curRow) throw createWorkforceError('Staff member not found', 404, 'STAFF_NOT_FOUND');
      const staff = normalizeStaffRow(curRow);
      if (scope) {
        orgScopeService.assertPermission(scope, 'staff.manage');
        assertScopeForStaff(scope, staff);
      }
      if (!EMPLOYMENT_STATUSES.includes(newStatus)) {
        throw createWorkforceError(`Invalid status: ${newStatus}`, 400, 'INVALID_STATUS');
      }

      const legacyStatus = (newStatus === 'active' || newStatus === 'training') ? 'Active' : 'Inactive';
      const isActiveBool = newStatus === 'active' || newStatus === 'training';
      const resolvedExitDate = newStatus === 'terminated'
        ? (exitDate || operationalCalendarService.formatIstDate())
        : (newStatus === 'active' || newStatus === 'training' ? null : staff.exitDate);

      const updRes = await client.query(
        `UPDATE public.staff
         SET status = $2,
             employment_status = $3,
             exit_date = $4::date,
             is_active = $5,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1::uuid
         RETURNING *`,
        [staff.id, legacyStatus, newStatus, resolvedExitDate, isActiveBool]
      );
      const updated = normalizeStaffRow(updRes.rows[0]);

      await client.query(
        `UPDATE public.staff_employment_periods
         SET status = $2,
             exit_date = COALESCE($3::date, exit_date),
             updated_at = CURRENT_TIMESTAMP
         WHERE staff_id = $1::uuid AND is_current = TRUE`,
        [staff.id, newStatus, newStatus === 'terminated' ? resolvedExitDate : null]
      );

      let sessionsRevoked = 0;
      if (!isActiveBool) {
        const revRes = await client.query(
          `UPDATE public.auth_sessions
           SET revoked_at = CURRENT_TIMESTAMP, revoked_by = $2
           WHERE staff_id = $1::uuid AND revoked_at IS NULL`,
          [staff.id, `status_${newStatus}_by_${actor}`]
        );
        sessionsRevoked = revRes.rowCount || 0;
      }

      await client.query(
        `INSERT INTO public.staff_employment_audit_events (
           staff_id, event_type, before_state, after_state, actor, reason
         ) VALUES ($1::uuid, $2, $3::jsonb, $4::jsonb, $5, $6)`,
        [
          staff.id,
          newStatus === 'terminated' ? 'staff_terminated' : 'staff_status_changed',
          JSON.stringify({ status: staff.status, accessRevoked: staff.accessRevoked }),
          JSON.stringify({ status: updated.status, accessRevoked: updated.accessRevoked, exitDate: updated.exitDate, sessionsRevoked }),
          actor,
          reason
        ]
      );

      return { ...updated, sessionsRevoked };
    });
  }

  // --- Objective B: Attendance, Shifts, Training & Leave ---

  async function resolveShiftForStaff(staffId, dateStr, runner) {
    const resolved = await workforceScheduleResolver.resolveEffectiveShiftAssignment(runner, staffId, dateStr);
    if (!resolved) return null;
    return {
      shift_id: resolved.shiftId,
      assignment_id: resolved.assignmentId,
      assignment_type: resolved.assignmentType,
      start_time: resolved.startTime,
      end_time: resolved.endTime,
      break_duration_minutes: resolved.breakDurationMinutes,
      grace_late_minutes: resolved.graceLateMinutes,
      early_departure_minutes: resolved.earlyDepartureMinutes,
      half_day_hours: resolved.halfDayHours,
      full_day_hours: resolved.fullDayHours,
      is_overnight: resolved.isOvernight,
      source: 'shift_assignment',
    };
  }

  async function detectCalendarConflictForPunch(staffId, _staffRow, attendanceDate, _sched, existingRow, runner) {
    const conflicts = [];
    if (existingRow && (existingRow.status === 'on_leave' || existingRow.status === 'weekly_off')) {
      conflicts.push(existingRow.status);
    }
    const lvRes = await runner.query(
      `SELECT id, leave_type_code FROM public.leave_requests
       WHERE staff_id = $1::uuid AND status = 'approved'
         AND start_date <= $2::date AND end_date >= $2::date
       LIMIT 1`,
      [staffId, attendanceDate]
    ).catch(() => ({ rows: [] }));
    if (lvRes.rows[0] && !conflicts.includes('on_leave')) {
      conflicts.push(`approved_leave:${lvRes.rows[0].leave_type_code}`);
    }

    const woRange = await workforceScheduleResolver.loadWeeklyOffForRange(runner, staffId, attendanceDate, attendanceDate);
    const woInfo = workforceScheduleResolver.resolveWeeklyOffOnDate(woRange.schedules, woRange.substitutions, attendanceDate);
    if (woInfo.isWeeklyOff && !conflicts.includes('weekly_off')) {
      conflicts.push('weekly_off');
    }
    return conflicts;
  }

  async function checkIn({
    staffId,
    attendanceDate = operationalCalendarService.formatIstDate(),
    checkinAt = new Date().toISOString(),
    deviceId = null,
    lat = null,
    lng = null,
    accuracyMeters = null,
    photoUrl = null,
    outsideConfirmed = false,
    preEvaluatedGeofence = null,
    actor = 'staff',
    scope = null
  }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const staffRow = await fetchStaffByIdOrCode(staffId, client);
      if (!staffRow) throw createWorkforceError('Staff member not found', 404, 'STAFF_NOT_FOUND');
      const staff = normalizeStaffRow(staffRow);
      if (staff.status === 'terminated' || staff.accessRevoked) {
        throw createWorkforceError('Terminated or revoked staff cannot check in', 403, 'STAFF_ACCESS_REVOKED');
      }
      if (scope) {
        if (scope.role === 'cleaner') {
          orgScopeService.assertPermission(scope, 'ops.attendance.self');
          if (String(scope.staffId || scope.actorId || '') !== String(staff.id)) {
            throw createWorkforceError('Cleaners can only check in for themselves', 403, 'SELF_SCOPE_DENIED');
          }
        } else {
          orgScopeService.assertPermission(scope, 'ops.attendance.manage');
          if (staff.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, staff.businessUnitId);
        }
      }

      const existingRes = await client.query(
        `SELECT * FROM public.staff_attendance_logs
         WHERE staff_id = $1::uuid AND attendance_date = $2::date
         FOR UPDATE`,
        [staff.id, attendanceDate]
      );
      const existing = existingRes.rows[0];
      if (existing && existing.checkin_at) {
        throw createWorkforceError(`Duplicate check-in prevented for ${attendanceDate}`, 409, 'DUPLICATE_ATTENDANCE');
      }

      const cleanDeviceId = deviceId ? String(deviceId).trim() : null;
      let deviceMismatch = false;
      if (cleanDeviceId) {
        if (!staffRow.primary_device_id) {
          await client.query(`UPDATE public.staff SET primary_device_id = $2 WHERE id = $1::uuid`, [staff.id, cleanDeviceId]);
        } else if (staffRow.primary_device_id !== cleanDeviceId) {
          deviceMismatch = true;
        }
      }

      const geofenceRepo = createGeofencePgRepo({ db });
      const geofence = preEvaluatedGeofence || await geofenceRepo.evaluateStaffAttendance({
        staffId: staff.id,
        attendanceDate,
        latitude: lat,
        longitude: lng,
        accuracyMeters,
        mode: 'checkin',
        atTime: checkinAt
      }, client);

      if (geofence.outcome === 'OUTSIDE_GEOFENCE') {
        if (!outsideConfirmed) {
          throw createWorkforceError(geofence.message, 422, 'OUTSIDE_GEOFENCE', { geofence, requiresConfirmation: true });
        }
      } else if (geofence.shouldReject) {
        await client.query(
          `INSERT INTO public.attendance_audit_events (
             attendance_id, staff_id, attendance_date, action, after_state, actor, reason
           ) VALUES (NULL, $1::uuid, $2::date, 'check_in_rejected', $3::jsonb, $4, $5)`,
          [
            staff.id,
            attendanceDate,
            JSON.stringify({ outcome: geofence.outcome, status: geofence.status, geofenceId: geofence.geofenceId, distanceMeters: geofence.distanceMeters, accuracyMeters: geofence.accuracyMeters }),
            actor,
            geofence.message
          ]
        );
        throw createWorkforceError(geofence.message, geofence.httpStatus || 422, geofence.outcome, { geofence });
      }

      const sched = await resolveShiftForStaff(staff.id, attendanceDate, client, staffRow);
      const shiftConfigured = Boolean(sched && sched.start_time && sched.end_time);
      let lateMinutes = 0;
      let isLate = false;
      if (shiftConfigured) {
        const startMins = operationalCalendarService.parseTimeMinutes(String(sched.start_time).slice(0, 5));
        const inMins = toIstMinutes(checkinAt);
        if (startMins !== null && inMins !== null) {
          const diff = inMins - startMins;
          if (diff > Number(sched.grace_late_minutes || 0)) {
            lateMinutes = diff;
            isLate = true;
          }
        }
      }

      const conflicts = await detectCalendarConflictForPunch(staff.id, staffRow, attendanceDate, sched, existing, client);
      const adminNotes = [];
      if (conflicts.length > 0) {
        adminNotes.push(`Conflict: punch on ${conflicts.join(', ')} — requires supervisor/admin review`);
      }
      if (!shiftConfigured) {
        adminNotes.push('Configuration exception: shift not configured for staff');
      }
      const noteToStore = adminNotes.length > 0 ? adminNotes.join('; ') : null;

      const insRes = await client.query(
        `INSERT INTO public.staff_attendance_logs (
           staff_id, attendance_date, status, business_unit_id, city_id, shift_id,
           checkin_at, checkin_photo_url, checkin_lat, checkin_lng, checkin_accuracy_m,
           checkin_device_id, checkin_device_mismatch,
           checkin_location_id, checkin_location_name, checkin_distance_m, checkin_geofence_status,
           late_minutes, is_late,
           checkin_geofence_id, checkin_geofence_version, checkin_geofence_outcome, checkin_geofence_evaluated_at,
           verification_status, admin_note
         ) VALUES (
           $1::uuid, $2::date, 'present', $3::uuid, $4::uuid, $5::uuid,
           $6::timestamptz, $7, $8, $9, $10,
           $11, $12,
           $13, $14, $15, $16,
           $17, $18,
           $19::uuid, $20, $21, CURRENT_TIMESTAMP,
           'pending', $22
         )
         ON CONFLICT (staff_id, attendance_date) DO UPDATE SET
           status = 'present',
           business_unit_id = COALESCE(public.staff_attendance_logs.business_unit_id, EXCLUDED.business_unit_id),
           city_id = COALESCE(public.staff_attendance_logs.city_id, EXCLUDED.city_id),
           shift_id = COALESCE(public.staff_attendance_logs.shift_id, EXCLUDED.shift_id),
           checkin_at = EXCLUDED.checkin_at,
           checkin_photo_url = COALESCE(EXCLUDED.checkin_photo_url, public.staff_attendance_logs.checkin_photo_url),
           checkin_lat = COALESCE(EXCLUDED.checkin_lat, public.staff_attendance_logs.checkin_lat),
           checkin_lng = COALESCE(EXCLUDED.checkin_lng, public.staff_attendance_logs.checkin_lng),
           checkin_accuracy_m = COALESCE(EXCLUDED.checkin_accuracy_m, public.staff_attendance_logs.checkin_accuracy_m),
           checkin_device_id = COALESCE(EXCLUDED.checkin_device_id, public.staff_attendance_logs.checkin_device_id),
           checkin_device_mismatch = public.staff_attendance_logs.checkin_device_mismatch OR EXCLUDED.checkin_device_mismatch,
           checkin_location_id = EXCLUDED.checkin_location_id,
           checkin_location_name = EXCLUDED.checkin_location_name,
           checkin_distance_m = EXCLUDED.checkin_distance_m,
           checkin_geofence_status = EXCLUDED.checkin_geofence_status,
           checkin_geofence_id = EXCLUDED.checkin_geofence_id,
           checkin_geofence_version = EXCLUDED.checkin_geofence_version,
           checkin_geofence_outcome = EXCLUDED.checkin_geofence_outcome,
           checkin_geofence_evaluated_at = EXCLUDED.checkin_geofence_evaluated_at,
           late_minutes = EXCLUDED.late_minutes,
           is_late = EXCLUDED.is_late,
           verification_status = 'pending',
           admin_note = COALESCE(EXCLUDED.admin_note, public.staff_attendance_logs.admin_note),
           updated_at = CURRENT_TIMESTAMP
         RETURNING *`,
        [
          staff.id, attendanceDate, staff.businessUnitId, staff.cityId, sched ? sched.shift_id : null,
          checkinAt, photoUrl || null,
          lat !== null && lat !== undefined ? Number(lat) : null,
          lng !== null && lng !== undefined ? Number(lng) : null,
          accuracyMeters !== null && accuracyMeters !== undefined ? Number(accuracyMeters) : null,
          cleanDeviceId, deviceMismatch,
          geofence.locationId || null, geofence.locationName || null,
          geofence.distanceMeters !== null && geofence.distanceMeters !== undefined ? Number(geofence.distanceMeters) : null,
          geofence.status || 'not_configured',
          lateMinutes, isLate,
          geofence.geofenceId || null, geofence.geofenceVersion || null, geofence.outcome || 'NOT_CONFIGURED',
          noteToStore
        ]
      );
      const record = normalizeAttendanceRow(insRes.rows[0]);
      await client.query(
        `INSERT INTO public.attendance_audit_events (
           attendance_id, staff_id, attendance_date, action, after_state, actor
         ) VALUES ($1, $2::uuid, $3::date, 'check_in', $4::jsonb, $5)`,
        [record.id, staff.id, attendanceDate, JSON.stringify({ status: record.status, checkinAt: record.checkinAt, lateMinutes, shiftConfigured }), actor]
      );
      if (conflicts.length > 0) {
        await client.query(
          `INSERT INTO public.attendance_audit_events (
             attendance_id, staff_id, attendance_date, action, after_state, actor, reason
           ) VALUES ($1, $2::uuid, $3::date, 'punch_on_leave_or_off_conflict', $4::jsonb, $5, $6)`,
          [
            record.id,
            staff.id,
            attendanceDate,
            JSON.stringify({ staffId: staff.id, attendanceDate, conflicts, checkinAt: record.checkinAt }),
            actor,
            `Punch recorded during conflicting calendar state: ${conflicts.join(', ')}`
          ]
        );
      }
      if (!shiftConfigured) {
        await client.query(
          `INSERT INTO public.attendance_audit_events (
             attendance_id, staff_id, attendance_date, action, after_state, actor, reason
           ) VALUES ($1, $2::uuid, $3::date, 'shift_unconfigured_exception', $4::jsonb, $5, $6)`,
          [
            record.id,
            staff.id,
            attendanceDate,
            JSON.stringify({ staffId: staff.id, attendanceDate }),
            actor,
            'Shift not configured for staff during check-in (OD-ATT-02)'
          ]
        );
      }
      return { ...record, rawRow: insRes.rows[0], geofence };
    });
  }

  async function checkOut({
    staffId,
    attendanceDate = operationalCalendarService.formatIstDate(),
    checkoutAt = new Date().toISOString(),
    deviceId = null,
    lat = null,
    lng = null,
    accuracyMeters = null,
    photoUrl = null,
    outsideConfirmed = false,
    preEvaluatedGeofence = null,
    actor = 'staff',
    scope = null
  }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const staffRow = await fetchStaffByIdOrCode(staffId, client);
      if (!staffRow) throw createWorkforceError('Staff member not found', 404, 'STAFF_NOT_FOUND');
      const staff = normalizeStaffRow(staffRow);
      if (scope) {
        if (scope.role === 'cleaner') {
          orgScopeService.assertPermission(scope, 'ops.attendance.self');
          if (String(scope.staffId || scope.actorId || '') !== String(staff.id)) {
            throw createWorkforceError('Cleaners can only check out for themselves', 403, 'SELF_SCOPE_DENIED');
          }
        } else {
          orgScopeService.assertPermission(scope, 'ops.attendance.manage');
          if (staff.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, staff.businessUnitId);
        }
      }

      const existingRes = await client.query(
        `SELECT * FROM public.staff_attendance_logs
         WHERE staff_id = $1::uuid AND attendance_date = $2::date
         FOR UPDATE`,
        [staff.id, attendanceDate]
      );
      const existing = existingRes.rows[0];
      if (!existing || !existing.checkin_at) {
        throw createWorkforceError('Cannot check out without a prior check-in', 409, 'CHECKIN_REQUIRED');
      }
      if (existing.checkout_at) {
        throw createWorkforceError(`Duplicate check-out prevented for ${attendanceDate}`, 409, 'DUPLICATE_CHECKOUT');
      }

      const inMs = new Date(existing.checkin_at).getTime();
      const outMs = new Date(checkoutAt).getTime();
      if (!Number.isFinite(outMs) || outMs < inMs) {
        throw createWorkforceError('Check-out time must be after check-in time', 400, 'INVALID_CHECKOUT_TIME');
      }

      const workedHours = Math.round(((outMs - inMs) / (1000 * 60 * 60)) * 100) / 100;
      const cleanDeviceId = deviceId ? String(deviceId).trim() : null;
      const deviceMismatch = Boolean(cleanDeviceId && staffRow.primary_device_id && staffRow.primary_device_id !== cleanDeviceId);

      const geofenceRepo = createGeofencePgRepo({ db });
      const geofence = preEvaluatedGeofence || await geofenceRepo.evaluateStaffAttendance({
        staffId: staff.id,
        attendanceDate,
        latitude: lat,
        longitude: lng,
        accuracyMeters,
        mode: 'checkout',
        atTime: checkoutAt
      }, client);

      if (geofence.outcome === 'OUTSIDE_GEOFENCE') {
        if (!outsideConfirmed) {
          throw createWorkforceError(geofence.message, 422, 'OUTSIDE_GEOFENCE', { geofence, requiresConfirmation: true });
        }
      } else if (geofence.shouldReject) {
        await client.query(
          `INSERT INTO public.attendance_audit_events (
             attendance_id, staff_id, attendance_date, action, after_state, actor, reason
           ) VALUES ($1, $2::uuid, $3::date, 'check_out_rejected', $4::jsonb, $5, $6)`,
          [
            existing.id,
            staff.id,
            attendanceDate,
            JSON.stringify({ outcome: geofence.outcome, status: geofence.status, geofenceId: geofence.geofenceId, distanceMeters: geofence.distanceMeters, accuracyMeters: geofence.accuracyMeters }),
            actor,
            geofence.message
          ]
        );
        throw createWorkforceError(geofence.message, geofence.httpStatus || 422, geofence.outcome, { geofence });
      }

      let earlyDepartureMinutes = 0;
      let isEarlyDeparture = false;
      let overtimeMinutes = 0;
      let status = existing.status;

      let shift = existing.shift_id
        ? (await client.query(`SELECT * FROM public.shift_definitions WHERE id = $1::uuid LIMIT 1`, [existing.shift_id])).rows[0]
        : null;
      if (!shift) {
        const resolved = await workforceScheduleResolver.resolveEffectiveShiftAssignment(client, staff.id, attendanceDate);
        if (resolved) {
          shift = {
            start_time: resolved.startTime,
            end_time: resolved.endTime,
            early_departure_minutes: resolved.earlyDepartureMinutes,
            half_day_hours: resolved.halfDayHours,
            full_day_hours: resolved.fullDayHours,
            is_overnight: resolved.isOvernight,
            break_duration_minutes: resolved.breakDurationMinutes,
          };
        }
      }
      if (shift) {
        const startMins = operationalCalendarService.parseTimeMinutes(String(shift.start_time).slice(0, 5));
        let endMins = operationalCalendarService.parseTimeMinutes(String(shift.end_time).slice(0, 5));
        if (shift.is_overnight && startMins !== null && endMins !== null && endMins <= startMins) {
          endMins += 1440;
        }
        let outMins = toIstMinutes(checkoutAt);
        if (shift.is_overnight && startMins !== null && outMins !== null && outMins < startMins) {
          outMins += 1440;
        }
        if (endMins !== null && outMins !== null && endMins - outMins > Number(shift.early_departure_minutes || 0)) {
          earlyDepartureMinutes = endMins - outMins;
          isEarlyDeparture = true;
        }
        const breakHrs = Number(shift.break_duration_minutes || 0) / 60;
        const netWorkedHours = Math.max(0, workedHours - breakHrs);
        if (netWorkedHours > Number(shift.full_day_hours || 8)) {
          overtimeMinutes = Math.round((netWorkedHours - Number(shift.full_day_hours || 8)) * 60);
        }
        if (netWorkedHours < Number(shift.half_day_hours || 4)) {
          status = 'half_day';
        }
      }

      const updRes = await client.query(
        `UPDATE public.staff_attendance_logs
         SET status = $2,
             checkout_at = $3::timestamptz,
             checkout_photo_url = COALESCE($4, checkout_photo_url),
             checkout_lat = COALESCE($5, checkout_lat),
             checkout_lng = COALESCE($6, checkout_lng),
             checkout_accuracy_m = COALESCE($7, checkout_accuracy_m),
             checkout_device_id = COALESCE($8, checkout_device_id),
             checkout_device_mismatch = $9,
             checkout_location_id = $10,
             checkout_location_name = $11,
             checkout_distance_m = $12,
             checkout_geofence_status = $13,
             checkout_outside_confirmed = $14,
             worked_hours = $15,
             overtime_minutes = $16,
             early_departure_minutes = $17,
             is_early_departure = $18,
             checkout_geofence_id = $19::uuid,
             checkout_geofence_version = $20,
             checkout_geofence_outcome = $21,
             checkout_geofence_evaluated_at = CURRENT_TIMESTAMP,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [
          existing.id, status, checkoutAt, photoUrl || null,
          lat !== null && lat !== undefined ? Number(lat) : null,
          lng !== null && lng !== undefined ? Number(lng) : null,
          accuracyMeters !== null && accuracyMeters !== undefined ? Number(accuracyMeters) : null,
          cleanDeviceId, deviceMismatch,
          geofence.locationId || null, geofence.locationName || null,
          geofence.distanceMeters !== null && geofence.distanceMeters !== undefined ? Number(geofence.distanceMeters) : null,
          geofence.status || 'not_configured',
          Boolean(outsideConfirmed),
          workedHours, overtimeMinutes, earlyDepartureMinutes, isEarlyDeparture,
          geofence.geofenceId || null, geofence.geofenceVersion || null, geofence.outcome || 'NOT_CONFIGURED'
        ]
      );
      const record = normalizeAttendanceRow(updRes.rows[0]);
      await client.query(
        `INSERT INTO public.attendance_audit_events (
           attendance_id, staff_id, attendance_date, action, before_state, after_state, actor
         ) VALUES ($1, $2::uuid, $3::date, 'check_out', $4::jsonb, $5::jsonb, $6)`,
        [
          record.id, staff.id, attendanceDate,
          JSON.stringify({ status: existing.status }),
          JSON.stringify({ status: record.status, checkoutAt: record.checkoutAt, workedHours, overtimeMinutes }),
          actor
        ]
      );
      return record;
    });
  }

  async function listAttendance({ staffId = null, businessUnitId = null, startDate = null, endDate = null, geofenceFilter = null, scope = null } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    if (scope) {
      if (scope.role === 'cleaner') {
        staffId = scope.staffId || scope.actorId;
      } else {
        orgScopeService.assertPermission(scope, 'workforce.staff.read');
      }
    }
    const params = [];
    const where = ['1=1'];
    if (staffId && String(staffId).trim().toLowerCase() !== 'all') {
      params.push(String(staffId).trim());
      where.push(`(s.id::text = $${params.length} OR UPPER(s.staff_code) = UPPER($${params.length}))`);
    }
    if (businessUnitId) {
      params.push(businessUnitId);
      where.push(`COALESCE(l.business_unit_id, s.business_unit_id) = $${params.length}::uuid`);
    }
    if (startDate) {
      params.push(startDate);
      where.push(`l.attendance_date >= $${params.length}::date`);
    }
    if (endDate) {
      params.push(endDate);
      where.push(`l.attendance_date <= $${params.length}::date`);
    }
    const normalizedFilter = String(geofenceFilter || '').trim().toLowerCase();
    if (normalizedFilter === 'inside') {
      where.push(`(l.checkin_geofence_status = 'inside' OR l.checkout_geofence_status = 'inside') AND l.checkin_geofence_status <> 'outside' AND l.checkout_geofence_status <> 'outside'`);
    } else if (normalizedFilter === 'outside') {
      where.push(`(l.checkout_geofence_status = 'outside')`);
    } else if (normalizedFilter === 'not_configured') {
      where.push(`(l.checkin_geofence_status = 'not_configured' OR l.checkout_geofence_status = 'not_configured')`);
    } else if (normalizedFilter === 'issue') {
      where.push(`(l.checkin_geofence_status IN ('location_unavailable', 'location_inaccurate', 'invalid_location', 'config_conflict') OR l.checkout_geofence_status IN ('outside', 'location_unavailable', 'location_inaccurate', 'invalid_location', 'config_conflict'))`);
    } else if (normalizedFilter === 'device_mismatch') {
      where.push(`(l.checkin_device_mismatch = TRUE OR l.checkout_device_mismatch = TRUE)`);
    } else if (normalizedFilter === 'missing_punch' || normalizedFilter === 'missing_checkout') {
      where.push(`(l.checkin_at IS NOT NULL AND l.checkout_at IS NULL)`);
    }
    if (scope && scope.role !== 'cleaner') {
      if (!appendOrgScopeFilter(scope, where, params, {
        buExpr: 'COALESCE(l.business_unit_id, s.business_unit_id)',
        cityExpr: 'COALESCE(l.city_id, s.city_id)',
        zoneExpr: 's.zone_id'
      })) return [];
    }

    const res = await runner.query(
      `SELECT l.*,
              s.staff_code AS staff_code,
              s.name AS staff_name,
              s.designation_id AS staff_designation_id,
              s.photo_url AS staff_photo_url,
              c.name AS city_name,
              z.name AS zone_name,
              sd.name AS shift_name,
              sd.start_time AS shift_start_time,
              sd.end_time AS shift_end_time
       FROM public.staff_attendance_logs l
       JOIN public.staff s ON s.id = l.staff_id
       LEFT JOIN public.cities c ON c.id = COALESCE(l.city_id, s.city_id)
       LEFT JOIN public.zones z ON z.id = s.zone_id
       LEFT JOIN public.shift_definitions sd ON sd.id = l.shift_id
       WHERE ${where.join(' AND ')}
       ORDER BY l.attendance_date DESC, s.name ASC, l.created_at DESC`,
      params
    );
    return res.rows.map(normalizeAttendanceRow);
  }

  async function listShifts({ scope = null, businessUnitId = null, cityId = null, includeInactive = false } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    if (scope) {
      try {
        orgScopeService.assertPermission(scope, 'ops.attendance.manage');
      } catch (_) {
        orgScopeService.assertPermission(scope, 'workforce.staff.read');
      }
    }
    const params = [];
    const where = includeInactive ? ['1=1'] : ['s.is_active = TRUE'];
    if (businessUnitId) {
      params.push(businessUnitId);
      where.push(`s.business_unit_id = $${params.length}::uuid`);
    }
    if (cityId) {
      params.push(cityId);
      where.push(`s.city_id = $${params.length}::uuid`);
    }
    if (scope && !scope.isSuperadmin) {
      if (Array.isArray(scope.businessUnitIds) && scope.businessUnitIds.length > 0) {
        params.push(scope.businessUnitIds);
        where.push(`s.business_unit_id = ANY($${params.length}::uuid[])`);
      } else {
        return [];
      }
      if (scope.role === 'city_manager' && Array.isArray(scope.cityIds) && scope.cityIds.length > 0) {
        params.push(scope.cityIds);
        where.push(`(s.city_id IS NULL OR s.city_id = ANY($${params.length}::uuid[]))`);
      }
    }

    const res = await runner.query(
      `SELECT s.*,
              bu.name AS business_unit_name,
              c.name AS city_name
       FROM public.shift_definitions s
       LEFT JOIN public.business_units bu ON bu.id = s.business_unit_id
       LEFT JOIN public.cities c ON c.id = s.city_id
       WHERE ${where.join(' AND ')}
       ORDER BY s.is_active DESC, s.code ASC`,
      params
    );

    return (res.rows || []).map((r) => ({
      id: r.id,
      businessUnitId: r.business_unit_id,
      businessUnitName: r.business_unit_name || '',
      cityId: r.city_id,
      cityName: r.city_name || '',
      code: r.code,
      name: r.name,
      startTime: String(r.start_time || '').slice(0, 5),
      endTime: String(r.end_time || '').slice(0, 5),
      breakDurationMinutes: Number(r.break_duration_minutes || 0),
      graceLateMinutes: Number(r.grace_late_minutes || 0),
      earlyDepartureMinutes: Number(r.early_departure_minutes || 0),
      halfDayHours: Number(r.half_day_hours || 4),
      fullDayHours: Number(r.full_day_hours || 8),
      isOvernight: Boolean(r.is_overnight),
      timezone: r.timezone || operationalCalendarService.DEFAULT_TIMEZONE,
      isActive: Boolean(r.is_active),
      updatedAt: r.updated_at || null,
      updatedBy: r.updated_by || null,
      createdAt: r.created_at || null
    }));
  }

  async function createShift({
    businessUnitId,
    cityId = null,
    code,
    name,
    startTime = '06:00',
    endTime = '14:00',
    breakDurationMinutes = 0,
    graceLateMinutes = 15,
    earlyDepartureMinutes = 15,
    halfDayHours = 4,
    fullDayHours = 8,
    isOvernight = false,
    timezone = operationalCalendarService.DEFAULT_TIMEZONE,
    actor = 'admin',
    scope = null
  }, client = null) {
    const runner = client || db;
    await assertReady(runner);
    if (scope) {
      orgScopeService.assertPermission(scope, 'ops.attendance.manage');
      orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
      if (cityId) orgScopeService.assertCityAccess(scope, cityId, businessUnitId);
    }
    const cleanCode = String(code || '').trim().toUpperCase();
    if (!cleanCode) throw createWorkforceError('Shift code is required', 400, 'SHIFT_CODE_REQUIRED');

    const res = await runner.query(
      `INSERT INTO public.shift_definitions (
         business_unit_id, city_id, code, name, start_time, end_time,
         break_duration_minutes, grace_late_minutes, early_departure_minutes,
         half_day_hours, full_day_hours, is_overnight, timezone, updated_by
       ) VALUES ($1::uuid, $2::uuid, $3, $4, $5::time, $6::time, $7, $8, $9, $10, $11, $12, $13, $14)
       RETURNING *`,
      [
        businessUnitId, cityId || null, cleanCode, String(name || cleanCode).trim(),
        startTime, endTime, Number(breakDurationMinutes || 0),
        Number(graceLateMinutes || 0), Number(earlyDepartureMinutes || 0),
        Number(halfDayHours || 4), Number(fullDayHours || 8), Boolean(isOvernight),
        timezone, actor
      ]
    );
    const r = res.rows[0];
    return {
      id: r.id,
      businessUnitId: r.business_unit_id,
      cityId: r.city_id,
      code: r.code,
      name: r.name,
      startTime: String(r.start_time).slice(0, 5),
      endTime: String(r.end_time).slice(0, 5),
      breakDurationMinutes: Number(r.break_duration_minutes || 0),
      graceLateMinutes: Number(r.grace_late_minutes),
      earlyDepartureMinutes: Number(r.early_departure_minutes),
      halfDayHours: Number(r.half_day_hours),
      fullDayHours: Number(r.full_day_hours),
      isOvernight: Boolean(r.is_overnight),
      timezone: r.timezone,
      isActive: Boolean(r.is_active)
    };
  }

  async function updateShift({
    shiftId,
    name,
    startTime,
    endTime,
    breakDurationMinutes,
    graceLateMinutes,
    earlyDepartureMinutes,
    halfDayHours,
    fullDayHours,
    isOvernight,
    isActive,
    actor = 'admin',
    scope = null,
  }, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const curRes = await runner.query(`SELECT * FROM public.shift_definitions WHERE id = $1::uuid LIMIT 1`, [shiftId]);
    const cur = curRes.rows[0];
    if (!cur) throw createWorkforceError('Shift definition not found', 404, 'SHIFT_NOT_FOUND');
    if (scope) {
      orgScopeService.assertPermission(scope, 'ops.attendance.manage');
      orgScopeService.assertBusinessUnitAccess(scope, cur.business_unit_id);
      if (cur.city_id) orgScopeService.assertCityAccess(scope, cur.city_id, cur.business_unit_id);
    }
    const upd = await runner.query(
      `UPDATE public.shift_definitions
       SET name = COALESCE($2, name),
           start_time = COALESCE($3::time, start_time),
           end_time = COALESCE($4::time, end_time),
           break_duration_minutes = COALESCE($5, break_duration_minutes),
           grace_late_minutes = COALESCE($6, grace_late_minutes),
           early_departure_minutes = COALESCE($7, early_departure_minutes),
           half_day_hours = COALESCE($8, half_day_hours),
           full_day_hours = COALESCE($9, full_day_hours),
           is_overnight = COALESCE($10, is_overnight),
           is_active = COALESCE($11, is_active),
           updated_at = CURRENT_TIMESTAMP,
           updated_by = $12
       WHERE id = $1::uuid
       RETURNING *`,
      [
        shiftId,
        name !== undefined ? String(name).trim() : null,
        startTime !== undefined ? startTime : null,
        endTime !== undefined ? endTime : null,
        breakDurationMinutes !== undefined ? Number(breakDurationMinutes) : null,
        graceLateMinutes !== undefined ? Number(graceLateMinutes) : null,
        earlyDepartureMinutes !== undefined ? Number(earlyDepartureMinutes) : null,
        halfDayHours !== undefined ? Number(halfDayHours) : null,
        fullDayHours !== undefined ? Number(fullDayHours) : null,
        isOvernight !== undefined ? Boolean(isOvernight) : null,
        isActive !== undefined ? Boolean(isActive) : null,
        actor,
      ]
    );
    const r = upd.rows[0];
    return {
      id: r.id,
      businessUnitId: r.business_unit_id,
      cityId: r.city_id,
      code: r.code,
      name: r.name,
      startTime: String(r.start_time).slice(0, 5),
      endTime: String(r.end_time).slice(0, 5),
      breakDurationMinutes: Number(r.break_duration_minutes || 0),
      graceLateMinutes: Number(r.grace_late_minutes),
      earlyDepartureMinutes: Number(r.early_departure_minutes),
      halfDayHours: Number(r.half_day_hours),
      fullDayHours: Number(r.full_day_hours),
      isOvernight: Boolean(r.is_overnight),
      timezone: r.timezone,
      isActive: Boolean(r.is_active),
    };
  }

  async function listStaffShiftAssignments({ staffId = null, businessUnitId = null, includeInactive = false, scope = null } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const params = [];
    const where = [];
    if (!includeInactive) where.push('a.is_active = TRUE');
    if (staffId) {
      const st = await fetchStaffByIdOrCode(staffId, runner);
      if (!st) return [];
      params.push(st.id);
      where.push(`a.staff_id = $${params.length}::uuid`);
    }
    if (businessUnitId) {
      params.push(businessUnitId);
      where.push(`s.business_unit_id = $${params.length}::uuid`);
    }
    if (scope && !scope.isSuperadmin) {
      const buIds = Array.from(scope.businessUnitIds || []);
      if (buIds.length === 0) return [];
      params.push(buIds);
      where.push(`s.business_unit_id = ANY($${params.length}::uuid[])`);
      if (scope.role === 'city_manager') {
        const cityIds = Array.from(scope.cityIds || []);
        if (cityIds.length === 0) return [];
        params.push(cityIds);
        where.push(`s.city_id = ANY($${params.length}::uuid[])`);
      }
      if (scope.role === 'supervisor') {
        const zoneIds = Array.from(scope.zoneIds || []);
        if (zoneIds.length === 0) return [];
        params.push(zoneIds);
        where.push(`s.zone_id = ANY($${params.length}::uuid[])`);
      }
    }
    const res = await runner.query(
      `SELECT a.*, s.name AS staff_name, s.staff_code, s.business_unit_id,
              sd.code AS shift_code, sd.name AS shift_name, sd.start_time, sd.end_time,
              sd.break_duration_minutes, sd.is_overnight, sd.grace_late_minutes, sd.early_departure_minutes
       FROM public.staff_shift_assignments a
       JOIN public.staff s ON s.id = a.staff_id
       JOIN public.shift_definitions sd ON sd.id = a.shift_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY a.is_active DESC, a.effective_from DESC, a.created_at DESC
       LIMIT 300`,
      params
    );
    return res.rows.map((r) => ({
      id: r.id,
      staffId: r.staff_id,
      staffCode: r.staff_code,
      staffName: r.staff_name,
      shiftId: r.shift_id,
      shiftCode: r.shift_code,
      shiftName: r.shift_name,
      startTime: String(r.start_time).slice(0, 5),
      endTime: String(r.end_time).slice(0, 5),
      breakDurationMinutes: Number(r.break_duration_minutes || 0),
      isOvernight: Boolean(r.is_overnight),
      assignmentType: r.assignment_type,
      effectiveFrom: formatPgDateOnly(r.effective_from),
      effectiveTo: formatPgDateOnly(r.effective_to),
      reason: r.reason || null,
      isActive: Boolean(r.is_active),
      createdBy: r.created_by,
      createdAt: r.created_at,
    }));
  }

  async function assignStaffShift({
    staffId,
    shiftId,
    assignmentType = 'permanent',
    effectiveFrom,
    effectiveTo = null,
    reason = null,
    actor = 'admin',
    scope = null,
  }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const stRow = await fetchStaffByIdOrCode(staffId, client);
      if (!stRow) throw createWorkforceError('Staff member not found', 404, 'STAFF_NOT_FOUND');
      const staff = normalizeStaffRow(stRow);
      if (scope) {
        orgScopeService.assertPermission(scope, 'ops.attendance.manage');
        if (staff.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, staff.businessUnitId);
        if (scope.role === 'city_manager' && staff.cityId) orgScopeService.assertCityAccess(scope, staff.cityId, staff.businessUnitId);
      }
      if (!['permanent', 'temporary'].includes(assignmentType)) {
        throw createWorkforceError('assignmentType must be permanent or temporary', 400, 'VALIDATION_ERROR');
      }
      if (!effectiveFrom || !/^\d{4}-\d{2}-\d{2}$/.test(String(effectiveFrom).slice(0, 10))) {
        throw createWorkforceError('Valid effectiveFrom (YYYY-MM-DD) is required', 400, 'VALIDATION_ERROR');
      }
      const effFrom = String(effectiveFrom).slice(0, 10);
      const effTo = effectiveTo ? String(effectiveTo).slice(0, 10) : null;
      if (effTo && effTo < effFrom) {
        throw createWorkforceError('effectiveTo must be on or after effectiveFrom', 400, 'VALIDATION_ERROR');
      }
      if (assignmentType === 'temporary' && !effTo) {
        throw createWorkforceError('Temporary shift assignments require an effectiveTo date', 400, 'VALIDATION_ERROR');
      }
      const shiftRes = await client.query(`SELECT * FROM public.shift_definitions WHERE id = $1::uuid AND is_active = TRUE LIMIT 1`, [shiftId]);
      if (!shiftRes.rows[0]) throw createWorkforceError('Active shift definition not found', 404, 'SHIFT_NOT_FOUND');
      if (staff.businessUnitId) {
        await client.query(`SELECT id FROM public.business_units WHERE id = $1::uuid FOR SHARE`, [String(staff.businessUnitId)]);
      }

      // Check overlapping active assignments of same type
      const overlapRes = await client.query(
        `SELECT * FROM public.staff_shift_assignments
         WHERE staff_id = $1::uuid
           AND is_active = TRUE
           AND assignment_type = $2
           AND ($4::date IS NULL OR effective_from <= $4::date)
           AND (effective_to IS NULL OR effective_to >= $3::date)`,
        [staff.id, assignmentType, effFrom, effTo]
      );
      for (const ov of overlapRes.rows) {
        const ovFrom = formatPgDateOnly(ov.effective_from);
        if (assignmentType === 'permanent' && !ov.effective_to && ovFrom < effFrom) {
          const dayBefore = operationalCalendarService.addDaysIst(effFrom, -1);
          await client.query(
            `UPDATE public.staff_shift_assignments SET effective_to = $2::date, updated_at = CURRENT_TIMESTAMP WHERE id = $1::uuid`,
            [ov.id, dayBefore]
          );
          await client.query(
            `INSERT INTO public.staff_shift_assignment_audit (
               assignment_id, staff_id, shift_id, action, assignment_type, effective_from, effective_to, reason, actor, before_state, after_state
             ) VALUES ($1::uuid, $2::uuid, $3::uuid, 'superseded', $4, $5::date, $6::date, $7, $8, $9::jsonb, $10::jsonb)`,
            [ov.id, staff.id, ov.shift_id, ov.assignment_type, ovFrom, dayBefore, reason || 'Superseded by newer permanent shift', actor, JSON.stringify(ov), JSON.stringify({ ...ov, effective_to: dayBefore })]
          );
        } else {
          throw createWorkforceError(
            `Overlapping ${assignmentType} shift assignment already exists (${ovFrom} → ${formatPgDateOnly(ov.effective_to) || 'Open'})`,
            409,
            'SHIFT_ASSIGNMENT_CONFLICT'
          );
        }
      }

      const ins = await client.query(
        `INSERT INTO public.staff_shift_assignments (
           staff_id, shift_id, assignment_type, effective_from, effective_to, reason, is_active, created_by
         ) VALUES ($1::uuid, $2::uuid, $3, $4::date, $5::date, $6, TRUE, $7)
         RETURNING *`,
        [staff.id, shiftId, assignmentType, effFrom, effTo, reason || null, actor]
      );
      const created = ins.rows[0];
      await client.query(
        `INSERT INTO public.staff_shift_assignment_audit (
           assignment_id, staff_id, shift_id, action, assignment_type, effective_from, effective_to, reason, actor, after_state
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, 'created', $4, $5::date, $6::date, $7, $8, $9::jsonb)`,
        [created.id, staff.id, shiftId, assignmentType, effFrom, effTo, reason || null, actor, JSON.stringify(created)]
      );
      return created;
    });
  }

  async function deactivateShiftAssignment({ assignmentId, reason = 'Deactivated by admin', actor = 'admin', scope = null }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const curRes = await client.query(
        `SELECT a.*, s.business_unit_id, s.city_id
         FROM public.staff_shift_assignments a
         JOIN public.staff s ON s.id = a.staff_id
         WHERE a.id = $1::uuid LIMIT 1`,
        [assignmentId]
      );
      const cur = curRes.rows[0];
      if (!cur) throw createWorkforceError('Shift assignment not found', 404, 'NOT_FOUND');
      if (scope) {
        orgScopeService.assertPermission(scope, 'ops.attendance.manage');
        if (cur.business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, cur.business_unit_id);
      }
      const upd = await client.query(
        `UPDATE public.staff_shift_assignments SET is_active = FALSE, updated_at = CURRENT_TIMESTAMP WHERE id = $1::uuid RETURNING *`,
        [assignmentId]
      );
      await client.query(
        `INSERT INTO public.staff_shift_assignment_audit (
           assignment_id, staff_id, shift_id, action, assignment_type, effective_from, effective_to, reason, actor, before_state, after_state
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, 'deactivated', $4, $5::date, $6::date, $7, $8, $9::jsonb, $10::jsonb)`,
        [cur.id, cur.staff_id, cur.shift_id, cur.assignment_type, cur.effective_from, cur.effective_to, reason, actor, JSON.stringify(cur), JSON.stringify(upd.rows[0])]
      );
      return upd.rows[0];
    });
  }

  async function listShiftAssignmentAudit({ staffId = null, scope = null } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const params = [];
    const where = [];
    if (staffId) {
      const st = await fetchStaffByIdOrCode(staffId, runner);
      if (!st) return [];
      params.push(st.id);
      where.push(`au.staff_id = $${params.length}::uuid`);
    }
    if (scope && !scope.isSuperadmin) {
      const buIds = Array.from(scope.businessUnitIds || []);
      if (buIds.length === 0) return [];
      params.push(buIds);
      where.push(`s.business_unit_id = ANY($${params.length}::uuid[])`);
    }
    const res = await runner.query(
      `SELECT au.*, s.staff_code, s.name AS staff_name, sd.code AS shift_code, sd.name AS shift_name
       FROM public.staff_shift_assignment_audit au
       JOIN public.staff s ON s.id = au.staff_id
       JOIN public.shift_definitions sd ON sd.id = au.shift_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY au.created_at DESC
       LIMIT 200`,
      params
    );
    return res.rows;
  }

  async function verifyAttendance({ staffId, attendanceDate, decision = 'verified', reason = null, actor = 'supervisor', scope = null }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const staffRow = await fetchStaffByIdOrCode(staffId, client);
      if (!staffRow) throw createWorkforceError('Staff member not found', 404, 'STAFF_NOT_FOUND');
      const staff = normalizeStaffRow(staffRow);
      if (scope) {
        orgScopeService.assertPermission(scope, 'workforce.attendance.verify');
        if (staff.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, staff.businessUnitId);
        if (scope.role === 'city_manager' && staff.cityId) orgScopeService.assertCityAccess(scope, staff.cityId, staff.businessUnitId);
        if (scope.role === 'supervisor' && staff.zoneId) orgScopeService.assertZoneAccess(scope, staff.zoneId);
      }
      if (!['verified', 'rejected'].includes(decision)) {
        throw createWorkforceError('Verification decision must be verified or rejected', 400, 'INVALID_VERIFICATION_DECISION');
      }

      const existingRes = await client.query(
        `SELECT * FROM public.staff_attendance_logs
         WHERE staff_id = $1::uuid AND attendance_date = $2::date
         FOR UPDATE`,
        [staff.id, attendanceDate]
      );
      const existing = existingRes.rows[0];
      if (!existing) throw createWorkforceError('Attendance record not found', 404, 'ATTENDANCE_NOT_FOUND');
      if (existing.business_unit_id) {
        await client.query(`SELECT id FROM public.business_units WHERE id = $1::uuid FOR SHARE`, [String(existing.business_unit_id)]);
      }

      const dbVerificationStatus = decision === 'verified' ? 'verified' : 'rejected';
      const cleanReason = reason ? String(reason).trim() : null;
      if (decision === 'rejected' && !cleanReason) {
        throw createWorkforceError('Rejection reason is required', 400, 'REJECTION_REASON_REQUIRED');
      }
      const updRes = await client.query(
        `UPDATE public.staff_attendance_logs
         SET verification_status = $2,
             verified_by = $3,
             verified_at = CURRENT_TIMESTAMP,
             admin_note = COALESCE($4, admin_note),
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [existing.id, dbVerificationStatus, actor, cleanReason]
      );
      const record = normalizeAttendanceRow(updRes.rows[0]);
      await client.query(
        `INSERT INTO public.attendance_audit_events (
           attendance_id, staff_id, attendance_date, action, before_state, after_state, actor, reason
         ) VALUES ($1, $2::uuid, $3::date, $4, $5::jsonb, $6::jsonb, $7, $8)`,
        [
          record.id, staff.id, attendanceDate,
          decision === 'verified' ? 'supervisor_verified' : 'supervisor_rejected',
          JSON.stringify({ verificationStatus: existing.verification_status }),
          JSON.stringify({ verificationStatus: dbVerificationStatus }),
          actor,
          cleanReason
        ]
      );
      return record;
    });
  }

  async function overrideAttendance({ staffId, attendanceDate, newStatus, workedHours = null, reason, actor = 'admin', scope = null }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const staffRow = await fetchStaffByIdOrCode(staffId, client);
      if (!staffRow) throw createWorkforceError('Staff member not found', 404, 'STAFF_NOT_FOUND');
      const staff = normalizeStaffRow(staffRow);
      if (scope) {
        orgScopeService.assertPermission(scope, 'workforce.attendance.override');
        if (staff.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, staff.businessUnitId);
        if (scope.role === 'city_manager' && staff.cityId) orgScopeService.assertCityAccess(scope, staff.cityId, staff.businessUnitId);
      }
      if (!ALL_ATTENDANCE_STATUSES.includes(newStatus)) {
        throw createWorkforceError(`Invalid attendance status: ${newStatus}`, 400, 'INVALID_STATUS');
      }
      if (!reason || !String(reason).trim()) {
        throw createWorkforceError('Reason is required for admin attendance override', 400, 'OVERRIDE_REASON_REQUIRED');
      }
      if (staff.businessUnitId) {
        await client.query(`SELECT id FROM public.business_units WHERE id = $1::uuid FOR SHARE`, [String(staff.businessUnitId)]);
      }

      const existingRes = await client.query(
        `SELECT * FROM public.staff_attendance_logs
         WHERE staff_id = $1::uuid AND attendance_date = $2::date
         FOR UPDATE`,
        [staff.id, attendanceDate]
      );
      const existing = existingRes.rows[0] || null;
      const dbStatus = mapToAttendanceLogStatus(newStatus);
      const nextWorkedHours = workedHours !== null && workedHours !== undefined
        ? Number(workedHours)
        : (existing ? Number(existing.worked_hours || 0) : 0);

      const upsertRes = await client.query(
        `INSERT INTO public.staff_attendance_logs (
           staff_id, attendance_date, status, business_unit_id, city_id,
           worked_hours, verification_status, verified_by, verified_at, admin_note, updated_by
         ) VALUES (
           $1::uuid, $2::date, $3, $4::uuid, $5::uuid,
           $6, 'overridden', $7::text, CURRENT_TIMESTAMP, $8, $7::text
         )
         ON CONFLICT (staff_id, attendance_date) DO UPDATE SET
           status = EXCLUDED.status,
           worked_hours = EXCLUDED.worked_hours,
           verification_status = 'overridden',
           verified_by = EXCLUDED.verified_by,
           verified_at = CURRENT_TIMESTAMP,
           admin_note = EXCLUDED.admin_note,
           updated_by = EXCLUDED.updated_by,
           updated_at = CURRENT_TIMESTAMP
         RETURNING *`,
        [staff.id, attendanceDate, dbStatus, staff.businessUnitId, staff.cityId, nextWorkedHours, actor, String(reason).trim()]
      );
      const record = normalizeAttendanceRow(upsertRes.rows[0]);
      await client.query(
        `INSERT INTO public.attendance_audit_events (
           attendance_id, staff_id, attendance_date, action, before_state, after_state, actor, reason
         ) VALUES ($1, $2::uuid, $3::date, 'admin_override', $4::jsonb, $5::jsonb, $6, $7)`,
        [
          record.id, staff.id, attendanceDate,
          existing ? JSON.stringify(normalizeAttendanceRow(existing)) : null,
          JSON.stringify({ ...record, requestedStatus: newStatus }),
          actor,
          String(reason).trim()
        ]
      );
      return record;
    });
  }

  async function revertAttendanceOverride({ staffId = null, attendanceDate = null, attendanceId = null, reason, actor = 'admin', scope = null }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      if (!reason || !String(reason).trim()) {
        throw createWorkforceError('Reason is required to revert an attendance override', 400, 'OVERRIDE_REVERT_REASON_REQUIRED');
      }

      let existingRes;
      if (attendanceId !== null && attendanceId !== undefined && String(attendanceId).trim() !== '') {
        const numericId = Number(attendanceId);
        if (!Number.isInteger(numericId) || numericId <= 0) {
          throw createWorkforceError('Valid attendanceId is required', 400, 'INVALID_ATTENDANCE_ID');
        }
        existingRes = await client.query(
          `SELECT * FROM public.staff_attendance_logs WHERE id = $1 FOR UPDATE`,
          [numericId]
        );
      } else {
        const staffRowPre = await fetchStaffByIdOrCode(staffId, client);
        if (!staffRowPre) throw createWorkforceError('Staff member not found', 404, 'STAFF_NOT_FOUND');
        existingRes = await client.query(
          `SELECT * FROM public.staff_attendance_logs WHERE staff_id = $1::uuid AND attendance_date = $2::date FOR UPDATE`,
          [staffRowPre.id, attendanceDate]
        );
      }

      const existing = existingRes.rows[0];
      if (!existing) {
        throw createWorkforceError('Attendance record not found', 404, 'ATTENDANCE_NOT_FOUND');
      }

      const staffRow = await fetchStaffByIdOrCode(existing.staff_id, client);
      if (!staffRow) throw createWorkforceError('Staff member not found', 404, 'STAFF_NOT_FOUND');
      const staff = normalizeStaffRow(staffRow);

      if (scope) {
        orgScopeService.assertPermission(scope, 'workforce.attendance.override');
        if (staff.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, staff.businessUnitId);
        if (scope.role === 'city_manager' && staff.cityId) orgScopeService.assertCityAccess(scope, staff.cityId, staff.businessUnitId);
      }

      if (existing.verification_status !== 'overridden') {
        throw createWorkforceError(
          `Cannot revert attendance in verification_status '${existing.verification_status}' (expected 'overridden')`,
          409,
          'NOT_OVERRIDDEN'
        );
      }

      const cleanReason = String(reason).trim();
      const updRes = await client.query(
        `UPDATE public.staff_attendance_logs
         SET verification_status = 'pending',
             verified_by = NULL,
             verified_at = NULL,
             admin_note = $2,
             updated_by = $3::text,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [existing.id, cleanReason, actor]
      );
      const record = normalizeAttendanceRow(updRes.rows[0]);
      await client.query(
        `INSERT INTO public.attendance_audit_events (
           attendance_id, staff_id, attendance_date, action, before_state, after_state, actor, reason
         ) VALUES ($1, $2::uuid, $3::date, 'override_reverted_to_pending', $4::jsonb, $5::jsonb, $6, $7)`,
        [
          record.id,
          staff.id,
          record.attendanceDate,
          JSON.stringify(normalizeAttendanceRow(existing)),
          JSON.stringify(record),
          actor,
          cleanReason,
        ]
      );
      return record;
    });
  }

  // Training sessions persisted in staff_employment_audit_events (append-only 056 table)
  async function listTrainingSessions({ staffId = null, businessUnitId = null, scope = null } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    if (scope) {
      orgScopeService.assertPermission(scope, 'ops.attendance.manage');
      if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    }
    const params = [];
    const where = [`e.event_type IN ('training_session_planned', 'training_session_cancelled')`];
    if (staffId) {
      params.push(staffId);
      where.push(`e.staff_id = $${params.length}::uuid`);
    }
    if (businessUnitId) {
      params.push(businessUnitId);
      where.push(`s.business_unit_id = $${params.length}::uuid`);
    }
    if (!appendOrgScopeFilter(scope, where, params, { buExpr: 's.business_unit_id', cityExpr: 's.city_id', zoneExpr: 's.zone_id' })) return [];

    const res = await runner.query(
      `SELECT e.id, e.staff_id, e.event_type, e.before_state, e.after_state, e.actor, e.reason, e.created_at
       FROM public.staff_employment_audit_events e
       JOIN public.staff s ON s.id = e.staff_id
       WHERE ${where.join(' AND ')}
       ORDER BY e.created_at ASC`,
      params
    );

    const sessions = new Map();
    for (const row of res.rows) {
      if (row.event_type === 'training_session_planned' && row.after_state) {
        const st = row.after_state;
        sessions.set(st.id || row.id, { ...st, id: st.id || row.id });
      } else if (row.event_type === 'training_session_cancelled' && row.before_state && row.before_state.sessionId) {
        const target = sessions.get(row.before_state.sessionId);
        if (target && row.after_state) {
          sessions.set(row.before_state.sessionId, { ...target, ...row.after_state });
        }
      }
    }
    return Array.from(sessions.values());
  }

  async function createTrainingSession({ staffId, plannedDays, startDate, endDate = null, title = 'Field Training', actor = 'admin', scope = null }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const staffRow = await fetchStaffByIdOrCode(staffId, client);
      if (!staffRow) throw createWorkforceError('Staff member not found', 404, 'STAFF_NOT_FOUND');
      const staff = normalizeStaffRow(staffRow);
      if (scope) {
        orgScopeService.assertPermission(scope, 'ops.attendance.manage');
        if (staff.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, staff.businessUnitId);
      }
      const days = Number(plannedDays);
      if (!Number.isInteger(days) || days <= 0) {
        throw createWorkforceError('plannedDays must be a positive integer', 400, 'INVALID_PLANNED_DAYS');
      }
      if (!startDate) throw createWorkforceError('startDate is required', 400, 'INVALID_TRAINING_DATES');
      if (endDate && endDate < startDate) throw createWorkforceError('endDate must be >= startDate', 400, 'INVALID_TRAINING_DATES');

      const resolvedEnd = endDate || operationalCalendarService.addDaysIst(startDate, days - 1);
      const sessionPayload = {
        staffId: staff.id,
        businessUnitId: staff.businessUnitId,
        cityId: staff.cityId,
        title: String(title || 'Field Training').trim(),
        plannedDays: days,
        startDate,
        endDate: resolvedEnd,
        status: 'planned',
        createdBy: actor
      };
      const ins = await client.query(
        `INSERT INTO public.staff_employment_audit_events (
           staff_id, event_type, after_state, actor, reason
         ) VALUES ($1::uuid, 'training_session_planned', $2::jsonb, $3, $4)
         RETURNING id, created_at`,
        [staff.id, JSON.stringify(sessionPayload), actor, sessionPayload.title]
      );
      return {
        id: ins.rows[0].id,
        ...sessionPayload,
        createdAt: ins.rows[0].created_at
      };
    });
  }

  async function cancelTrainingSession({ sessionId, reason = null, actor = 'admin', scope = null }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const findRes = await client.query(
        `SELECT e.id, e.staff_id, e.after_state, s.business_unit_id
         FROM public.staff_employment_audit_events e
         JOIN public.staff s ON s.id = e.staff_id
         WHERE e.id = $1::uuid AND e.event_type = 'training_session_planned'
         LIMIT 1`,
        [sessionId]
      );
      const row = findRes.rows[0];
      if (!row) throw createWorkforceError('Training session not found', 404, 'TRAINING_SESSION_NOT_FOUND');
      if (scope) {
        orgScopeService.assertPermission(scope, 'ops.attendance.manage');
        if (row.business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, row.business_unit_id);
      }
      const cancelState = {
        status: 'cancelled',
        cancelledBy: actor,
        cancelledAt: new Date().toISOString(),
        cancelReason: reason || null
      };
      await client.query(
        `INSERT INTO public.staff_employment_audit_events (
           staff_id, event_type, before_state, after_state, actor, reason
         ) VALUES ($1::uuid, 'training_session_cancelled', $2::jsonb, $3::jsonb, $4, $5)`,
        [row.staff_id, JSON.stringify({ sessionId }), JSON.stringify(cancelState), actor, reason || null]
      );
      return {
        id: row.id,
        ...(row.after_state || {}),
        ...cancelState
      };
    });
  }

  async function listLeaveRequests({
    businessUnitId = null,
    cityId = null,
    status = null,
    staffId = null,
    limit = 100,
    offset = 0,
    scope = null
  } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);

    if (scope) {
      if (scope.role === 'cleaner') {
        staffId = scope.staffId || scope.actorId;
      } else {
        orgScopeService.assertPermission(scope, 'workforce.staff.read');
        if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
        if (cityId) orgScopeService.assertCityAccess(scope, cityId, businessUnitId || null);
      }
    }

    const params = [];
    const where = ['1=1'];
    if (staffId) {
      params.push(staffId);
      where.push(`lr.staff_id = $${params.length}::uuid`);
    }
    if (businessUnitId) {
      params.push(businessUnitId);
      where.push(`COALESCE(lr.business_unit_id, s.business_unit_id) = $${params.length}::uuid`);
    }
    if (cityId) {
      params.push(cityId);
      where.push(`COALESCE(lr.city_id, s.city_id) = $${params.length}::uuid`);
    }
    if (status) {
      params.push(String(status).toLowerCase().trim());
      where.push(`lr.status = $${params.length}`);
    }

    if (scope && !scope.isSuperadmin && scope.role !== 'cleaner') {
      if (scope.businessUnitIds && scope.businessUnitIds.size > 0) {
        params.push(Array.from(scope.businessUnitIds));
        where.push(`COALESCE(lr.business_unit_id, s.business_unit_id) = ANY($${params.length}::uuid[])`);
      }
      if ((scope.role === 'city_manager' || scope.role === 'supervisor') && scope.cityIds && scope.cityIds.size > 0) {
        params.push(Array.from(scope.cityIds));
        where.push(`COALESCE(lr.city_id, s.city_id) = ANY($${params.length}::uuid[])`);
      }
      if (scope.role === 'supervisor' && scope.zoneIds && scope.zoneIds.size > 0) {
        params.push(Array.from(scope.zoneIds));
        where.push(`s.zone_id = ANY($${params.length}::uuid[])`);
      }
    }

    const safeLimit = Math.min(Math.max(Number(limit || 100), 1), 500);
    const safeOffset = Math.max(Number(offset || 0), 0);
    const listParams = [...params, safeLimit, safeOffset];

    const res = await runner.query(
      `SELECT lr.*, s.name AS staff_name, s.staff_code, s.zone_id
       FROM public.leave_requests lr
       JOIN public.staff s ON s.id = lr.staff_id
       WHERE ${where.join(' AND ')}
       ORDER BY lr.created_at DESC
       LIMIT $${listParams.length - 1} OFFSET $${listParams.length}`,
      listParams
    );

    const leaveRequests = res.rows.map((r) => ({
      id: r.id,
      staffId: r.staff_id,
      staffName: r.staff_name,
      staffCode: r.staff_code,
      businessUnitId: r.business_unit_id,
      cityId: r.city_id,
      zoneId: r.zone_id || null,
      leaveTypeCode: r.leave_type_code,
      startDate: String(r.start_date).slice(0, 10),
      endDate: String(r.end_date).slice(0, 10),
      daysCount: Number(r.days_count),
      reason: r.reason,
      status: r.status,
      reviewedBy: r.reviewed_by,
      reviewedAt: r.reviewed_at,
      reviewNote: r.review_note,
      createdAt: r.created_at
    }));

    return { leaveRequests, total: leaveRequests.length, limit: safeLimit, offset: safeOffset };
  }

  async function requestLeave({ staffId, leaveTypeCode = 'casual', startDate, endDate, reason, actor = 'staff', scope = null }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const staffRow = await fetchStaffByIdOrCode(staffId, client);
      if (!staffRow) throw createWorkforceError('Staff member not found', 404, 'STAFF_NOT_FOUND');
      const staff = normalizeStaffRow(staffRow);
      if (scope) {
        if (scope.role === 'cleaner') {
          orgScopeService.assertPermission(scope, 'workforce.leave.request');
          if (String(scope.staffId || scope.actorId || '') !== String(staff.id)) {
            throw createWorkforceError('Cleaners can only request leave for themselves', 403, 'SELF_SCOPE_DENIED');
          }
        } else {
          orgScopeService.assertPermission(scope, 'ops.attendance.manage');
          if (staff.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, staff.businessUnitId);
        }
      }
      if (!startDate || !endDate || endDate < startDate) {
        throw createWorkforceError('Valid startDate and endDate are required', 400, 'INVALID_LEAVE_DATES');
      }
      const canonicalCode = ({
        casual: 'CL',
        cl: 'CL',
        casual_leave: 'CL',
        sick: 'SL',
        sl: 'SL',
        sick_leave: 'SL',
        unpaid: 'LWP',
        lwp: 'LWP',
        leave_without_pay: 'LWP',
      })[String(leaveTypeCode || 'CL').trim().toLowerCase()] || String(leaveTypeCode || 'CL').trim();
      const ltRes = await client.query(`SELECT code FROM public.leave_types WHERE UPPER(code) = UPPER($1) AND is_active = TRUE LIMIT 1`, [canonicalCode]);
      if (!ltRes.rows[0]) {
        throw createWorkforceError(`Unknown leaveTypeCode: ${leaveTypeCode}`, 400, 'INVALID_LEAVE_TYPE');
      }
      const resolvedLeaveTypeCode = ltRes.rows[0].code;

      let daysCount = 0;
      let cur = startDate;
      while (cur <= endDate) {
        daysCount += 1;
        cur = operationalCalendarService.addDaysIst(cur, 1);
      }

      await client.query(
        `SELECT pg_advisory_xact_lock(hashtext($1))`,
        [`leave_request:${staff.id}`]
      );

      const overlapRes = await client.query(
        `SELECT id, start_date, end_date, status
         FROM public.leave_requests
         WHERE staff_id = $1::uuid
           AND status IN ('pending', 'approved')
           AND start_date <= $3::date
           AND end_date >= $2::date
         LIMIT 1
         FOR UPDATE`,
        [staff.id, startDate, endDate]
      );
      if (overlapRes.rows[0]) {
        throw createWorkforceError(
          `Overlapping ${overlapRes.rows[0].status} leave request already exists for ${startDate} to ${endDate}.`,
          409,
          'OVERLAPPING_LEAVE_REQUEST'
        );
      }

      const ins = await client.query(
        `INSERT INTO public.leave_requests (
           staff_id, business_unit_id, city_id, leave_type_code,
           start_date, end_date, days_count, reason, status
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5::date, $6::date, $7, $8, 'pending')
         RETURNING *`,
        [staff.id, staff.businessUnitId, staff.cityId, resolvedLeaveTypeCode, startDate, endDate, daysCount, String(reason || '').trim()]
      );
      const r = ins.rows[0];
      return {
        id: r.id,
        staffId: r.staff_id,
        businessUnitId: r.business_unit_id,
        cityId: r.city_id,
        leaveTypeCode: r.leave_type_code,
        startDate: String(r.start_date).slice(0, 10),
        endDate: String(r.end_date).slice(0, 10),
        daysCount: Number(r.days_count),
        reason: r.reason,
        status: r.status,
        reviewedBy: r.reviewed_by,
        reviewedAt: r.reviewed_at,
        reviewNote: r.review_note,
        createdAt: r.created_at
      };
    });
  }

  async function reviewLeave({ leaveRequestId, decision, reviewNote = null, actor = 'supervisor', scope = null }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const lrRes = await client.query(`SELECT * FROM public.leave_requests WHERE id = $1::uuid FOR UPDATE`, [leaveRequestId]);
      const lr = lrRes.rows[0];
      if (!lr) throw createWorkforceError('Leave request not found', 404, 'LEAVE_NOT_FOUND');

      const staffRow = await fetchStaffByIdOrCode(lr.staff_id, client);
      if (!staffRow) throw createWorkforceError('Staff member not found', 404, 'STAFF_NOT_FOUND');
      const staff = normalizeStaffRow(staffRow);
      if (scope) {
        orgScopeService.assertPermission(scope, 'workforce.leave.approve');
        if (staff.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, staff.businessUnitId);
        if (scope.role === 'city_manager' && staff.cityId) orgScopeService.assertCityAccess(scope, staff.cityId, staff.businessUnitId);
        if (scope.role === 'supervisor' && staff.zoneId) orgScopeService.assertZoneAccess(scope, staff.zoneId);
      }
      if (!['approved', 'rejected'].includes(decision)) {
        throw createWorkforceError('Decision must be approved or rejected', 400, 'INVALID_DECISION');
      }
      if (staff.businessUnitId) {
        await client.query(`SELECT id FROM public.business_units WHERE id = $1::uuid FOR SHARE`, [String(staff.businessUnitId)]);
      }
      if (decision === 'approved') {
        await client.query(
          `SELECT pg_advisory_xact_lock(hashtext($1))`,
          [`leave_request:${staff.id}`]
        );
        const approvedOverlap = await client.query(
          `SELECT id FROM public.leave_requests
           WHERE staff_id = $1::uuid
             AND id <> $4::uuid
             AND status = 'approved'
             AND start_date <= $3::date
             AND end_date >= $2::date
           LIMIT 1`,
          [staff.id, formatPgDateOnly(lr.start_date), formatPgDateOnly(lr.end_date), leaveRequestId]
        );
        if (approvedOverlap.rows[0]) {
          throw createWorkforceError('Cannot approve leave that overlaps an already approved leave request.', 409, 'OVERLAPPING_LEAVE_REQUEST');
        }
      }

      const updRes = await client.query(
        `UPDATE public.leave_requests
         SET status = $2, reviewed_by = $3, reviewed_at = CURRENT_TIMESTAMP, review_note = $4
         WHERE id = $1::uuid
         RETURNING *`,
        [leaveRequestId, decision, actor, reviewNote || null]
      );
      const updated = updRes.rows[0];

      if (decision === 'approved') {
        let cur = formatPgDateOnly(updated.start_date);
        const end = formatPgDateOnly(updated.end_date);
        while (cur && end && cur <= end) {
          const existingAtt = (await client.query(
            `SELECT * FROM public.staff_attendance_logs WHERE staff_id = $1::uuid AND attendance_date = $2::date FOR UPDATE`,
            [staff.id, cur]
          )).rows[0];

          if (existingAtt && existingAtt.checkin_at) {
            // OD-ATT-03: Never overwrite actual punch evidence with on_leave; flag conflict for review
            await client.query(
              `UPDATE public.staff_attendance_logs
               SET verification_status = 'pending',
                   admin_note = $2,
                   updated_at = CURRENT_TIMESTAMP
               WHERE id = $1`,
              [existingAtt.id, `Conflict: approved leave (${updated.leave_type_code}) overlaps existing punch — requires review`]
            );
            await client.query(
              `INSERT INTO public.attendance_audit_events (
                 attendance_id, staff_id, attendance_date, action, before_state, after_state, actor, reason
               ) VALUES ($1, $2::uuid, $3::date, 'punch_on_leave_or_off_conflict', $4::jsonb, $5::jsonb, $6, $7)`,
              [
                existingAtt.id,
                staff.id,
                cur,
                JSON.stringify({ status: existingAtt.status, checkinAt: existingAtt.checkin_at }),
                JSON.stringify({ leaveRequestId: updated.id, leaveTypeCode: updated.leave_type_code }),
                actor,
                reviewNote || `Approved leave (${updated.leave_type_code}) conflicts with existing punch`
              ]
            );
          } else {
            const attUpsert = await client.query(
              `INSERT INTO public.staff_attendance_logs (
                 staff_id, attendance_date, status, business_unit_id, city_id,
                 verification_status, verified_by, verified_at, admin_note
               ) VALUES ($1::uuid, $2::date, 'on_leave', $3::uuid, $4::uuid, 'verified', $5, CURRENT_TIMESTAMP, $6)
               ON CONFLICT (staff_id, attendance_date) DO UPDATE SET
                 status = 'on_leave',
                 verification_status = 'verified',
                 verified_by = EXCLUDED.verified_by,
                 verified_at = CURRENT_TIMESTAMP,
                 admin_note = EXCLUDED.admin_note,
                 updated_at = CURRENT_TIMESTAMP
               RETURNING id`,
              [staff.id, cur, staff.businessUnitId, staff.cityId, actor, reviewNote || `Leave approved (${updated.leave_type_code})`]
            );
            await client.query(
              `INSERT INTO public.attendance_audit_events (
                 attendance_id, staff_id, attendance_date, action, after_state, actor, reason
               ) VALUES ($1, $2::uuid, $3::date, 'leave_approved', $4::jsonb, $5, $6)`,
              [attUpsert.rows[0].id, staff.id, cur, JSON.stringify({ status: 'on_leave', leaveRequestId: updated.id }), actor, reviewNote]
            );
          }
          cur = operationalCalendarService.addDaysIst(cur, 1);
        }
      }

      return {
        id: updated.id,
        staffId: updated.staff_id,
        businessUnitId: updated.business_unit_id,
        cityId: updated.city_id,
        leaveTypeCode: updated.leave_type_code,
        startDate: formatPgDateOnly(updated.start_date),
        endDate: formatPgDateOnly(updated.end_date),
        daysCount: Number(updated.days_count),
        reason: updated.reason,
        status: updated.status,
        reviewedBy: updated.reviewed_by,
        reviewedAt: updated.reviewed_at,
        reviewNote: updated.review_note,
        createdAt: updated.created_at
      };
    });
  }

  // --- Objective C: Staff Operations ---

  async function assignStaff({
    staffId,
    businessUnitId,
    cityId,
    zoneId = null,
    teamName = null,
    routeId = null,
    assignmentDate = operationalCalendarService.formatIstDate(),
    shiftId = null,
    supervisorId = null,
    assignmentType = 'daily',
    substitutingForStaffId = null,
    actor = 'admin',
    scope = null
  }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const staffRow = await fetchStaffByIdOrCode(staffId, client);
      if (!staffRow) throw createWorkforceError('Staff member not found', 404, 'STAFF_NOT_FOUND');
      const staff = normalizeStaffRow(staffRow);
      if (staff.status === 'terminated' || staff.status === 'suspended') {
        throw createWorkforceError(`Cannot assign ${staff.status} staff member`, 409, 'STAFF_UNAVAILABLE');
      }
      if (scope) {
        orgScopeService.assertPermission(scope, 'workforce.operations.assign');
        orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
        if (cityId) orgScopeService.assertCityAccess(scope, cityId, businessUnitId);
        if (zoneId) orgScopeService.assertZoneAccess(scope, zoneId);
      }
      if (!['primary', 'daily', 'substitution'].includes(assignmentType)) {
        throw createWorkforceError(`Invalid assignmentType: ${assignmentType}`, 400, 'INVALID_ASSIGNMENT_TYPE');
      }
      if (staff.businessUnitId && String(staff.businessUnitId) !== String(businessUnitId)) {
        throw createWorkforceError('Cross-BU assignment denied; transfer staff first', 403, 'CROSS_BU_ASSIGNMENT_DENIED');
      }

      const ins = await client.query(
        `INSERT INTO public.staff_operational_assignments (
           staff_id, business_unit_id, city_id, zone_id, team_name, route_id,
           assignment_date, shift_id, supervisor_id, assignment_type,
           substituting_for_staff_id, acceptance_status, is_active, created_by
         ) VALUES (
           $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5, $6::uuid,
           $7::date, $8::uuid, $9::uuid, $10,
           $11::uuid, 'assigned', TRUE, $12
         ) RETURNING *`,
        [
          staff.id, businessUnitId, cityId, zoneId || null, teamName || null, routeId || null,
          assignmentDate, shiftId || null, supervisorId || null, assignmentType,
          substitutingForStaffId || null, actor
        ]
      );
      return normalizeAssignmentRow(ins.rows[0]);
    });
  }

  async function substituteWorkOccurrence({ workOccurrenceId, substituteStaffId, reason, actor = 'supervisor', scope = null }) {
    return withTransaction(db, async (client) => {
      await assertReady(client);
      const occRes = await client.query(
        `SELECT * FROM public.work_occurrences WHERE id = $1::uuid FOR UPDATE`,
        [workOccurrenceId]
      );
      const occ = occRes.rows[0];
      if (!occ) throw createWorkforceError('Work occurrence not found', 404, 'WORK_OCCURRENCE_NOT_FOUND');

      const subRow = await fetchStaffByIdOrCode(substituteStaffId, client);
      if (!subRow) throw createWorkforceError('Staff member not found', 404, 'STAFF_NOT_FOUND');
      const subStaff = normalizeStaffRow(subRow);
      if (subStaff.status === 'terminated' || subStaff.status === 'suspended') {
        throw createWorkforceError(`Cannot assign ${subStaff.status} staff member`, 409, 'STAFF_UNAVAILABLE');
      }

      if (scope) {
        orgScopeService.assertPermission(scope, 'workforce.operations.substitute');
        if (occ.business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, occ.business_unit_id);
        if (occ.city_id) orgScopeService.assertCityAccess(scope, occ.city_id, occ.business_unit_id);
        if (occ.zone_id) orgScopeService.assertZoneAccess(scope, occ.zone_id);
      }
      if (occ.work_status === 'completed' || occ.work_status === 'cancelled') {
        throw createWorkforceError('Cannot substitute an already completed or cancelled work occurrence', 409, 'WORK_ALREADY_COMPLETED');
      }
      if (!reason || !String(reason).trim()) {
        throw createWorkforceError('Substitution reason is required', 400, 'SUBSTITUTION_REASON_REQUIRED');
      }

      const originalStaffId = occ.assigned_staff_id || subStaff.id;
      const updOcc = await client.query(
        `UPDATE public.work_occurrences
         SET assigned_staff_id = $2::uuid, updated_at = CURRENT_TIMESTAMP
         WHERE id = $1::uuid
         RETURNING *`,
        [workOccurrenceId, subStaff.id]
      );
      const histRes = await client.query(
        `INSERT INTO public.work_substitution_history (
           work_occurrence_id, original_staff_id, substitute_staff_id, reason, authorized_by, preserves_original_ownership
         ) VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, TRUE)
         RETURNING *`,
        [workOccurrenceId, originalStaffId, subStaff.id, String(reason).trim(), actor]
      );
      return {
        workOccurrence: updOcc.rows[0],
        substitution: histRes.rows[0]
      };
    });
  }

  async function listUnassignedWorkAlerts({ businessUnitId = null, cityId = null, scheduledDate = null, scope = null } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    if (scope) orgScopeService.assertPermission(scope, 'workforce.staff.read');

    const params = [];
    const where = [`assigned_staff_id IS NULL`, `work_status IN ('unassigned', 'assigned')`];
    if (businessUnitId) {
      params.push(businessUnitId);
      where.push(`business_unit_id = $${params.length}::uuid`);
    }
    if (cityId) {
      params.push(cityId);
      where.push(`city_id = $${params.length}::uuid`);
    }
    if (scheduledDate) {
      params.push(scheduledDate);
      where.push(`scheduled_date = $${params.length}::date`);
    }
    if (!appendOrgScopeFilter(scope, where, params)) return [];

    const res = await runner.query(
      `SELECT id, booking_id, customer_id, business_unit_id, city_id, zone_id,
              scheduled_date, scheduled_time, assigned_staff_id, work_status
       FROM public.work_occurrences
       WHERE ${where.join(' AND ')}
       ORDER BY scheduled_date ASC, scheduled_time ASC NULLS LAST`,
      params
    );
    return res.rows;
  }

  async function getWorkloadSummary({ businessUnitId = null, date = operationalCalendarService.formatIstDate(), scope = null } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    if (scope && scope.role !== 'cleaner') {
      orgScopeService.assertPermission(scope, 'workforce.staff.read');
    }
    const params = [date];
    const where = [`scheduled_date = $1::date`];
    if (businessUnitId) {
      params.push(businessUnitId);
      where.push(`business_unit_id = $${params.length}::uuid`);
    }
    if (scope && scope.role === 'cleaner') {
      params.push(scope.staffId || scope.actorId);
      where.push(`assigned_staff_id = $${params.length}::uuid`);
    } else if (!appendOrgScopeFilter(scope, where, params)) {
      return [];
    }

    const res = await runner.query(
      `SELECT
         assigned_staff_id AS "staffId",
         COUNT(*)::int AS total,
         COUNT(*) FILTER (WHERE work_status = 'completed')::int AS completed,
         COUNT(*) FILTER (WHERE work_status <> 'completed')::int AS pending
       FROM public.work_occurrences
       WHERE ${where.join(' AND ')}
       GROUP BY assigned_staff_id`,
      params
    );
    return res.rows;
  }

  async function getStaffMonthlyAttendanceReport({ staffId, month, scope = null, selfView = false } = {}, client = null) {
    const runner = client || db;
    await assertReady(runner);
    const { classifyAttendanceDay, parseTimeToMinutes } = require('../../services/attendanceDayClassifier');
    const staffRow = await fetchStaffByIdOrCode(staffId, runner);
    if (!staffRow) throw createWorkforceError('Staff member not found', 404, 'STAFF_NOT_FOUND');
    const staff = normalizeStaffRow(staffRow);
    if (scope) {
      if (selfView || scope.role === 'cleaner') {
        if (String(scope.staffId || scope.actorId || '') !== String(staff.id) &&
            String(scope.staffId || '').toUpperCase() !== String(staff.staffCode || '').toUpperCase()) {
          throw createWorkforceError('Cleaners can only view their own attendance report', 403, 'SELF_SCOPE_DENIED');
        }
      } else {
        orgScopeService.assertPermission(scope, 'workforce.staff.read');
        if (staff.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, staff.businessUnitId);
        if (scope.role === 'city_manager' && staff.cityId) orgScopeService.assertCityAccess(scope, staff.cityId, staff.businessUnitId);
        if (scope.role === 'supervisor' && staff.zoneId) orgScopeService.assertZoneAccess(scope, staff.zoneId, { targetCityId: staff.cityId || null, targetBusinessUnitId: staff.businessUnitId || null });
      }
    }

    const todayIst = operationalCalendarService.formatIstDate();
    let targetMonth;
    if (month === null || month === undefined || String(month).trim() === '') {
      targetMonth = todayIst.slice(0, 7);
    } else {
      const mStr = String(month).trim();
      if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mStr)) {
        throw createWorkforceError('Invalid month parameter. Expected YYYY-MM (01–12).', 400, 'VALIDATION_ERROR');
      }
      targetMonth = mStr;
    }
    const [yr, mo] = targetMonth.split('-').map(Number);
    const daysInMonth = new Date(Date.UTC(yr, mo, 0)).getUTCDate();
    const startStr = `${targetMonth}-01`;
    const endStr = `${targetMonth}-${String(daysInMonth).padStart(2, '0')}`;

    const failOr = (fallback) => (err) => { if (selfView) throw err; return fallback; };
    const policy = selfView ? (await runner.query("SELECT value FROM public.app_settings WHERE key = 'payroll_attendance_policy' LIMIT 1")).rows[0]?.value || {} : {};
    const [logsRes, shiftAssignments, woRange, leaveRes, trainRes, closureRes, ovrRes] = await Promise.all([
      runner.query(
        `SELECT l.*, sd.name AS shift_name, sd.start_time AS shift_start_time, sd.end_time AS shift_end_time
         FROM public.staff_attendance_logs l
         LEFT JOIN public.shift_definitions sd ON sd.id = l.shift_id
         WHERE l.staff_id = $1::uuid AND l.attendance_date >= $2::date AND l.attendance_date <= $3::date`,
        [staff.id, startStr, endStr]
      ),
      workforceScheduleResolver.loadShiftAssignmentsForRange(runner, staff.id, startStr, endStr).catch(failOr([])),
      workforceScheduleResolver.loadWeeklyOffForRange(runner, staff.id, startStr, endStr),
      runner.query(
        `SELECT lr.id, lr.start_date, lr.end_date, lr.leave_type_code, lr.reason, COALESCE(lt.is_paid, FALSE) AS is_paid
         FROM public.leave_requests lr
         LEFT JOIN public.leave_types lt ON lt.code = lr.leave_type_code
         WHERE lr.staff_id = $1::uuid AND lr.status = 'approved'
           AND lr.start_date <= $3::date AND lr.end_date >= $2::date`,
        [staff.id, startStr, endStr]
      ).catch(failOr({ rows: [] })),
      runner.query(
        `SELECT ts.training_date, ts.title, ts.pay_treatment, ta.attendance_status
         FROM public.training_attendance ta
         JOIN public.training_sessions ts ON ts.id = ta.training_session_id
         WHERE ta.staff_id = $1::uuid AND ta.attendance_status = 'attended'
           AND ts.training_date >= $2::date AND ts.training_date <= $3::date`,
        [staff.id, startStr, endStr]
      ).catch(failOr({ rows: [] })),
      runner.query(
        `SELECT start_date, end_date, closure_name, reason, closure_type, is_special_working_day, closure_policy
         FROM public.operational_closures
         WHERE status = 'active'
           AND start_date <= $2::date AND end_date >= $1::date
           AND (business_unit_id IS NULL OR business_unit_id = $3::uuid)
           AND (city_id IS NULL OR city_id = $4::uuid)
           AND (zone_id IS NULL OR zone_id = $5::uuid)`,
        [startStr, endStr, staff.businessUnitId || null, staff.cityId || null, staff.zoneId || null]
      ).catch(failOr({ rows: [] })),
      runner.query(
        `SELECT attendance_date, day_status, reason
         FROM public.staff_attendance_day_overrides
         WHERE staff_id = $1::uuid AND attendance_date >= $2::date AND attendance_date <= $3::date`,
        [staff.id, startStr, endStr]
      ).catch(failOr({ rows: [] })),
    ]);

    const logByDate = new Map();
    for (const row of logsRes.rows) {
      logByDate.set(formatPgDateOnly(row.attendance_date), row);
    }
    const trainingByDate = new Map(trainRes.rows.map((t) => [formatPgDateOnly(t.training_date), t]));
    const overrideByDate = new Map(ovrRes.rows.map((o) => [formatPgDateOnly(o.attendance_date), o]));

    const summary = {
      month: targetMonth,
      totalDays: daysInMonth,
      present: 0,
      absent: 0,
      paidLeave: 0,
      unpaidLeave: 0,
      weeklyOff: 0,
      weeklyOffSubstitutions: 0,
      holiday: 0,
      training: 0,
      missingPunch: 0,
      pendingVerification: 0,
      rejected: 0,
      remainingDays: 0,
      lateCount: 0,
      lateMinutesTotal: 0,
      onTimeCheckIns: 0,
      onTimeCheckOuts: 0,
      earlyCheckOuts: 0,
      earlyMinutesTotal: 0,
      rawWorkedHoursTotal: 0,
      payrollEligibleHoursTotal: 0,
      informationalExtraMinutesTotal: 0,
      shiftNotConfiguredDays: 0,
      unsupportedOvernightDays: 0,
    };

    const days = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${targetMonth}-${String(d).padStart(2, '0')}`;
      const isFuture = dateStr > todayIst;
      const dow = operationalCalendarService.getDayOfWeekIst(dateStr);
      const activeShift = workforceScheduleResolver.pickShiftForDate(shiftAssignments, dateStr);
      const shiftStart = activeShift ? activeShift.startTime : null;
      const shiftEnd = activeShift ? activeShift.endTime : null;
      const shiftSource = activeShift ? 'shift_assignment' : 'unconfigured';
      const isOvernightShift = Boolean(activeShift?.isOvernight);

      const woInfo = workforceScheduleResolver.resolveWeeklyOffOnDate(woRange.schedules, woRange.substitutions, dateStr);
      const isWeeklyOff = woInfo.isWeeklyOff;
      const subOut = woInfo.isSubstitutedToWorkingDay ? woInfo.substitution : null;
      const subIn = woInfo.isSubstitutedToWeeklyOff ? woInfo.substitution : null;
      if (subIn || subOut) summary.weeklyOffSubstitutions += 1;

      const approvedLeave = leaveRes.rows.find(
        (lv) => dateStr >= formatPgDateOnly(lv.start_date) && dateStr <= formatPgDateOnly(lv.end_date)
      ) || null;
      const trainingDay = trainingByDate.get(dateStr) || null;
      const closure = closureRes.rows.find((c) => {
        const cs = formatPgDateOnly(c.start_date);
        const ce = formatPgDateOnly(c.end_date) || cs;
        return !c.is_special_working_day && (c.closure_type || 'full_day') === 'full_day' && dateStr >= cs && dateStr <= ce;
      }) || null;

      const rawLog = logByDate.get(dateStr) || null;
      const punches = rawLog ? [{
        check_in_at: rawLog.checkin_at,
        check_out_at: rawLog.checkout_at,
        status: rawLog.status,
        verification_status: rawLog.verification_status,
        admin_note: rawLog.admin_note,
      }] : [];

      let category = 'remaining';
      let colorTone = 'neutral';
      let label = 'Remaining';
      let payrollStatus = null;
      let payrollEligibleMinutes = null;
      let rawWorkedHours = rawLog ? Number(rawLog.worked_hours || 0) : 0;
      let informationalExtraMinutes = rawLog ? Number(rawLog.overtime_minutes || 0) : 0;

      let holidayWorkedConflict = false;
      if (selfView && ((staff.joiningDate && dateStr < staff.joiningDate) || (staff.exitDate && dateStr > staff.exitDate))) {
        category = 'outside_employment'; label = 'Outside employment period';
      } else if (closure) {
        category = 'holiday';
        if (rawLog) {
          holidayWorkedConflict = true;
          colorTone = 'orange';
          label = 'Holiday (Worked)';
        } else {
          colorTone = 'slate';
          label = closure.closure_name || closure.reason || 'Holiday / Closure';
        }
        summary.holiday += 1;
      } else if (isWeeklyOff) {
        category = 'weekly_off';
        colorTone = 'slate';
        label = subIn ? 'Weekly Off (Substituted)' : 'Weekly Off';
        summary.weeklyOff += 1;
      } else if (approvedLeave) {
        const isPaid = Boolean(approvedLeave.is_paid);
        category = isPaid ? 'paid_leave' : 'unpaid_leave';
        colorTone = 'blue';
        label = isPaid ? `Paid Leave (${approvedLeave.leave_type_code})` : `Unpaid Leave (${approvedLeave.leave_type_code})`;
        if (isPaid) summary.paidLeave += 1;
        else summary.unpaidLeave += 1;
      } else if (trainingDay) {
        category = 'training';
        colorTone = 'blue';
        label = trainingDay.title ? `Training: ${trainingDay.title}` : 'Training';
        summary.training += 1;
      } else if (selfView && dateStr === todayIst && !rawLog?.checkout_at && !overrideByDate.has(dateStr)) {
        category = 'today_pending'; label = 'Today in progress'; colorTone = 'orange';
      } else if (isFuture && !rawLog) {
        category = 'remaining';
        colorTone = 'neutral';
        label = 'Remaining';
        summary.remainingDays += 1;
      } else {
        const cls = classifyAttendanceDay({
          dateStr,
          punches,
          shiftStart,
          shiftEnd,
          isOvernight: isOvernightShift,
          breakMinutes: activeShift ? activeShift.breakDurationMinutes : 0,
          graceLateMinutes: activeShift ? activeShift.graceLateMinutes : 0,
          earlyDepartureMinutes: activeShift ? activeShift.earlyDepartureMinutes : 0,
          policy,
          isWeeklyOff: false,
          approvedLeave: null,
          trainingDay: null,
          adminOverride: overrideByDate.get(dateStr) || null,
        });
        payrollStatus = cls.dayStatus;
        payrollEligibleMinutes = cls.workedMinutes;
        if (typeof cls.workedMinutes === 'number' && cls.workedMinutes > 0) {
          summary.payrollEligibleHoursTotal = Math.round((summary.payrollEligibleHoursTotal + cls.workedMinutes / 60) * 100) / 100;
        }

        if (cls.dayStatus === 'rejected') {
          category = 'rejected';
          colorTone = 'red';
          label = 'Rejected';
          summary.rejected += 1;
        } else if (cls.dayStatus === 'incomplete') {
          category = 'missing_punch';
          colorTone = 'orange';
          label = 'Missing Punch';
          summary.missingPunch += 1;
        } else if (cls.dayStatus === 'unverified') {
          category = 'pending_verification';
          colorTone = 'orange';
          label = 'Pending Verification';
          summary.pendingVerification += 1;
        } else if (cls.dayStatus === 'shift not configured') {
          category = 'shift_unconfigured';
          colorTone = 'orange';
          label = 'Shift Not Configured';
          summary.shiftNotConfiguredDays += 1;
        } else if (cls.dayStatus === 'absent' || (!rawLog && !(selfView && cls.overridden))) {
          category = 'absent';
          colorTone = 'red';
          label = 'Absent';
          summary.absent += 1;
        } else if (cls.dayStatus === 'half') {
          category = 'present';
          colorTone = 'orange';
          label = 'Half Day';
          summary.present += 1;
        } else {
          category = 'present';
          colorTone = rawLog?.is_late || rawLog?.is_early_departure ? 'orange' : 'green';
          label = rawLog?.is_late ? 'Present (Late)' : 'Present';
          summary.present += 1;
        }
      }

      if (rawLog) {
        if (rawLog.checkin_at) {
          if (rawLog.is_late) {
            summary.lateCount += 1;
            summary.lateMinutesTotal += Number(rawLog.late_minutes || 0);
          } else {
            summary.onTimeCheckIns += 1;
          }
        }
        if (rawLog.checkout_at) {
          if (rawLog.is_early_departure) {
            summary.earlyCheckOuts += 1;
            summary.earlyMinutesTotal += Number(rawLog.early_departure_minutes || 0);
          } else {
            summary.onTimeCheckOuts += 1;
          }
        }
        summary.rawWorkedHoursTotal = Math.round((summary.rawWorkedHoursTotal + rawWorkedHours) * 100) / 100;
        summary.informationalExtraMinutesTotal += informationalExtraMinutes;
      }

      days.push({
        date: dateStr,
        dayOfWeek: dow,
        isFuture,
        category,
        colorTone,
        label,
        payrollStatus,
        shiftName: activeShift?.shiftName || null,
        shiftAssignmentType: activeShift?.assignmentType || null,
        shiftStart,
        shiftEnd,
        shiftSource,
        isOvernight: isOvernightShift,
        isSubstitutedToWorkingDay: Boolean(subOut),
        isSubstitutedToWeeklyOff: Boolean(subIn),
        substitution: subOut || subIn || null,
        holidayWorkedConflict,
        hasAttendanceLog: Boolean(rawLog),
        attendanceId: rawLog?.id || null,
        closurePolicy: closure?.closure_policy || null,
        checkinAt: rawLog?.checkin_at || null,
        checkoutAt: rawLog?.checkout_at || null,
        checkinPhotoUrl: rawLog?.checkin_photo_url || null,
        checkoutPhotoUrl: rawLog?.checkout_photo_url || null,
        checkinGeofenceStatus: rawLog?.checkin_geofence_status || null,
        checkoutGeofenceStatus: rawLog?.checkout_geofence_status || null,
        lateMinutes: Number(rawLog?.late_minutes || 0),
        isLate: Boolean(rawLog?.is_late),
        earlyDepartureMinutes: Number(rawLog?.early_departure_minutes || 0),
        isEarlyDeparture: Boolean(rawLog?.is_early_departure),
        rawWorkedHours,
        payrollEligibleMinutes,
        informationalExtraMinutes,
        verificationStatus: rawLog?.verification_status || null,
        verifiedBy: rawLog?.verified_by || null,
        verifiedAt: rawLog?.verified_at || null,
        adminNote: rawLog?.admin_note || null,
      });
    }

    return {
      staff: {
        id: staff.id,
        staffCode: staff.staffCode,
        fullName: staff.fullName,
        designationCode: staff.designationCode,
      },
      month: targetMonth,
      todayIst,
      summary,
      days,
      notes: {
        extraTimePolicy: 'Informational only (non-payable per OD-ATT-OT)',
        holidayPayPolicy: 'Distinct holiday classification; no invented payable treatment (OD-ATT-HOLIDAY)',
      },
    };
  }

  return {
    checkReadiness,
    assertReady,
    getMeToday,
    listMeAssignments,
    acceptAssignment,
    listStaff,
    registerStaff,
    getStaffProfile,
    listKycDocuments,
    addKycDocument,
    transferStaff,
    updateEmploymentState,
    checkIn,
    checkOut,
    listAttendance,
    getStaffMonthlyAttendanceReport,
    listShifts,
    createShift,
    updateShift,
    listStaffShiftAssignments,
    assignStaffShift,
    deactivateShiftAssignment,
    listShiftAssignmentAudit,
    verifyAttendance,
    overrideAttendance,
    revertAttendanceOverride,
    listTrainingSessions,
    createTrainingSession,
    cancelTrainingSession,
    listLeaveRequests,
    requestLeave,
    reviewLeave,
    assignStaff,
    substituteWorkOccurrence,
    listUnassignedWorkAlerts,
    getWorkloadSummary
  };
}

module.exports = {
  EMPLOYMENT_TYPES,
  EMPLOYMENT_STATUSES,
  KYC_DOC_TYPES,
  ALL_ATTENDANCE_STATUSES,
  createWorkforceError,
  createWorkforcePgRepo
};

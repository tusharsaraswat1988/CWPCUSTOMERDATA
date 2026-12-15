/**
 * Staff Assignment & Workforce Operations Service (Phase 7 — Objective C)
 *
 * Integrates with Phase 4 work execution: zone/team/route assignment,
 * daily assignment, temporary substitution (without rewriting historical
 * job ownership), supervisor allocation, workload visibility, assignment
 * acceptance, reassignment, unassigned job alerts, and staff availability.
 */
'use strict';

const crypto = require('crypto');
const orgScopeService = require('./orgScopeService');
const operationalCalendarService = require('./operationalCalendarService');

function createOperationsError(message, statusCode = 400, code = 'OPERATIONS_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function createInMemoryOperationsStore() {
  return {
    assignments: new Map(), // id -> assignment
    workOccurrences: new Map(), // id -> { id, businessUnitId, cityId, zoneId, scheduledDate, assignedStaffId, originalStaffId, status, serviceType, amount }
    substitutionHistory: [] // append-only
  };
}

function createStaffOperationsService({
  store = createInMemoryOperationsStore(),
  workforceMaster = null,
  attendanceService = null
} = {}) {
  function assertStaffExistsAndActive(staffId) {
    if (!workforceMaster) return { id: staffId, status: 'active' };
    const s = workforceMaster.store.staff.get(staffId);
    if (!s) throw createOperationsError('Staff member not found', 404, 'STAFF_NOT_FOUND');
    if (s.status === 'terminated' || s.status === 'suspended') {
      throw createOperationsError(`Cannot assign ${s.status} staff member`, 409, 'STAFF_UNAVAILABLE');
    }
    return s;
  }

  function assignStaff({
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
    const staff = assertStaffExistsAndActive(staffId);
    if (scope) {
      orgScopeService.assertPermission(scope, 'workforce.operations.assign');
      orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
      if (cityId) orgScopeService.assertCityAccess(scope, cityId, businessUnitId);
      if (zoneId) orgScopeService.assertZoneAccess(scope, zoneId);
    }
    if (!['primary', 'daily', 'substitution'].includes(assignmentType)) {
      throw createOperationsError(`Invalid assignmentType: ${assignmentType}`, 400, 'INVALID_ASSIGNMENT_TYPE');
    }
    if (staff.businessUnitId && String(staff.businessUnitId) !== String(businessUnitId)) {
      throw createOperationsError('Cross-BU assignment denied; transfer staff first', 403, 'CROSS_BU_ASSIGNMENT_DENIED');
    }

    const assignment = {
      id: crypto.randomUUID(),
      staffId,
      businessUnitId,
      cityId,
      zoneId,
      teamName,
      routeId,
      assignmentDate,
      shiftId,
      supervisorId,
      assignmentType,
      substitutingForStaffId,
      acceptanceStatus: 'assigned',
      acceptedAt: null,
      isActive: true,
      createdBy: actor,
      createdAt: new Date().toISOString()
    };
    store.assignments.set(assignment.id, assignment);
    return { ...assignment };
  }

  function acceptAssignment({ assignmentId, staffId, scope = null }) {
    const assignment = store.assignments.get(assignmentId);
    if (!assignment) throw createOperationsError('Assignment not found', 404, 'ASSIGNMENT_NOT_FOUND');
    if (scope) {
      if (scope.role === 'cleaner') {
        orgScopeService.assertPermission(scope, 'workforce.operations.self');
        if (String(scope.staffId || scope.actorId || '') !== String(assignment.staffId)) {
          throw createOperationsError('Cannot accept another staff member assignment', 403, 'SELF_SCOPE_DENIED');
        }
      }
    }
    if (String(assignment.staffId) !== String(staffId)) {
      throw createOperationsError('Assignment does not belong to staff member', 403, 'ASSIGNMENT_OWNER_MISMATCH');
    }
    assignment.acceptanceStatus = 'accepted';
    assignment.acceptedAt = new Date().toISOString();
    return { ...assignment };
  }

  function substituteWorkOccurrence({
    workOccurrenceId,
    substituteStaffId,
    reason,
    actor = 'supervisor',
    scope = null
  }) {
    const occ = store.workOccurrences.get(workOccurrenceId);
    if (!occ) throw createOperationsError('Work occurrence not found', 404, 'WORK_OCCURRENCE_NOT_FOUND');
    const subStaff = assertStaffExistsAndActive(substituteStaffId);

    if (scope) {
      orgScopeService.assertPermission(scope, 'workforce.operations.substitute');
      orgScopeService.assertBusinessUnitAccess(scope, occ.businessUnitId);
      if (occ.cityId) orgScopeService.assertCityAccess(scope, occ.cityId, occ.businessUnitId);
      if (occ.zoneId) orgScopeService.assertZoneAccess(scope, occ.zoneId);
    }
    if (occ.status === 'verified' || occ.status === 'completed') {
      throw createOperationsError('Cannot substitute an already completed or verified work occurrence', 409, 'WORK_ALREADY_COMPLETED');
    }
    if (!reason || !String(reason).trim()) {
      throw createOperationsError('Substitution reason is required', 400, 'SUBSTITUTION_REASON_REQUIRED');
    }

    const originalStaffId = occ.originalStaffId || occ.assignedStaffId;
    if (!occ.originalStaffId) {
      occ.originalStaffId = originalStaffId;
    }
    // Update active executor while preserving originalStaffId ownership
    occ.assignedStaffId = subStaff.id;

    const historyEntry = {
      id: crypto.randomUUID(),
      workOccurrenceId,
      originalStaffId,
      substituteStaffId: subStaff.id,
      reason: String(reason).trim(),
      authorizedBy: actor,
      effectiveAt: new Date().toISOString(),
      preservesOriginalOwnership: true
    };
    store.substitutionHistory.push(historyEntry);

    return {
      workOccurrence: { ...occ },
      substitution: { ...historyEntry }
    };
  }

  function registerWorkOccurrence({
    id = null,
    businessUnitId,
    cityId,
    zoneId = null,
    scheduledDate = operationalCalendarService.formatIstDate(),
    assignedStaffId = null,
    status = 'scheduled',
    serviceType = 'dcc',
    amount = 0
  }) {
    const occId = id || crypto.randomUUID();
    const occ = {
      id: occId,
      businessUnitId,
      cityId,
      zoneId,
      scheduledDate,
      assignedStaffId,
      originalStaffId: assignedStaffId,
      status,
      serviceType,
      amount: Number(amount || 0)
    };
    store.workOccurrences.set(occId, occ);
    return { ...occ };
  }

  function listUnassignedWorkAlerts({ businessUnitId = null, cityId = null, scheduledDate = null, scope = null } = {}) {
    return Array.from(store.workOccurrences.values())
      .filter((o) => !o.assignedStaffId && o.status === 'scheduled')
      .filter((o) => (!businessUnitId || String(o.businessUnitId) === String(businessUnitId)))
      .filter((o) => (!cityId || String(o.cityId) === String(cityId)))
      .filter((o) => (!scheduledDate || o.scheduledDate === scheduledDate))
      .filter((o) => {
        if (!scope || scope.isSuperadmin) return true;
        if (!scope.businessUnitIds.has(String(o.businessUnitId))) return false;
        if (scope.role === 'city_manager' && o.cityId && !scope.cityIds.has(String(o.cityId))) return false;
        if (scope.role === 'supervisor' && o.zoneId && !scope.zoneIds.has(String(o.zoneId))) return false;
        return true;
      })
      .map((o) => ({ ...o }));
  }

  function getWorkloadSummary({ businessUnitId = null, date = operationalCalendarService.formatIstDate(), scope = null } = {}) {
    if (scope && scope.role !== 'cleaner') {
      orgScopeService.assertPermission(scope, 'workforce.staff.read');
    }
    const counts = new Map();
    for (const o of store.workOccurrences.values()) {
      if (o.scheduledDate !== date) continue;
      if (businessUnitId && String(o.businessUnitId) !== String(businessUnitId)) continue;
      if (scope && scope.role === 'cleaner' && String(o.assignedStaffId) !== String(scope.staffId || scope.actorId || '')) continue;
      const key = o.assignedStaffId || 'UNASSIGNED';
      const cur = counts.get(key) || { staffId: o.assignedStaffId, total: 0, completed: 0, pending: 0 };
      cur.total += 1;
      if (o.status === 'completed' || o.status === 'verified') cur.completed += 1;
      else cur.pending += 1;
      counts.set(key, cur);
    }
    return Array.from(counts.values());
  }

  function getStaffAvailability({ staffId, date = operationalCalendarService.formatIstDate() }) {
    const staff = workforceMaster ? workforceMaster.store.staff.get(staffId) : { id: staffId, status: 'active' };
    if (!staff) return { available: false, reason: 'not_found' };
    if (staff.status !== 'active' && staff.status !== 'training') {
      return { available: false, reason: staff.status };
    }
    if (attendanceService) {
      const att = attendanceService.store.attendance.get(`${staffId}:${date}`);
      if (att && (att.status === 'on_leave' || att.status === 'weekly_off' || att.status === 'absent')) {
        return { available: false, reason: att.status };
      }
    }
    return { available: true, reason: 'active' };
  }

  function listMyAssignments({ staffId, date = null }) {
    return Array.from(store.assignments.values())
      .filter((a) => String(a.staffId) === String(staffId) && a.isActive)
      .filter((a) => (!date || a.assignmentDate === date))
      .map((a) => ({ ...a }));
  }

  return {
    store,
    assignStaff,
    acceptAssignment,
    substituteWorkOccurrence,
    registerWorkOccurrence,
    listUnassignedWorkAlerts,
    getWorkloadSummary,
    getStaffAvailability,
    listMyAssignments
  };
}

module.exports = {
  createOperationsError,
  createInMemoryOperationsStore,
  createStaffOperationsService
};

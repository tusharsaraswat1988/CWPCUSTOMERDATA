/**
 * /api/v1/workforce Domain Router (Phase 7 — Objectives A, B, C, G)
 *
 * Enforces D-17 RBAC across Superadmin, BU Admin, City Manager, Supervisor,
 * and Cleaner (/me/* self-scope for Staff PWA without financial exposure).
 */
'use strict';

const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');
const workforceMasterService = require('../../services/workforceMasterService');
const attendanceShiftService = require('../../services/attendanceShiftService');
const staffOperationsService = require('../../services/staffOperationsService');
const operationalCalendarService = require('../../services/operationalCalendarService');
const defaultDb = require('../../db');
const { createWorkforcePgRepo } = require('../../db/repositories/workforcePgRepo');

const defaultWorkforce = workforceMasterService.createWorkforceMasterService();
const defaultAttendance = attendanceShiftService.createAttendanceShiftService({ workforceMaster: defaultWorkforce });
const defaultOperations = staffOperationsService.createStaffOperationsService({
  workforceMaster: defaultWorkforce,
  attendanceService: defaultAttendance
});

async function handleWorkforceRoute({ method, subPath, query, req, res, authContext, deps = {} }) {
  if (!authContext || !authContext.actor) {
    return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
  }

  const scope = authContext.scope || orgScopeService.buildActorScope(authContext.actor);
  const actorName = scope.username || scope.staffId || scope.actorId || 'system';
  const db = deps.db || defaultDb;
  const usePg = !deps.workforceMaster && !deps.attendanceService && !deps.operationsService && db && typeof db.isConfigured === 'function' && db.isConfigured();
  const wfPg = usePg ? (deps.workforcePgRepo || createWorkforcePgRepo({ db })) : null;
  const wf = deps.workforceMaster || defaultWorkforce;
  const att = deps.attendanceService || defaultAttendance;
  const ops = deps.operationsService || defaultOperations;

  // --- Staff PWA Self-Scope (/api/v1/workforce/me/*) ---
  if (subPath === '/me/geofence-status' && method === 'GET') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = scope.staffId || authContext.actor.staffId;
    if (!staffId) {
      return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    }
    const today = (query && query.get('date')) || operationalCalendarService.formatIstDate();
    if (usePg) {
      const { createGeofencePgRepo } = require('../../db/repositories/geofencePgRepo');
      const gfRepo = createGeofencePgRepo({ db });
      const geofenceStatus = await gfRepo.getStaffGeofenceReadiness(staffId, today);
      return sendSuccess(res, { geofenceStatus, date: today, persistenceMode: 'postgresql' });
    }
    return sendSuccess(res, {
      date: today,
      geofenceStatus: {
        configured: false,
        status: 'not_configured',
        message: 'Your attendance location has not been configured. Please contact your supervisor.',
        checkinConfigured: false,
        checkoutConfigured: false
      }
    });
  }

  if (subPath === '/me/today' && method === 'GET') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = scope.staffId || authContext.actor.staffId;
    if (!staffId) {
      return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    }
    const today = (query && query.get('date')) || operationalCalendarService.formatIstDate();
    if (usePg) {
      const data = await wfPg.getMeToday({ staffId, date: today, scope });
      return sendSuccess(res, { ...data, persistenceMode: 'postgresql' });
    }
    const profile = wf.store.staff.has(staffId) ? wf.getStaffProfile({ staffId, scope }) : null;
    const myAttendance = att.listAttendance({ staffId, startDate: today, endDate: today, scope });
    const myAssignments = ops.listMyAssignments({ staffId, date: today });
    return sendSuccess(res, {
      date: today,
      profile: profile ? {
        id: profile.id,
        staffCode: profile.staffCode,
        fullName: profile.fullName,
        designationCode: profile.designationCode,
        status: profile.status,
        zoneId: profile.zoneId
      } : null,
      attendance: myAttendance[0] || null,
      assignments: myAssignments
    });
  }

  if (subPath === '/me/assignments' && method === 'GET') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = scope.staffId || authContext.actor.staffId;
    if (!staffId) {
      return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    }
    const date = query && query.get('date');
    if (usePg) {
      const assignments = await wfPg.listMeAssignments({ staffId, date, scope });
      return sendSuccess(res, { assignments, persistenceMode: 'postgresql' });
    }
    const assignments = ops.listMyAssignments({ staffId, date });
    return sendSuccess(res, { assignments });
  }

  if (method === 'POST' && subPath.startsWith('/me/assignments/') && subPath.endsWith('/accept')) {
    orgScopeService.assertPermission(scope, 'workforce.operations.self');
    const staffId = scope.staffId || authContext.actor.staffId;
    if (!staffId) {
      return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    }
    const assignmentId = subPath.slice('/me/assignments/'.length, -'/accept'.length);
    if (usePg) {
      const updated = await wfPg.acceptAssignment({ assignmentId, staffId, scope });
      return sendSuccess(res, { assignment: updated, persistenceMode: 'postgresql' });
    }
    const updated = ops.acceptAssignment({ assignmentId, staffId, scope });
    return sendSuccess(res, { assignment: updated });
  }

  if (method === 'POST' && subPath === '/me/attendance/checkin') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const body = await readJsonBody(req);
    const staffId = scope.staffId || authContext.actor.staffId;
    if (!staffId) {
      return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    }
    if (usePg) {
      const record = await wfPg.checkIn({
        staffId,
        attendanceDate: body.attendanceDate || operationalCalendarService.formatIstDate(),
        checkinAt: body.checkinAt || new Date().toISOString(),
        deviceId: body.deviceId || null,
        lat: body.lat ?? null,
        lng: body.lng ?? null,
        accuracyMeters: body.accuracyMeters ?? null,
        photoUrl: body.photoUrl || null,
        actor: actorName,
        scope
      });
      return sendSuccess(res, { attendance: record, persistenceMode: 'postgresql' }, 201);
    }
    const record = att.checkIn({
      staffId,
      attendanceDate: body.attendanceDate || operationalCalendarService.formatIstDate(),
      checkinAt: body.checkinAt || new Date().toISOString(),
      deviceId: body.deviceId || null,
      lat: body.lat ?? null,
      lng: body.lng ?? null,
      actor: actorName,
      scope
    });
    return sendSuccess(res, { attendance: record }, 201);
  }

  if (method === 'POST' && subPath === '/me/attendance/checkout') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const body = await readJsonBody(req);
    const staffId = scope.staffId || authContext.actor.staffId;
    if (!staffId) {
      return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    }
    if (usePg) {
      const record = await wfPg.checkOut({
        staffId,
        attendanceDate: body.attendanceDate || operationalCalendarService.formatIstDate(),
        checkoutAt: body.checkoutAt || new Date().toISOString(),
        deviceId: body.deviceId || null,
        lat: body.lat ?? null,
        lng: body.lng ?? null,
        accuracyMeters: body.accuracyMeters ?? null,
        photoUrl: body.photoUrl || null,
        outsideConfirmed: Boolean(body.outsideConfirmed),
        actor: actorName,
        scope
      });
      return sendSuccess(res, { attendance: record, persistenceMode: 'postgresql' });
    }
    const record = att.checkOut({
      staffId,
      attendanceDate: body.attendanceDate || operationalCalendarService.formatIstDate(),
      checkoutAt: body.checkoutAt || new Date().toISOString(),
      actor: actorName,
      scope
    });
    return sendSuccess(res, { attendance: record });
  }

  // --- Objective A: Workforce Master ---
  if (method === 'GET' && subPath === '/staff') {
    const params = {
      scope,
      businessUnitId: query && query.get('businessUnitId'),
      cityId: query && query.get('cityId'),
      zoneId: query && query.get('zoneId'),
      status: query && query.get('status')
    };
    if (usePg) {
      const staff = await wfPg.listStaff(params);
      return sendSuccess(res, { staff, persistenceMode: 'postgresql' });
    }
    const staff = wf.listStaff(params);
    return sendSuccess(res, { staff });
  }

  if (method === 'POST' && subPath === '/staff') {
    const body = await readJsonBody(req);
    if (usePg) {
      const created = await wfPg.registerStaff({ ...body, actor: actorName, scope });
      return sendSuccess(res, { ...created, persistenceMode: 'postgresql' }, 201);
    }
    const created = wf.registerStaff({ ...body, actor: actorName, scope });
    return sendSuccess(res, created, 201);
  }

  if (method === 'GET' && subPath.startsWith('/staff/') && subPath.endsWith('/kyc')) {
    const staffId = subPath.slice('/staff/'.length, -'/kyc'.length);
    if (usePg) {
      const documents = await wfPg.listKycDocuments({ staffId, scope });
      return sendSuccess(res, { documents, persistenceMode: 'postgresql' });
    }
    const documents = wf.listKycDocuments({ staffId, scope });
    return sendSuccess(res, { documents });
  }

  if (method === 'POST' && subPath.startsWith('/staff/') && subPath.endsWith('/kyc')) {
    const staffId = subPath.slice('/staff/'.length, -'/kyc'.length);
    const body = await readJsonBody(req);
    if (usePg) {
      const doc = await wfPg.addKycDocument({ ...body, staffId, actor: actorName, scope });
      return sendSuccess(res, { document: doc, persistenceMode: 'postgresql' }, 201);
    }
    const doc = wf.addKycDocument({ ...body, staffId, actor: actorName, scope });
    return sendSuccess(res, { document: doc }, 201);
  }

  if (method === 'POST' && subPath.startsWith('/staff/') && subPath.endsWith('/transfer')) {
    const staffId = subPath.slice('/staff/'.length, -'/transfer'.length);
    const body = await readJsonBody(req);
    if (usePg) {
      const result = await wfPg.transferStaff({ ...body, staffId, actor: actorName, scope });
      return sendSuccess(res, { ...result, persistenceMode: 'postgresql' });
    }
    const result = wf.transferStaff({ ...body, staffId, actor: actorName, scope });
    return sendSuccess(res, result);
  }

  if (method === 'POST' && subPath.startsWith('/staff/') && subPath.endsWith('/status')) {
    const staffId = subPath.slice('/staff/'.length, -'/status'.length);
    const body = await readJsonBody(req);
    if (usePg) {
      const staff = await wfPg.updateEmploymentState({ ...body, staffId, actor: actorName, scope });
      return sendSuccess(res, { staff, persistenceMode: 'postgresql' });
    }
    const staff = wf.updateEmploymentState({ ...body, staffId, actor: actorName, scope });
    return sendSuccess(res, { staff });
  }

  if (method === 'GET' && subPath.startsWith('/staff/')) {
    const staffId = subPath.slice('/staff/'.length);
    if (usePg) {
      const profile = await wfPg.getStaffProfile({ staffId, scope });
      return sendSuccess(res, { staff: profile, persistenceMode: 'postgresql' });
    }
    const profile = wf.getStaffProfile({ staffId, scope });
    return sendSuccess(res, { staff: profile });
  }

  // --- Objective B: Attendance & Shifts ---
  if (method === 'GET' && subPath === '/attendance') {
    orgScopeService.assertPermission(scope, 'workforce.staff.read');
    const params = {
      staffId: query && query.get('staffId'),
      businessUnitId: query && query.get('businessUnitId'),
      startDate: query && query.get('startDate'),
      endDate: query && query.get('endDate'),
      scope
    };
    if (usePg) {
      const records = await wfPg.listAttendance(params);
      return sendSuccess(res, { records, persistenceMode: 'postgresql' });
    }
    const records = att.listAttendance(params);
    return sendSuccess(res, { records });
  }

  if (method === 'POST' && subPath === '/shifts') {
    const body = await readJsonBody(req);
    if (usePg) {
      const shift = await wfPg.createShift({ ...body, scope });
      return sendSuccess(res, { shift, persistenceMode: 'postgresql' }, 201);
    }
    const shift = att.createShift({ ...body, scope });
    return sendSuccess(res, { shift }, 201);
  }

  if (method === 'POST' && subPath === '/attendance/override') {
    const body = await readJsonBody(req);
    if (usePg) {
      const record = await wfPg.overrideAttendance({ ...body, actor: actorName, scope });
      return sendSuccess(res, { attendance: record, persistenceMode: 'postgresql' });
    }
    const record = att.overrideAttendance({ ...body, actor: actorName, scope });
    return sendSuccess(res, { attendance: record });
  }

  if (method === 'POST' && subPath === '/attendance/verify') {
    const body = await readJsonBody(req);
    if (usePg) {
      const record = await wfPg.verifyAttendance({ ...body, actor: actorName, scope });
      return sendSuccess(res, { attendance: record, persistenceMode: 'postgresql' });
    }
    const record = att.verifyAttendance({ ...body, actor: actorName, scope });
    return sendSuccess(res, { attendance: record });
  }

  if (method === 'GET' && subPath === '/training-sessions') {
    orgScopeService.assertPermission(scope, 'ops.attendance.manage');
    const businessUnitId = query && query.get('businessUnitId');
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    const params = {
      staffId: query && query.get('staffId'),
      businessUnitId,
      scope
    };
    if (usePg) {
      const sessions = await wfPg.listTrainingSessions(params);
      return sendSuccess(res, { sessions, persistenceMode: 'postgresql' });
    }
    const sessions = att.listTrainingSessions(params);
    return sendSuccess(res, { sessions });
  }

  if (method === 'POST' && subPath === '/training-sessions') {
    const body = await readJsonBody(req);
    if (usePg) {
      const session = await wfPg.createTrainingSession({ ...body, actor: actorName, scope });
      return sendSuccess(res, { session, persistenceMode: 'postgresql' }, 201);
    }
    const session = att.createTrainingSession({ ...body, actor: actorName, scope });
    return sendSuccess(res, { session }, 201);
  }

  if (method === 'POST' && subPath.startsWith('/training-sessions/') && subPath.endsWith('/cancel')) {
    const sessionId = subPath.slice('/training-sessions/'.length, -'/cancel'.length);
    const body = await readJsonBody(req);
    if (usePg) {
      const session = await wfPg.cancelTrainingSession({ ...body, sessionId, actor: actorName, scope });
      return sendSuccess(res, { session, persistenceMode: 'postgresql' });
    }
    const session = att.cancelTrainingSession({ ...body, sessionId, actor: actorName, scope });
    return sendSuccess(res, { session });
  }

  if (method === 'GET' && subPath === '/leave-requests') {
    const params = {
      businessUnitId: query && query.get('businessUnitId'),
      cityId: query && query.get('cityId'),
      status: query && query.get('status'),
      staffId: query && query.get('staffId'),
      limit: query && query.get('limit') ? Number(query.get('limit')) : 100,
      offset: query && query.get('offset') ? Number(query.get('offset')) : 0,
      scope
    };
    if (usePg) {
      const result = await wfPg.listLeaveRequests(params);
      return sendSuccess(res, { ...result, persistenceMode: 'postgresql' });
    }
    if (typeof att.listLeaveRequests === 'function') {
      const leaveRequests = att.listLeaveRequests(params);
      return sendSuccess(res, { leaveRequests });
    }
    return sendSuccess(res, { leaveRequests: [] });
  }

  if (method === 'POST' && subPath === '/leave-requests') {
    const body = await readJsonBody(req);
    if (usePg) {
      const leaveRequest = await wfPg.requestLeave({ ...body, actor: actorName, scope });
      return sendSuccess(res, { leaveRequest, persistenceMode: 'postgresql' }, 201);
    }
    const leaveRequest = att.requestLeave({ ...body, actor: actorName, scope });
    return sendSuccess(res, { leaveRequest }, 201);
  }

  if (method === 'POST' && subPath.startsWith('/leave-requests/') && subPath.endsWith('/review')) {
    const leaveRequestId = subPath.slice('/leave-requests/'.length, -'/review'.length);
    const body = await readJsonBody(req);
    if (usePg) {
      const leaveRequest = await wfPg.reviewLeave({ ...body, leaveRequestId, actor: actorName, scope });
      return sendSuccess(res, { leaveRequest, persistenceMode: 'postgresql' });
    }
    const leaveRequest = att.reviewLeave({ ...body, leaveRequestId, actor: actorName, scope });
    return sendSuccess(res, { leaveRequest });
  }

  // --- Objective C: Staff Operations ---
  if (method === 'POST' && subPath === '/assignments') {
    const body = await readJsonBody(req);
    if (usePg) {
      const assignment = await wfPg.assignStaff({ ...body, actor: actorName, scope });
      return sendSuccess(res, { assignment, persistenceMode: 'postgresql' }, 201);
    }
    const assignment = ops.assignStaff({ ...body, actor: actorName, scope });
    return sendSuccess(res, { assignment }, 201);
  }

  if (method === 'POST' && subPath === '/substitutions') {
    const body = await readJsonBody(req);
    if (usePg) {
      const result = await wfPg.substituteWorkOccurrence({ ...body, actor: actorName, scope });
      return sendSuccess(res, { ...result, persistenceMode: 'postgresql' }, 201);
    }
    const result = ops.substituteWorkOccurrence({ ...body, actor: actorName, scope });
    return sendSuccess(res, result, 201);
  }

  if (method === 'GET' && subPath === '/unassigned-alerts') {
    orgScopeService.assertPermission(scope, 'workforce.staff.read');
    const params = {
      businessUnitId: query && query.get('businessUnitId'),
      cityId: query && query.get('cityId'),
      scheduledDate: query && query.get('date'),
      scope
    };
    if (usePg) {
      const alerts = await wfPg.listUnassignedWorkAlerts(params);
      return sendSuccess(res, { alerts, persistenceMode: 'postgresql' });
    }
    const alerts = ops.listUnassignedWorkAlerts(params);
    return sendSuccess(res, { alerts });
  }

  if (method === 'GET' && subPath === '/workload') {
    const params = {
      businessUnitId: query && query.get('businessUnitId'),
      date: query && query.get('date'),
      scope
    };
    if (usePg) {
      const workload = await wfPg.getWorkloadSummary(params);
      return sendSuccess(res, { workload, persistenceMode: 'postgresql' });
    }
    const workload = ops.getWorkloadSummary(params);
    return sendSuccess(res, { workload });
  }

  return false;
}

module.exports = {
  handleWorkforceRoute
};

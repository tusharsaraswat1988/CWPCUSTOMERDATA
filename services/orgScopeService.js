/**
 * Organization & Geography Scope Service (Package B — D-17 OWNER APPROVED)
 *
 * Enforces the 6-tier containment hierarchy:
 *   Business Unit -> City -> Zone -> Team -> Route -> Work Occurrence
 *
 * Governance State:
 *   D-17 Role & Permission Matrix is OWNER APPROVED (2026-12-16).
 */

const D17_POLICY_STATUS = 'OWNER_APPROVED';
const D17_APPROVED_AT = '2026-12-16';

const ROLE_ALIASES = Object.freeze({
  owner: 'superadmin',
  superadmin: 'superadmin',
  business_unit_admin: 'business_unit_admin',
  bu_admin: 'business_unit_admin',
  city_manager: 'city_manager',
  finance_admin: 'finance_admin',
  supervisor: 'supervisor',
  zone_lead: 'supervisor',
  team_lead: 'supervisor',
  team_leader: 'supervisor',
  cleaner: 'cleaner',
  field_staff: 'cleaner',
  staff: 'cleaner',
  customer: 'customer'
});

const APPROVED_ROLES = Object.freeze([
  'superadmin',
  'business_unit_admin',
  'city_manager',
  'finance_admin',
  'supervisor',
  'cleaner',
  'customer'
]);

/**
 * Centralized D-17 Authoritative Role-Permission Matrix.
 * Scope level indicates the minimum containment boundary required:
 *   'global' | 'bu' | 'city' | 'zone_team_route' | 'assigned_work' | 'self_customer'
 */
const D17_ROLE_PERMISSIONS = Object.freeze({
  superadmin: Object.freeze({
    'org.bu.manage': 'global',
    'org.city.manage': 'global',
    'org.zone.manage': 'global',
    'org.read': 'global',
    'admin.users.manage': 'global',
    'security.policy.manage': 'global',
    'security.lockdown.execute': 'global',
    'security.sessions.manage_all': 'global',
    'staff.manage': 'global',
    'staff.pin.reset': 'global',
    'crm.leads.read': 'global',
    'crm.leads.write': 'global',
    'crm.leads.transition': 'global',
    'crm.leads.convert': 'global',
    'crm.customers.read': 'global',
    'crm.customers.write': 'global',
    'crm.gstin.lookup': 'global',
    'crm.gstin.manage': 'global',
    'crm.asset.delete': 'global',
    'ops.bookings.manage': 'global',
    'ops.contracts.read': 'global',
    'ops.contracts.manage': 'global',
    'ops.routes.manage': 'global',
    'ops.work.execute': 'global',
    'ops.work.verify': 'global',
    'ops.attendance.manage': 'global',
    'finance.ar.view': 'global',
    'finance.payment.record': 'global',
    'finance.payment.verify': 'global',
    'finance.payment.allocate': 'global',
    'finance.payment.reverse': 'global',
    'finance.allocation.reverse': 'global',
    'finance.bill.draft.edit': 'global',
    'finance.bill.standard.issue': 'global',
    'finance.discount.apply': 'global',
    'finance.discount.approve': 'global',
    'finance.invoice.statutory.issue': 'global',
    'finance.invoice.cancel': 'global',
    'finance.writeoff.approve': 'global',
    'finance.customer_credit.apply': 'global',
    'finance.series.manage': 'global',
    'finance.branding.manage': 'global',
    'finance.refund.approve': 'global',
    'finance.refund.execute': 'global',
    'finance.gst.policy.manage': 'global',
    'workforce.leave.approve': 'global',
    'workforce.fuel.approve': 'global',
    'workforce.payroll.manage': 'global',
    'workforce.payroll.settled.edit': 'global',
    'workforce.staff.read': 'global',
    'workforce.staff.kyc.read': 'global',
    'workforce.staff.transfer': 'global',
    'workforce.attendance.verify': 'global',
    'workforce.attendance.override': 'global',
    'workforce.operations.assign': 'global',
    'workforce.operations.substitute': 'global',
    'workforce.compensation.manage': 'global',
    'workforce.payroll.view': 'global',
    'workforce.payroll.calculate': 'global',
    'workforce.payroll.approve': 'global',
    'workforce.payroll.finalize': 'global',
    'workforce.payroll.reverse': 'global',
    'workforce.payroll.settle': 'global',
    'comm.dashboard.read': 'global',
    'comm.routing.read': 'global',
    'comm.routing.write': 'global',
    'comm.logs.read': 'global',
    'comm.retry.execute': 'global',
    'comm.templates.read': 'global',
    'comm.templates.write': 'global',
    'comm.consent.read': 'global',
    'comm.consent.write': 'global',
    'comm.inbox.read': 'global',
    'comm.inbox.write': 'global',
    'comm.otp.security.read': 'global',
    'comm.otp.security.manage': 'global',
    'comm.worker.manage': 'global',
    'comm.campaign.bulk': 'global'
  }),
  business_unit_admin: Object.freeze({
    'org.zone.manage': 'bu',
    'org.read': 'bu',
    'staff.manage': 'bu',
    'crm.leads.read': 'bu',
    'crm.leads.write': 'bu',
    'crm.leads.transition': 'bu',
    'crm.leads.convert': 'bu',
    'crm.customers.read': 'bu',
    'ops.contracts.read': 'bu',
    'crm.customers.write': 'bu',
    'crm.gstin.lookup': 'bu',
    'crm.gstin.manage': 'bu',
    'crm.asset.delete': 'bu',
    'ops.bookings.manage': 'bu',
    'ops.contracts.read': 'bu',
    'ops.contracts.manage': 'bu',
    'ops.routes.manage': 'bu',
    'ops.work.verify': 'bu',
    'ops.attendance.manage': 'bu',
    'workforce.leave.approve': 'bu',
    'workforce.fuel.approve': 'bu',
    'workforce.staff.read': 'bu',
    'workforce.staff.kyc.read': 'bu',
    'workforce.staff.transfer': 'bu',
    'workforce.attendance.verify': 'bu',
    'workforce.attendance.override': 'bu',
    'workforce.operations.assign': 'bu',
    'workforce.operations.substitute': 'bu',
    'workforce.compensation.manage': 'bu',
    'workforce.payroll.view': 'bu',
    'workforce.payroll.calculate': 'bu',
    'comm.dashboard.read': 'bu',
    'comm.routing.read': 'bu',
    'comm.logs.read': 'bu',
    'comm.retry.execute': 'bu',
    'comm.templates.read': 'bu',
    'comm.consent.read': 'bu',
    'comm.consent.write': 'bu',
    'comm.inbox.read': 'bu',
    'comm.inbox.write': 'bu',
    'comm.otp.security.read': 'bu',
    'comm.campaign.bulk': 'bu'
  }),
  city_manager: Object.freeze({
    'org.zone.manage': 'city',
    'org.read': 'city',
    'staff.manage': 'city',
    'crm.leads.read': 'city',
    'crm.leads.write': 'city',
    'crm.leads.transition': 'city',
    'crm.leads.convert': 'city',
    'crm.customers.read': 'city',
    'crm.customers.write': 'city',
    'crm.gstin.lookup': 'city',
    'crm.asset.delete': 'city',
    'ops.bookings.manage': 'city',
    'ops.contracts.read': 'city',
    'ops.contracts.manage': 'city',
    'ops.routes.manage': 'city',
    'ops.work.verify': 'city',
    'ops.attendance.manage': 'city',
    'workforce.leave.approve': 'city',
    'workforce.fuel.approve': 'city',
    'workforce.staff.read': 'city',
    'workforce.staff.kyc.read': 'city',
    'workforce.attendance.verify': 'city',
    'workforce.attendance.override': 'city',
    'workforce.operations.assign': 'city',
    'workforce.operations.substitute': 'city',
    'workforce.payroll.view': 'city',
    'comm.dashboard.read': 'city',
    'comm.routing.read': 'city',
    'comm.logs.read': 'city',
    'comm.templates.read': 'city',
    'comm.consent.read': 'city',
    'comm.consent.write': 'city',
    'comm.inbox.read': 'city',
    'comm.inbox.write': 'city'
  }),
  finance_admin: Object.freeze({
    'org.read': 'bu',
    'crm.customers.read': 'bu',
    'crm.gstin.lookup': 'bu',
    'crm.gstin.manage': 'bu',
    'ops.contracts.read': 'bu',
    'finance.ar.view': 'bu',
    'finance.payment.record': 'bu',
    'finance.payment.verify': 'bu',
    'finance.payment.allocate': 'bu',
    'finance.payment.reverse': 'bu',
    'finance.allocation.reverse': 'bu',
    'finance.bill.draft.edit': 'bu',
    'finance.bill.standard.issue': 'bu',
    'finance.discount.approve': 'bu',
    'finance.invoice.statutory.issue': 'bu',
    'finance.invoice.cancel': 'bu',
    'finance.series.manage': 'bu',
    'finance.refund.approve': 'bu',
    'workforce.payroll.view': 'bu',
    'workforce.payroll.calculate': 'bu',
    'workforce.payroll.approve': 'bu',
    'workforce.payroll.finalize': 'bu',
    'workforce.payroll.settle': 'bu'
  }),
  supervisor: Object.freeze({
    'org.read': 'zone_team_route',
    'crm.leads.read': 'zone_team_route',
    'ops.contracts.read': 'zone_team_route',
    'ops.staff.progress.view': 'zone_team_route',
    'ops.work.verify': 'zone_team_route',
    'ops.exceptions.review': 'zone_team_route',
    'workforce.leave.approve': 'zone_team_route',
    'workforce.fuel.approve': 'zone_team_route',
    'workforce.staff.read': 'zone_team_route',
    'workforce.attendance.verify': 'zone_team_route',
    'workforce.operations.assign': 'zone_team_route',
    'workforce.operations.substitute': 'zone_team_route'
  }),
  cleaner: Object.freeze({
    'ops.work.execute': 'assigned_work',
    'ops.attendance.self': 'assigned_work',
    'workforce.leave.request': 'assigned_work',
    'workforce.fuel.request': 'assigned_work',
    'workforce.operations.self': 'assigned_work'
  }),
  customer: Object.freeze({
    'portal.self.read': 'self_customer',
    'portal.self.request': 'self_customer'
  })
});

function normalizeRole(rawRole) {
  const key = String(rawRole || '').toLowerCase().trim();
  return ROLE_ALIASES[key] || 'unknown';
}

function createForbiddenError(message, code = 'SCOPE_FORBIDDEN', details = null) {
  const err = new Error(message);
  err.statusCode = 403;
  err.code = code;
  if (details) err.details = details;
  return err;
}

/**
 * Validates parent-to-child containment across the 6-tier hierarchy.
 */
function assertContainmentChain({ businessUnit = null, city = null, zone = null, team = null, route = null, work = null } = {}) {
  if (businessUnit && city && city.business_unit_id && String(city.business_unit_id) !== String(businessUnit.id)) {
    throw createForbiddenError('City does not belong to the specified Business Unit', 'HIERARCHY_CONTAINMENT_VIOLATION');
  }
  if (city && zone && zone.city_id && String(zone.city_id) !== String(city.id)) {
    throw createForbiddenError('Zone does not belong to the specified City', 'HIERARCHY_CONTAINMENT_VIOLATION');
  }
  if (zone && route && route.zone_id && String(route.zone_id) !== String(zone.id)) {
    throw createForbiddenError('Route does not belong to the specified Zone', 'HIERARCHY_CONTAINMENT_VIOLATION');
  }
  if (city && route && route.city_id && String(route.city_id) !== String(city.id)) {
    throw createForbiddenError('Route does not belong to the specified City', 'HIERARCHY_CONTAINMENT_VIOLATION');
  }
  if (route && work && work.route_id && String(work.route_id) !== String(route.id)) {
    throw createForbiddenError('Work occurrence does not belong to the specified Route', 'HIERARCHY_CONTAINMENT_VIOLATION');
  }
  if (team && work && work.team_id && String(work.team_id) !== String(team.id)) {
    throw createForbiddenError('Work occurrence does not belong to the specified Team', 'HIERARCHY_CONTAINMENT_VIOLATION');
  }
  return true;
}

/**
 * Builds an authoritative actor scope strictly from verified server-side session & DB assignments.
 * Never infers sibling city access from Business Unit alone for city_manager.
 */
function buildActorScope(actor = {}) {
  const isStaffActor = actor.userType === 'staff' || actor.actorType === 'staff' || Boolean(actor.staffId && !actor.adminId && !actor.adminRole);
  const rawRole = actor.role || actor.adminRole || (isStaffActor ? 'staff' : '');
  const role = normalizeRole(rawRole);
  const isSuperadmin = role === 'superadmin';
  const toSet = (arr) => new Set((Array.isArray(arr) ? arr : []).filter(Boolean).map(String));
  const resolvedStaffId = actor.staffId || (isStaffActor ? (actor.staffCode || actor.id) : null) || null;

  return {
    actorType: actor.actorType || (isStaffActor ? 'staff' : 'admin'),
    actorId: actor.id || actor.adminId || resolvedStaffId || null,
    staffId: resolvedStaffId ? String(resolvedStaffId) : null,
    username: actor.username || actor.name || null,
    role,
    isSuperadmin,
    businessUnitIds: toSet(actor.businessUnitIds),
    cityIds: toSet(actor.cityIds),
    zoneIds: toSet(actor.zoneIds),
    teamIds: toSet(actor.teamIds),
    routeIds: toSet(actor.routeIds),
    assignedWorkIds: toSet(actor.assignedWorkIds),
    customerId: actor.customerId ? String(actor.customerId) : null
  };
}

function assertBusinessUnitAccess(scope, targetBusinessUnitId) {
  if (!scope || scope.role === 'unknown') throw createForbiddenError('Invalid or missing actor scope', 'ROLE_DENIED');
  if (scope.isSuperadmin) return true;
  if (!targetBusinessUnitId) {
    throw createForbiddenError('Business Unit scope is required', 'BU_SCOPE_REQUIRED');
  }
  if (!scope.businessUnitIds.has(String(targetBusinessUnitId))) {
    throw createForbiddenError('Access denied for target Business Unit', 'CROSS_BU_DENIED');
  }
  return true;
}

function assertCityAccess(scope, targetCityId, targetBusinessUnitId = null) {
  if (!scope || scope.role === 'unknown') throw createForbiddenError('Invalid or missing actor scope', 'ROLE_DENIED');
  if (scope.isSuperadmin) return true;
  if (scope.role === 'business_unit_admin' || scope.role === 'finance_admin') {
    if (!targetBusinessUnitId) {
      throw createForbiddenError('Business Unit context required for cross-city BU access', 'BU_SCOPE_REQUIRED');
    }
    return assertBusinessUnitAccess(scope, targetBusinessUnitId);
  }
  if (!targetCityId) {
    throw createForbiddenError('City scope is required', 'CITY_SCOPE_REQUIRED');
  }
  if (!scope.cityIds.has(String(targetCityId))) {
    throw createForbiddenError('Access denied for target City', 'CROSS_CITY_DENIED');
  }
  return true;
}

function assertZoneAccess(scope, targetZoneId, { targetCityId = null, targetBusinessUnitId = null } = {}) {
  if (!scope || scope.role === 'unknown') throw createForbiddenError('Invalid or missing actor scope', 'ROLE_DENIED');
  if (scope.isSuperadmin) return true;
  if (scope.role === 'business_unit_admin') {
    if (!targetBusinessUnitId) {
      throw createForbiddenError('Business Unit context required for zone access', 'BU_SCOPE_REQUIRED');
    }
    return assertBusinessUnitAccess(scope, targetBusinessUnitId);
  }
  if (scope.role === 'city_manager') {
    if (!targetCityId) {
      throw createForbiddenError('City context required for city_manager zone access', 'CITY_SCOPE_REQUIRED');
    }
    return assertCityAccess(scope, targetCityId, targetBusinessUnitId);
  }
  if (!targetZoneId) {
    throw createForbiddenError('Zone scope is required', 'ZONE_SCOPE_REQUIRED');
  }
  if (!scope.zoneIds.has(String(targetZoneId))) {
    throw createForbiddenError('Access denied for target Zone', 'UNAUTHORIZED_ZONE_DENIED');
  }
  return true;
}

function assertWorkAccess(scope, workRecord = {}) {
  if (!scope || scope.role === 'unknown') throw createForbiddenError('Invalid or missing actor scope', 'ROLE_DENIED');
  if (scope.isSuperadmin) return true;

  if (scope.role === 'finance_admin') {
    throw createForbiddenError('Finance admin cannot access operational work execution', 'ROLE_PERMISSION_DENIED');
  }

  if (workRecord.business_unit_id) {
    assertBusinessUnitAccess(scope, workRecord.business_unit_id);
  }

  if (scope.role === 'business_unit_admin') {
    return true;
  }

  if (scope.role === 'city_manager') {
    if (workRecord.city_id) {
      assertCityAccess(scope, workRecord.city_id, workRecord.business_unit_id || null);
    } else if (scope.cityIds.size === 0) {
      throw createForbiddenError('City manager has no assigned cities', 'CITY_SCOPE_REQUIRED');
    }
    return true;
  }

  if (scope.role === 'supervisor') {
    const zoneOk = workRecord.zone_id && scope.zoneIds.has(String(workRecord.zone_id));
    const teamOk = workRecord.team_id && scope.teamIds.has(String(workRecord.team_id));
    const routeOk = workRecord.route_id && scope.routeIds.has(String(workRecord.route_id));
    if (!zoneOk && !teamOk && !routeOk) {
      throw createForbiddenError('Supervisor access is limited to assigned zones, teams, or routes', 'UNAUTHORIZED_ZONE_DENIED');
    }
    return true;
  }

  if (scope.actorType === 'staff' || scope.role === 'cleaner') {
    const staffId = String(scope.actorId || '');
    const assignedStaffId = String(workRecord.assigned_staff_id || workRecord.staff_id || '');
    const workId = String(workRecord.id || '');
    const routeId = String(workRecord.route_id || '');

    const matchesStaff = staffId && assignedStaffId && staffId === assignedStaffId;
    const matchesWork = workId && scope.assignedWorkIds.has(workId);
    const matchesRoute = routeId && scope.routeIds.has(routeId);

    if (!matchesStaff && !matchesWork && !matchesRoute) {
      throw createForbiddenError('Staff access is limited to assigned work', 'UNASSIGNED_WORK_DENIED');
    }
    return true;
  }

  throw createForbiddenError('Role not authorized for work access', 'ROLE_PERMISSION_DENIED');
}

/**
 * Evaluates a D-17 approved permission for the actor's role and enforces fail-closed scope & threshold checks.
 */
function evaluatePermission(scope, permission, context = {}) {
  if (!scope || !scope.role || scope.role === 'unknown' || !D17_ROLE_PERMISSIONS[scope.role]) {
    return { allowed: false, code: 'ROLE_DENIED', reason: 'Unrecognized or missing role' };
  }

  const roleMap = D17_ROLE_PERMISSIONS[scope.role];
  const requiredBoundary = roleMap[permission];
  if (!requiredBoundary) {
    return {
      allowed: false,
      code: 'ROLE_PERMISSION_DENIED',
      reason: `Role '${scope.role}' is not granted '${permission}' under D-17`
    };
  }

  if (requiredBoundary === 'global') {
    return { allowed: true, boundary: 'global', policyStatus: D17_POLICY_STATUS };
  }

  // Refund approval threshold MUST fail closed until explicitly configured
  if (permission === 'finance.refund.approve' && scope.role !== 'superadmin') {
    const threshold = Number(context.maxRefundThreshold);
    const amount = Number(context.refundAmount ?? 0);
    if (!context.refundThresholdConfigured || !Number.isFinite(threshold) || threshold <= 0) {
      return {
        allowed: false,
        code: 'REFUND_THRESHOLD_NOT_CONFIGURED',
        reason: 'Refund threshold is not configured; failing closed for non-superadmin'
      };
    }
    if (amount > threshold) {
      return {
        allowed: false,
        code: 'REFUND_THRESHOLD_EXCEEDED',
        reason: `Refund amount ${amount} exceeds configured threshold ${threshold}`
      };
    }
  }

  if (requiredBoundary === 'bu') {
    if (scope.businessUnitIds.size === 0) {
      return { allowed: false, code: 'BU_SCOPE_REQUIRED', reason: 'No active Business Unit assignments' };
    }
    if (context.businessUnitId && !scope.businessUnitIds.has(String(context.businessUnitId))) {
      return { allowed: false, code: 'CROSS_BU_DENIED', reason: 'Target Business Unit is outside actor scope' };
    }
  }

  if (requiredBoundary === 'city') {
    if (scope.cityIds.size === 0) {
      return { allowed: false, code: 'CITY_SCOPE_REQUIRED', reason: 'No active City assignments' };
    }
    if (context.cityId && !scope.cityIds.has(String(context.cityId))) {
      return { allowed: false, code: 'CROSS_CITY_DENIED', reason: 'Target City is outside actor scope' };
    }
    if (context.businessUnitId && scope.businessUnitIds.size > 0 && !scope.businessUnitIds.has(String(context.businessUnitId))) {
      return { allowed: false, code: 'CROSS_BU_DENIED', reason: 'Target Business Unit is outside actor scope' };
    }
  }

  if (requiredBoundary === 'zone_team_route') {
    if (scope.zoneIds.size === 0 && scope.teamIds.size === 0 && scope.routeIds.size === 0) {
      return { allowed: false, code: 'ZONE_SCOPE_REQUIRED', reason: 'No active Zone, Team, or Route assignments' };
    }
    if (context.zoneId && !scope.zoneIds.has(String(context.zoneId))) {
      return { allowed: false, code: 'UNAUTHORIZED_ZONE_DENIED', reason: 'Target Zone is outside supervisor scope' };
    }
    if (context.routeId && !scope.routeIds.has(String(context.routeId))) {
      return { allowed: false, code: 'UNAUTHORIZED_ROUTE_DENIED', reason: 'Target Route is outside supervisor scope' };
    }
  }

  if (requiredBoundary === 'assigned_work') {
    if (context.workRecord) {
      try {
        assertWorkAccess(scope, context.workRecord);
      } catch (e) {
        return { allowed: false, code: e.code || 'UNASSIGNED_WORK_DENIED', reason: e.message };
      }
    }
  }

  if (requiredBoundary === 'self_customer') {
    if (!scope.customerId || (context.customerId && String(context.customerId) !== scope.customerId)) {
      return { allowed: false, code: 'CUSTOMER_SCOPE_DENIED', reason: 'Customer access restricted to own identity' };
    }
  }

  return { allowed: true, boundary: requiredBoundary, policyStatus: D17_POLICY_STATUS };
}

function assertPermission(scope, permission, context = {}) {
  const decision = evaluatePermission(scope, permission, context);
  if (!decision.allowed) {
    throw createForbiddenError(decision.reason, decision.code, { permission, role: scope && scope.role });
  }
  return decision;
}

// Backward-compatible alias for earlier Phase 2 tests
function evaluateD17Permission(roleOrScope, permission, context = {}) {
  const scope = (roleOrScope && typeof roleOrScope === 'object' && roleOrScope.role)
    ? roleOrScope
    : buildActorScope({ role: roleOrScope, businessUnitIds: context.businessUnitIds || ['*'], cityIds: context.cityIds || ['*'] });
  return evaluatePermission(scope, permission, context);
}

/**
 * Strips any client-supplied privilege escalation attributes before domain processing.
 */
function stripEscalationFields(payload = {}) {
  if (!payload || typeof payload !== 'object') return {};
  const cleaned = { ...payload };
  delete cleaned.role;
  delete cleaned.adminRole;
  delete cleaned.isSuperadmin;
  delete cleaned.authorizedBusinessUnitIds;
  delete cleaned.authorizedCityIds;
  delete cleaned.authorizedZoneIds;
  return cleaned;
}

module.exports = {
  D17_POLICY_STATUS,
  D17_APPROVED_AT,
  ROLE_ALIASES,
  APPROVED_ROLES,
  D17_ROLE_PERMISSIONS,
  normalizeRole,
  assertContainmentChain,
  buildActorScope,
  assertBusinessUnitAccess,
  assertCityAccess,
  assertZoneAccess,
  assertWorkAccess,
  evaluatePermission,
  assertPermission,
  evaluateD17Permission,
  stripEscalationFields
};

/**
 * =========================================================================
 * CWP Detailers & Motors - Route Management Service (BRD v1.0)
 * Manages DCC routes, route_stops (with global vehicle exclusivity),
 * and temporary route cover assignments (route_temp_assignments).
 * =========================================================================
 */

'use strict';

const db = require('../db/index');
const repos = require('../db/repositories/index');
const staffCapabilityService = require('./staffCapabilityService');

function isNeonActive() {
  const isNeonConf = typeof db.isConfigured === 'function' ? db.isConfigured() : (process.env.DB_PROVIDER === 'neon_postgresql');
  return Boolean(isNeonConf && process.env.NODE_ENV !== 'test' && !process.env.USE_LOCAL_ROUTES_TEST);
}

function makeErr(message, statusCode = 400) {
  return Object.assign(new Error(message), { statusCode });
}

const DCC_BOOKING_MATCH_SQL = `
  (
    b.frequency IN ('daily', 'alternate')
    OR EXISTS (
      SELECT 1 FROM public.services s
      WHERE s.id = b.service_id AND (s.category = 'dcc' OR s.name ILIKE '%Daily Car Cleaning%')
    )
    OR EXISTS (
      SELECT 1 FROM public.packages p
      WHERE p.id = b.package_id AND (p.name ILIKE '%DCC%' OR p.name ILIKE '%Daily Car Cleaning%')
    )
    OR EXISTS (
      SELECT 1 FROM public.package_items pi
      JOIN public.services s2 ON pi.service_id = s2.id
      WHERE pi.package_id = b.package_id AND (s2.category = 'dcc' OR s2.name ILIKE '%Daily Car Cleaning%')
    )
  )
`;

async function resolveActiveDccBookingIdForVehicle(vehicleId, runner = db) {
  if (!vehicleId || !isNeonActive()) return null;
  const res = await runner.query(
    `SELECT b.id
     FROM public.bookings b
     WHERE b.vehicle_id = $1
       AND b.status = 'active'
       AND b.asset_type = 'vehicle'
       AND ${DCC_BOOKING_MATCH_SQL}
     ORDER BY b.created_at DESC
     LIMIT 1`,
    [vehicleId]
  );
  return res.rows[0]?.id || null;
}

async function syncBookingStaffForRoute(routeId, staffId = null, runner = db) {
  if (!routeId || !isNeonActive()) return;
  await runner.query(
    `UPDATE public.bookings b
     SET assigned_dcc_staff_id = $2, updated_at = CURRENT_TIMESTAMP
     FROM public.route_stops rs
     WHERE rs.route_id = $1
       AND rs.is_active = TRUE
       AND b.status = 'active'
       AND b.asset_type = 'vehicle'
       AND (
         rs.booking_id = b.id
         OR (b.vehicle_id = rs.vehicle_id AND ${DCC_BOOKING_MATCH_SQL})
       )`,
    [routeId, staffId || null]
  );
}

async function syncBookingStaffForStop({ vehicleId = null, bookingId = null, staffId = null } = {}, runner = db) {
  if ((!vehicleId && !bookingId) || !isNeonActive()) return;
  await runner.query(
    `UPDATE public.bookings b
     SET assigned_dcc_staff_id = $1, updated_at = CURRENT_TIMESTAMP
     WHERE b.status = 'active'
       AND b.asset_type = 'vehicle'
       AND (
         ($2::uuid IS NOT NULL AND b.id = $2::uuid)
         OR ($3::uuid IS NOT NULL AND b.vehicle_id = $3::uuid AND ${DCC_BOOKING_MATCH_SQL})
       )`,
    [staffId || null, bookingId || null, vehicleId || null]
  );
}

async function resolveStaff(staffCodeOrId) {
  if (!staffCodeOrId) return null;
  const target = String(staffCodeOrId).trim();
  if (!target) return null;

  let staff = null;
  if (/^[0-9a-f]{8}-[0-9a-f]{4}/i.test(target) && repos.staff?.findById) {
    staff = await repos.staff.findById(target).catch(() => null);
  }
  if (!staff && repos.staff?.findByStaffCode) {
    staff = await repos.staff.findByStaffCode(target).catch(() => null);
  }
  if (!staff && repos.staff?.findAll) {
    const all = await repos.staff.findAll({ includeInactive: true }).catch(() => []);
    staff = (all || []).find(s =>
      s.id === target ||
      (s.staff_code && s.staff_code.toUpperCase() === target.toUpperCase()) ||
      (s.name && s.name.toLowerCase() === target.toLowerCase())
    ) || null;
  }
  return staff;
}

async function createRoute({
  name,
  routeName,
  routeCode,
  area = null,
  operationalArea = null,
  staffId = null,
  assignedStaffId = null,
  isActive = true,
  adminUser = 'admin'
} = {}) {
  const effName = String(name || routeName || routeCode || '').trim();
  if (!effName) {
    throw makeErr('Route name is required.', 400);
  }
  const effArea = (area !== undefined ? area : operationalArea) || 'Varanasi';
  const rawStaffId = staffId !== undefined ? staffId : assignedStaffId;

  let staffObj = null;
  if (rawStaffId) {
    staffObj = await resolveStaff(rawStaffId);
    if (!staffObj || !staffObj.is_active || !staffCapabilityService.isDccEligible(staffObj)) {
      throw makeErr('Route staff must be active with can_dcc=true.', 400);
    }
  }

  const created = await repos.routes.createRoute({
    name: effName,
    area: effArea,
    staffId: staffObj ? staffObj.id : null,
    isActive: isActive !== false
  });
  const route = await repos.routes.findById(created.id);

  if (isNeonActive() && repos.auditLogs?.logChange) {
    await repos.auditLogs.logChange({
      entityType: 'routes',
      entityId: created.id,
      action: 'create_route',
      changedBy: adminUser,
      afterState: { name: effName, area: effArea, staffId: staffObj?.id || null }
    }).catch(() => {});
  }

  return {
    ...route,
    success: true,
    route,
    message: `Route '${effName}' created successfully.`
  };
}

async function getRouteDetails(routeId) {
  if (!routeId) throw makeErr('Route ID is required.', 400);
  const route = await repos.routes.findById(routeId, { includeStops: true });
  if (!route) throw makeErr(`Route '${routeId}' not found.`, 404);
  return {
    success: true,
    ...route
  };
}

async function getAllRoutes(filters = {}) {
  const routes = await repos.routes.findAll(filters);
  return routes;
}

async function updateRoute(routeId, updates = {}, adminUser = 'admin') {
  if (!routeId) throw makeErr('Route ID is required.', 400);
  const existing = await repos.routes.findById(routeId, { includeStops: false });
  if (!existing) throw makeErr(`Route '${routeId}' not found.`, 404);

  await repos.routes.updateRoute(routeId, updates);
  const route = await repos.routes.findById(routeId);

  if (isNeonActive() && repos.auditLogs?.logChange) {
    await repos.auditLogs.logChange({
      entityType: 'routes',
      entityId: routeId,
      action: 'update_route',
      changedBy: adminUser,
      afterState: updates
    }).catch(() => {});
  }

  return {
    ...route,
    success: true,
    route
  };
}

async function setRouteStatus(routeId, status, adminUser = 'admin') {
  if (!routeId) throw makeErr('Route ID is required.', 400);
  const isActive = status !== false && String(status).toLowerCase() !== 'inactive' && String(status).toLowerCase() !== 'archived';
  return updateRoute(routeId, { isActive }, adminUser);
}

async function deleteRoute(routeId, adminUser = 'admin') {
  if (!routeId) throw makeErr('Route ID is required.', 400);
  const deleted = isNeonActive()
    ? await db.withTransaction(async (client) => {
        await syncBookingStaffForRoute(routeId, null, client);
        return repos.routes.deleteRoute(routeId, client);
      })
    : await repos.routes.deleteRoute(routeId);
  if (!deleted) throw makeErr(`Route '${routeId}' not found.`, 404);

  if (isNeonActive() && repos.auditLogs?.logChange) {
    await repos.auditLogs.logChange({
      entityType: 'routes',
      entityId: routeId,
      action: 'delete_route',
      changedBy: adminUser,
      afterState: { deleted: true }
    }).catch(() => {});
  }

  return { success: true };
}

async function assignStaffToRoute({ routeId, staffId, adminUser = 'admin' }) {
  if (!routeId || !staffId) throw makeErr('Route ID and Staff ID are required.', 400);
  const route = await repos.routes.findById(routeId, { includeStops: false });
  if (!route || !route.is_active) throw makeErr('Route not found', 404);

  const staff = await resolveStaff(staffId);
  if (!staff || !staff.is_active || !staffCapabilityService.isDccEligible(staff)) {
    throw makeErr('Assigned route staff must be active with can_dcc=true', 400);
  }

  if (isNeonActive()) {
    await db.withTransaction(async (client) => {
      await repos.routes.assignStaff(routeId, staff.id, client);
      await syncBookingStaffForRoute(routeId, staff.id, client);
    });
  } else {
    await repos.routes.assignStaff(routeId, staff.id);
  }
  await repos.dccDailyJobs.generateForDate(repos.routes.getTodayIstDate()).catch(() => {});
  const updated = await repos.routes.findById(routeId);

  return {
    success: true,
    route: updated,
    staffId: staff.id,
    staffName: staff.name
  };
}

async function unassignStaffFromRoute({ routeId, adminUser = 'admin' }) {
  if (!routeId) throw makeErr('Route ID is required.', 400);
  const route = await repos.routes.findById(routeId, { includeStops: false });
  if (!route || !route.is_active) throw makeErr('Route not found', 404);

  if (isNeonActive()) {
    await db.withTransaction(async (client) => {
      await repos.routes.assignStaff(routeId, null, client);
      await syncBookingStaffForRoute(routeId, null, client);
    });
  } else {
    await repos.routes.assignStaff(routeId, null);
  }
  const updated = await repos.routes.findById(routeId);
  return {
    success: true,
    route: updated
  };
}

async function addStopToRoute(params = {}) {
  const {
    routeId,
    vehicleId,
    bookingId = null,
    sequenceOrder = null
  } = params;
  if (!routeId || !vehicleId) {
    throw makeErr('routeId and vehicleId are required.', 400);
  }

  const route = await repos.routes.findById(routeId, { includeStops: false });
  if (!route || !route.is_active) throw makeErr('Route not found', 404);

  const veh = await repos.vehicles.findById(vehicleId);
  if (!veh) throw makeErr('Vehicle not found', 404);

  const existingStop = await repos.routes.findActiveStopByVehicleId(vehicleId);
  if (existingStop) {
    throw makeErr(`Vehicle ${veh.registration_no} is already assigned to route ${existingStop.route_name || existingStop.route_id}`, 409);
  }

  const stop = isNeonActive()
    ? await db.withTransaction(async (client) => {
        const resolvedBookingId = bookingId || await resolveActiveDccBookingIdForVehicle(vehicleId, client);
        const createdStop = await repos.routes.addStopToRoute({
          routeId,
          vehicleId,
          bookingId: resolvedBookingId,
          sequenceOrder
        }, client);
        await syncBookingStaffForStop({
          vehicleId,
          bookingId: resolvedBookingId,
          staffId: route.staff_id || null
        }, client);
        return createdStop;
      })
    : await repos.routes.addStopToRoute({
        routeId,
        vehicleId,
        bookingId,
        sequenceOrder
      });
  await repos.dccDailyJobs.generateForDate(repos.routes.getTodayIstDate(), { vehicleId }).catch(() => {});
  const updatedRoute = await repos.routes.findById(routeId);

  return {
    success: true,
    stop,
    route: updatedRoute
  };
}

async function removeStopFromRoute({ stopId }) {
  if (!stopId) throw makeErr('stopId is required.', 400);
  const removed = isNeonActive()
    ? await db.withTransaction(async (client) => {
        const deletedStop = await repos.routes.removeStopFromRoute(stopId, client);
        if (deletedStop) {
          await syncBookingStaffForStop({
            vehicleId: deletedStop.vehicle_id,
            bookingId: deletedStop.booking_id,
            staffId: null
          }, client);
        }
        return deletedStop;
      })
    : await repos.routes.removeStopFromRoute(stopId);
  if (!removed) throw makeErr('Route stop not found', 404);
  return { success: true };
}

async function moveStopBetweenRoutes({ sourceRouteId, targetRouteId, stopId, targetSequenceOrder = null }) {
  if (!stopId || !targetRouteId) {
    throw makeErr('Target Route ID and Stop ID are required.', 400);
  }
  const targetRoute = await repos.routes.findById(targetRouteId, { includeStops: false });
  if (!targetRoute || !targetRoute.is_active) throw makeErr('Target route not found', 404);

  const stop = isNeonActive()
    ? await db.withTransaction(async (client) => {
        const movedStop = await repos.routes.moveStopBetweenRoutes(stopId, targetRouteId, targetSequenceOrder, client);
        if (movedStop) {
          await syncBookingStaffForStop({
            vehicleId: movedStop.vehicle_id,
            bookingId: movedStop.booking_id,
            staffId: targetRoute.staff_id || null
          }, client);
        }
        return movedStop;
      })
    : await repos.routes.moveStopBetweenRoutes(stopId, targetRouteId, targetSequenceOrder);
  if (!stop) throw makeErr('Stop not found', 404);
  if (stop.vehicle_id) {
    await repos.dccDailyJobs.generateForDate(repos.routes.getTodayIstDate(), { vehicleId: stop.vehicle_id }).catch(() => {});
  }
  return { success: true, stop };
}

async function reorderRouteStops({ routeId, orderedStopIds = [] }) {
  if (!routeId) throw makeErr('Route ID is required.', 400);
  if (!Array.isArray(orderedStopIds) || orderedStopIds.length === 0) {
    throw makeErr('orderedStopIds array required', 400);
  }
  const route = await repos.routes.findById(routeId, { includeStops: false });
  if (!route || !route.is_active) throw makeErr('Route not found', 404);

  await repos.routes.reorderStops(routeId, orderedStopIds);
  const updatedRoute = await repos.routes.findById(routeId);
  return {
    success: true,
    route: updatedRoute
  };
}

async function moveStopInRoute({ routeId, stopId, direction = 'up' }) {
  if (!routeId || !stopId) throw makeErr('Route ID and Stop ID are required.', 400);
  const stops = await repos.routes.getStopsByRouteId(routeId);
  const idx = stops.findIndex(s => s.id === stopId);
  if (idx < 0) throw makeErr('Stop not found on route.', 404);

  const stopIds = stops.map(s => s.id);
  const [removed] = stopIds.splice(idx, 1);
  if (direction === 'top') stopIds.unshift(removed);
  else if (direction === 'bottom') stopIds.push(removed);
  else if (direction === 'up') stopIds.splice(Math.max(0, idx - 1), 0, removed);
  else if (direction === 'down') stopIds.splice(Math.min(stopIds.length, idx + 1), 0, removed);

  return reorderRouteStops({ routeId, orderedStopIds: stopIds });
}

async function getUnassignedDccVehicles() {
  if (!isNeonActive()) {
    return { success: true, count: 0, unassigned: [] };
  }
  const unassigned = await repos.routes.findUnassignedDccVehicles();
  const normalized = (unassigned || []).map(u => Object.assign({}, u, {
    vehicle_id: u.vehicle_id || u.id,
    subscription_id: u.subscription_id || u.booking_id || null,
    package_name: u.package_name || null
  }));
  return {
    success: true,
    count: normalized.length,
    unassigned: normalized
  };
}

async function getStaffRouteWorklist(staffCodeOrId, operationalDate = null) {
  const staff = await resolveStaff(staffCodeOrId);
  if (!staff) throw makeErr(`Staff '${staffCodeOrId}' not found.`, 404);
  if (!staff.is_active) throw makeErr('Staff account is deactivated.', 403);
  if (!staffCapabilityService.isDccEligible(staff)) {
    return { success: false, unauthorized: true, hasRoute: false, stops: [] };
  }
  const targetDate = operationalDate || repos.routes.getTodayIstDate();
  const jobs = await repos.dccDailyJobs.findByStaffAndDate(staff.id, targetDate);
  return {
    success: true,
    hasRoute: jobs.length > 0,
    staffId: staff.id,
    staffName: staff.name,
    staffCode: staff.staff_code,
    operationalDate: targetDate,
    totalStops: jobs.length,
    stops: jobs
  };
}

async function getStaffRouteView(staffCodeOrId, operationalDate = null) {
  return getStaffRouteWorklist(staffCodeOrId, operationalDate);
}

async function getDailyRouteReconciliation({ operationalDate = null, routeId = null } = {}) {
  const targetDate = operationalDate || repos.routes.getTodayIstDate();
  const routesList = await repos.routes.findAll({ istDate: targetDate });
  const filtered = routeId && routeId !== 'all' ? routesList.filter(r => r.id === routeId) : routesList;
  const unassignedVehs = await getUnassignedDccVehicles();
  return {
    success: true,
    operationalDate: targetDate,
    routes: filtered,
    unassignedDccVehicles: unassignedVehs.unassigned || []
  };
}

module.exports = {
  createRoute,
  getRouteDetails,
  getAllRoutes,
  updateRoute,
  setRouteStatus,
  deleteRoute,
  assignStaffToRoute,
  unassignStaffFromRoute,
  addStopToRoute,
  addRouteStop: addStopToRoute,
  removeStopFromRoute,
  removeRouteStop: removeStopFromRoute,
  moveStopBetweenRoutes,
  reorderRouteStops,
  moveStopInRoute,
  getUnassignedDccVehicles,
  getStaffRouteView,
  getStaffRouteWorklist,
  getDailyRouteReconciliation
};

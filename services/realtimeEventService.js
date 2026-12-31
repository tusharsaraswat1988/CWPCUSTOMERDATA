/**
 * Canonical Realtime SSE & Push Event Service (B7-B1)
 *
 * Extracted from server.js: manages Admin SSE clients, Web Push dispatch,
 * persistent admin notifications, and authoritative Daily Clean / Special Job
 * event broadcasting backed by PostgreSQL repositories.
 */
'use strict';

const db = require('../db/index');
const repos = require('../db/repositories/index');
const adminPushService = require('./adminPushService');
const staffPushService = require('./staffPushService');

const adminRealtimeClients = new Set();
// Map<string, Set<import('http').ServerResponse>> keyed by staffCode or staffId
const staffRealtimeClients = new Map();
function staffKeys(staffId, staffCode) { return [staffId && "id:"+String(staffId), staffCode && "code:"+String(staffCode)].filter(Boolean); }
function staffTargets(staffId, staffCode) {
  const keys = staffKeys(staffId, staffCode);
  return new Set(keys.flatMap(key=>Array.from(staffRealtimeClients.get(key)||[])));
}

function registerStaffClient(res, { staffId = null, staffCode = null } = {}) {
  const keys = staffKeys(staffId, staffCode);
  for (const key of keys) {
    if (!staffRealtimeClients.has(key)) staffRealtimeClients.set(key, new Set());
    staffRealtimeClients.get(key).add(res);
  }
  return () => {
    for (const key of keys) {
      const set = staffRealtimeClients.get(key);
      if (set) {
        set.delete(res);
        if (set.size === 0) staffRealtimeClients.delete(key);
      }
    }
  };
}

function isDccCategory(cat) {
  const c = String(cat || '').toLowerCase().trim();
  return c === 'dcc' || c === 'daily_car_cleaning';
}

async function emitStaffNewBookingNotification(details = {}) {
  try {
    const staffId = details.staffId || details.assignedStaffId || null;
    const staffCode = details.staffCode || details.assignedStaffCode || null;
    if (!staffId && !staffCode) return null;

    const category = details.serviceCategory || details.service_category || '';
    if (isDccCategory(category)) {
      return null; // Explicitly exclude automatic DCC daily assignments
    }

    const jobId = details.jobId || details.id || null;
    let enriched = null;
    if (db.isConfigured() && jobId && repos.serviceJobs && typeof repos.serviceJobs.findById === 'function') {
      try {
        enriched = await repos.serviceJobs.findById(jobId);
      } catch (_) {}
    }

    if (enriched && isDccCategory(enriched.service_category || enriched.serviceCategory)) {
      return null;
    }

    const targetStaffId = staffId || enriched?.assigned_staff_id || null;
    const targetStaffCode = staffCode || enriched?.assigned_staff_code || null;
    const eventId = details.eventId || `evt_stf_bkg_${jobId || Date.now()}_${Date.now()}`;
    const eventData = {
      eventId,
      type: 'STAFF_NEW_BOOKING',
      jobId: jobId ? String(jobId) : null,
      serviceCategory: category || enriched?.service_category || 'car_wash',
      serviceType: details.serviceType || enriched?.service_name || enriched?.service_category || 'Service Job',
      customerName: details.customerName || enriched?.customer_name || 'Customer',
      vehicle: details.vehicle || enriched?.registration_no || '',
      address: details.address || enriched?.address_text || '',
      scheduledDate: details.scheduledDate || enriched?.scheduled_date || null,
      timestamp: new Date().toISOString(),
    };

    const payloadStr = JSON.stringify({
      type: 'STAFF_NEW_BOOKING',
      data: eventData,
      timestamp: eventData.timestamp,
    });
    const sseMsg = `event: message\ndata: ${payloadStr}\n\n`;

    const targets = staffTargets(targetStaffId, targetStaffCode);
    for (const clientRes of targets) {
      try {
        if (clientRes.destroyed || clientRes.writableEnded) continue;
      clientRes.write(sseMsg);
      } catch (_) {
        // Cleanup handled on close
      }
    }

    const pushTitle = `New Booking: ${eventData.serviceType}`;
    const pushBodyParts = [eventData.customerName, eventData.vehicle, eventData.scheduledDate].filter(Boolean);
    staffPushService
      .sendPushToStaff({
        staffId: targetStaffId,
        staffCode: targetStaffCode,
        payload: {
          title: pushTitle,
          body: pushBodyParts.join(' · ') || 'A new service booking has been assigned to you.',
          jobId: eventData.jobId,
          eventId,
          tag: eventData.jobId ? `staff-booking-${eventData.jobId}` : eventId,
          url: eventData.jobId ? `/staff/jobs?tab=special&jobId=${encodeURIComponent(eventData.jobId)}` : '/staff/jobs?tab=special',
        },
      })
      .catch(() => {});

    return eventData;
  } catch (err) {
    console.warn('[StaffNotif] Non-blocking emit skipped:', err.message);
    return null;
  }
}

function broadcastAdminRealtimeEvent(eventType, eventData = {}) {
  const enrichedData = {
    eventId: eventData.eventId || `evt_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
    type: eventType,
    category: eventData.category || (eventType === 'DAILY_CLEAN_CHANGED' ? 'daily_cleaning' : (eventType === 'SPECIAL_JOB_CHANGED' ? 'other_cleaning' : 'general')),
    tab: eventData.tab || (eventType === 'DAILY_CLEAN_CHANGED' ? 'cleanReports' : (eventType === 'SPECIAL_JOB_CHANGED' ? 'specialJobs' : '')),
    timestamp: eventData.timestamp || new Date().toISOString(),
    ...eventData
  };

  adminPushService.sendPushToAllAdmins(eventType, enrichedData).catch(() => {});

  if (adminRealtimeClients.size === 0) return;
  const payload = JSON.stringify({
    type: eventType,
    data: enrichedData,
    timestamp: enrichedData.timestamp
  });
  const sseMessage = `event: message\ndata: ${payload}\n\n`;
  for (const clientRes of adminRealtimeClients) {
    try {
      clientRes.write(sseMessage);
    } catch (_) {
      adminRealtimeClients.delete(clientRes);
    }
  }
}

async function emitAdminNotification(opts = {}) {
  if (!db.isConfigured() || !repos.notifications || typeof repos.notifications.createNotification !== 'function') {
    return null;
  }
  try {
    const ready = await repos.notifications.checkReadiness();
    if (!ready) return null;
    const created = await repos.notifications.createNotification(opts);
    if (created && created.notification && !created.deduped) {
      broadcastAdminRealtimeEvent('ADMIN_NOTIFICATION', {
        notificationId: created.notification.id,
        category: created.notification.category,
        severity: created.notification.severity,
        title: created.notification.title
      });
    }
    return created;
  } catch (err) {
    console.warn('[Notification] Non-blocking emit skipped:', err.message);
    return null;
  }
}

async function broadcastAuthoritativeDailyCleanEvent(action, details = {}) {
  try {
    if (details.idempotent) return;
    let staffName = details.staffName || null;
    let staffCode = details.staffCode || null;
    let customerName = details.customerName || null;
    let vehicleNumber = details.vehicleNumber || null;
    let serviceName = details.serviceName || 'Daily Car Cleaning';
    let status = details.status || (action === 'car_not_present' ? 'car_not_present' : 'completed');
    const logId = details.logId || details.reportId || (details.log && details.log.id);

    if (db.isConfigured() && logId) {
      try {
        const enriched = await repos.dccDailyJobs.findById(logId);
        if (enriched) {
          staffName = enriched.staff_name || staffName;
          staffCode = enriched.staff_code || staffCode;
          customerName = enriched.customer_name || customerName;
          vehicleNumber = enriched.registration_no || vehicleNumber;
          status = enriched.status || status;
          if (enriched.package_name) serviceName = enriched.package_name;
        }
      } catch (_) {}
    }

    const isException = action === 'car_not_present' || action === 'customer_absent' || status === 'car_not_present' || details.isCarNotPresent;
    const effectiveAction = isException ? 'car_not_present' : (action || 'recorded');

    const eventData = {
      eventId: details.clientMutationId ? `evt_dcc_${details.clientMutationId}` : `evt_dcc_${logId || Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      category: 'daily_cleaning',
      action: effectiveAction,
      staffName: staffName || details.staffName || 'Staff Member',
      staffCode: staffCode || details.staffCode || '',
      customerName: customerName || details.customerName || 'Customer',
      vehicleNumber: vehicleNumber || details.vehicleNumber || '',
      serviceName,
      recordId: logId || '',
      reportId: logId || '',
      logId: logId || '',
      log: details.log || null,
      clientMutationId: details.clientMutationId || null,
      status,
      serviceDate: details.serviceDate || repos.dccDailyJobs?.computeIstServiceDate?.(new Date().toISOString()) || new Date().toISOString().split('T')[0],
      tab: 'cleanReports',
      timestamp: new Date().toISOString(),
      isStaffAction: Boolean(details.isStaffAction !== false)
    };
    broadcastAdminRealtimeEvent('DAILY_CLEAN_CHANGED', eventData);
  } catch (err) {
    console.error('broadcastAuthoritativeDailyCleanEvent error:', err.message);
  }
}

async function broadcastAuthoritativeSpecialJobEvent(action, details = {}) {
  try {
    if (details.idempotent) return;
    const jobId = details.jobId || (details.job && details.job.id);
    let staffName = details.staffName || null;
    let staffCode = details.staffCode || null;
    let customerName = details.customerName || null;
    let vehicleNumber = details.vehicleNumber || null;
    let serviceName = details.serviceName || null;
    let status = details.status || (action === 'started' ? 'in_progress' : (action === 'completed' ? 'completed' : action));

    if (db.isConfigured() && jobId) {
      try {
        const enriched = await repos.serviceJobs.findById(jobId);
        if (enriched) {
          staffName = enriched.assigned_staff_name || staffName;
          staffCode = enriched.assigned_staff_code || staffCode;
          customerName = enriched.customer_name || customerName;
          vehicleNumber = enriched.registration_no || vehicleNumber;
          serviceName = enriched.service_type || serviceName;
          if (!details.status && action !== 'started' && action !== 'completed') {
            status = enriched.status || status;
          }
        }
      } catch (_) {}
    }

    const eventData = {
      eventId: details.clientMutationId ? `evt_job_${details.clientMutationId}` : `evt_job_${jobId}_${action}_${Date.now()}`,
      category: 'other_cleaning',
      action,
      staffName: staffName || details.staffName || 'Staff Member',
      staffCode: staffCode || details.staffCode || '',
      customerName: customerName || details.customerName || 'Customer',
      vehicleNumber: vehicleNumber || details.vehicleNumber || '',
      serviceName: serviceName || 'Special Cleaning Job',
      recordId: jobId || '',
      jobId: jobId || '',
      clientMutationId: details.clientMutationId || null,
      status,
      reason: details.reason || '',
      tab: 'specialJobs',
      timestamp: new Date().toISOString(),
      isStaffAction: Boolean(details.isStaffAction !== false)
    };
    broadcastAdminRealtimeEvent('SPECIAL_JOB_CHANGED', eventData);
  } catch (err) {
    console.error('broadcastAuthoritativeSpecialJobEvent error:', err.message);
  }
}

function emitStaffEvent({ staffId = null, staffCode = null, type, data = {} } = {}) {
  if (!type || (!staffId && !staffCode)) return 0;
  const timestamp = data.timestamp || new Date().toISOString();
  const messages = {STAFF_JOB_REMOVED:"Work assignment changed",STAFF_JOB_CANCELLED:"Work cancelled",STAFF_JOB_RESCHEDULED:"Work schedule updated",STAFF_SHIFT_CHANGED:"Duty timing updated",STAFF_LEAVE_REVIEWED:"Leave request updated",STAFF_ROUTE_CHANGED:"Cleaning route updated"};
  if(messages[type]) {
    data = {...data,eventId:data.eventId || require("node:crypto").randomUUID()};
    if(staffId) staffPushService.sendPushToStaff({staffId,payload:{title:"CWP Staff",body:messages[type],eventId:data.eventId,tag:data.eventId,url:["STAFF_SHIFT_CHANGED","STAFF_LEAVE_REVIEWED"].includes(type)?"/staff/attendance":"/staff/jobs"}}).catch(()=>{});
  }
  const payloadStr = JSON.stringify({ type, data, timestamp });
  const sseMsg = `event: message\ndata: ${payloadStr}\n\n`;
  const targets = staffTargets(staffId, staffCode);
  let written = 0;
  for (const clientRes of targets) {
    try {
      if (clientRes.destroyed || clientRes.writableEnded) continue;
      clientRes.write(sseMsg);
      written += 1;
    } catch (_) {
      // Cleanup handled on close
    }
  }
  return written;
}

/**
 * Gracefully terminates all open Admin and Staff SSE streams during container
 * shutdown so Railway rolling deploys exit cleanly before the SIGTERM timeout (DEF-P2-02).
 */
function closeAllClients() {
  let closed = 0;
  const endClient = (clientRes) => {
    if (!clientRes || clientRes.destroyed || clientRes.writableEnded) return;
    try {
      clientRes.write(': server-shutdown\n\n');
      clientRes.end();
      closed += 1;
    } catch (_) {
      try { clientRes.destroy(); } catch (__) {}
    }
  };
  for (const clientRes of adminRealtimeClients) {
    endClient(clientRes);
  }
  adminRealtimeClients.clear();
  for (const set of staffRealtimeClients.values()) {
    for (const clientRes of set) {
      endClient(clientRes);
    }
    set.clear();
  }
  staffRealtimeClients.clear();
  return closed;
}

module.exports = {
  adminRealtimeClients,
  staffRealtimeClients,
  registerStaffClient,
  closeAllClients,
  emitStaffEvent,
  broadcastAdminRealtimeEvent,
  emitStaffNewBookingNotification,
  emitAdminNotification,
  broadcastAuthoritativeDailyCleanEvent,
  broadcastAuthoritativeSpecialJobEvent
};

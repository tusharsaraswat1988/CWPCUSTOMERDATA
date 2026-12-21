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

const adminRealtimeClients = new Set();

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

module.exports = {
  adminRealtimeClients,
  broadcastAdminRealtimeEvent,
  emitAdminNotification,
  broadcastAuthoritativeDailyCleanEvent,
  broadcastAuthoritativeSpecialJobEvent
};

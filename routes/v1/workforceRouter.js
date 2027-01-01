/**
 * /api/v1/workforce Domain Router (Phase 7 — Objectives A, B, C, G)
 *
 * Enforces D-17 RBAC across Superadmin, BU Admin, City Manager, Supervisor,
 * and Cleaner (/me/* self-scope for Staff PWA without financial exposure).
 */
'use strict';

const adminStepUpService = require('../../services/adminStepUpService');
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
  if (subPath === '/me/events' && method === 'GET') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = scope.staffId || authContext.actor.staffId || null;
    const staffCode = authContext.actor.staffCode || null;
    if (!staffId && !staffCode) {
      return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    }
    const realtimeEventService = deps.realtimeEventService || require('../../services/realtimeEventService');
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write(`: connected\n\n`);
    const unregister = realtimeEventService.registerStaffClient(res, { staffId, staffCode });
    const keepAlive = setInterval(() => {
      try {
        res.write(`: ping ${Date.now()}\n\n`);
      } catch {
        clearInterval(keepAlive);
        unregister();
      }
    }, 25000);
    if (typeof keepAlive.unref === 'function') keepAlive.unref();
    const cleanup = () => { clearInterval(keepAlive); unregister(); };
    res.once('close', cleanup);
    res.once('error', cleanup);
    const maxLifetime = setTimeout(() => { cleanup(); res.end(); }, 15 * 60 * 1000);
    if (typeof maxLifetime.unref === 'function') maxLifetime.unref();
    res.once('close', () => clearTimeout(maxLifetime));
    return true;
  }

  if (subPath === '/me/push/vapid-key' && method === 'GET') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffPushService = deps.staffPushService || require('../../services/staffPushService');
    const publicKey = await staffPushService.getPublicKey();
    return sendSuccess(res, { publicKey });
  }

  if (subPath === '/me/push/subscribe' && method === 'POST') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = authContext.actor.staffId || null;
    const staffCode = authContext.actor.staffCode || scope.staffId;
    if (!staffCode) return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    const body = await readJsonBody(req);
    const staffPushService = deps.staffPushService || require('../../services/staffPushService');
    const result = await staffPushService.subscribe({
      staffId,
      staffCode,
      subscription: body.subscription || body,
      deviceLabel: body.deviceLabel || '',
      userAgent: (req.headers && req.headers['user-agent']) || '',
    });
    return sendSuccess(res, result, 201);
  }

  if (subPath === '/me/push/unsubscribe' && method === 'POST') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffCode = authContext.actor.staffCode || scope.staffId;
    if (!staffCode) return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    const body = await readJsonBody(req);
    const staffPushService = deps.staffPushService || require('../../services/staffPushService');
    const result = await staffPushService.unsubscribe({ staffCode, endpoint: body.endpoint });
    return sendSuccess(res, result);
  }

  if (subPath === '/me/photo' && method === 'POST') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = authContext.actor.staffId || scope.staffId || authContext.actor.staffCode;
    if (!staffId) return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    const body = await readJsonBody(req, 10 * 1024 * 1024);
    if (!body || !body.photoBase64) {
      return sendError(res, 'photoBase64 is required', 400, 'VALIDATION_ERROR');
    }
    const mediaUploadService = deps.mediaUploadService || require('../../services/mediaUploadService');
    const photoUrl = await mediaUploadService.uploadToCloudinary({
      base64: body.photoBase64,
      mimeType: body.mimeType || 'image/jpeg',
    });
    if (!photoUrl) return sendError(res, 'Failed to store profile photo', 502, 'UPLOAD_FAILED');
    if (usePg) {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(staffId));
      const upd = await db.query(
        isUuid
          ? `UPDATE public.staff SET photo_url = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1::uuid RETURNING id, staff_code, photo_url`
          : `UPDATE public.staff SET photo_url = $2, updated_at = CURRENT_TIMESTAMP WHERE UPPER(staff_code) = UPPER($1) RETURNING id, staff_code, photo_url`,
        [String(staffId), photoUrl]
      );
      if (!upd.rows[0]) return sendError(res, 'Staff member not found', 404, 'NOT_FOUND');
      return sendSuccess(res, { photoUrl: upd.rows[0].photo_url, staffId: upd.rows[0].staff_code });
    }
    return sendSuccess(res, { photoUrl, staffId });
  }

  if (subPath === '/me/attendance' && method === 'GET') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = scope.staffId || authContext.actor.staffCode || authContext.actor.staffId;
    if (!staffId) return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    const staffAttendanceService = deps.staffAttendanceService || require('../../services/staffAttendanceService');
    const statusRes = await staffAttendanceService.getStaffAttendanceStatus(staffId);
    return sendSuccess(res, statusRes);
  }

  if (subPath === '/me/attendance/month' && method === 'GET') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = scope.staffId || authContext.actor.staffId || authContext.actor.staffCode;
    if (scope.actorType !== 'staff' || !staffId) return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    if (query && query.has('staffId')) return sendError(res, 'Staff identity cannot be selected', 400, 'VALIDATION_ERROR');
    if (!usePg) return sendError(res, 'Attendance records unavailable', 503, 'PERSISTENCE_UNAVAILABLE');
    const report = await wfPg.getStaffMonthlyAttendanceReport({ staffId, month: query?.get('month'), scope, selfView: true });
    const days = report.days.map(d => ({
      date: d.date, category: d.category, isFuture: d.isFuture,
      halfDay: d.payrollStatus === 'half', checkinAt: d.checkinAt, checkoutAt: d.checkoutAt,
      shiftStart: d.shiftStart, shiftEnd: d.shiftEnd, verificationStatus: d.verificationStatus,
      workedMinutes: d.payrollEligibleMinutes,
    }));
    res.setHeader('Cache-Control', 'private, no-store');
    return sendSuccess(res, { month: report.month, todayIst: report.todayIst, days });
  }

  // --- Smart Attendance Reminder Assistant (STAFF-ATTENDANCE-VOICE-01, D-18 zero payroll) ---
  if (subPath === '/me/attendance-reminders/status' && method === 'GET') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = authContext.actor.staffId || scope.staffId || authContext.actor.staffCode;
    if (!staffId) return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    const reminderSubsystem = deps.attendanceReminderSubsystem || require('../../services/attendanceReminder').getDefaultAttendanceReminderSubsystem();
    const statusRes = await reminderSubsystem.getStaffAssistantStatus({ staffIdOrCode: staffId });
    return sendSuccess(res, statusRes);
  }

  if (subPath === '/me/attendance-reminders/morning-check' && method === 'POST') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = authContext.actor.staffId || scope.staffId || authContext.actor.staffCode;
    if (!staffId) return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    const reminderSubsystem = deps.attendanceReminderSubsystem || require('../../services/attendanceReminder').getDefaultAttendanceReminderSubsystem();
    const result = await reminderSubsystem.scheduler.evaluateAndDispatchMorningForStaff({ staffIdOrCode: staffId });
    return sendSuccess(res, result);
  }

  if (subPath === '/me/attendance-reminders/acknowledge' && method === 'POST') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = authContext.actor.staffId || scope.staffId || null;
    const staffCode = authContext.actor.staffCode || scope.staffId || null;
    if (!staffId && !staffCode) return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    const body = await readJsonBody(req);
    if (!body || !body.reminderId) {
      return sendError(res, 'reminderId is required', 400, 'VALIDATION_ERROR');
    }
    const reminderSubsystem = deps.attendanceReminderSubsystem || require('../../services/attendanceReminder').getDefaultAttendanceReminderSubsystem();
    const ack = reminderSubsystem.scheduler.acknowledgeReminder({
      staffId,
      staffCode,
      reminderId: String(body.reminderId),
      displayed: Boolean(body.displayed),
      voicePlayed: Boolean(body.voicePlayed),
      voiceError: body.voiceError || null,
    });
    if (!ack.ok) {
      return sendError(res, ack.error, ack.statusCode || 400, ack.code || 'REMINDER_ACK_FAILED');
    }
    return sendSuccess(res, ack);
  }

  if (subPath === '/attendance-reminders/metrics' && method === 'GET') {
    orgScopeService.assertPermission(scope, 'workforce.staff.read');
    const operationalDate = (query && query.get('date')) || operationalCalendarService.formatIstDate();
    const reminderSubsystem = deps.attendanceReminderSubsystem || require('../../services/attendanceReminder').getDefaultAttendanceReminderSubsystem();
    const pushSchemaReady = await (deps.staffPushService || require('../../services/staffPushService')).ensureSchema().catch(() => false);
    const metrics = reminderSubsystem.stateStore.getMetrics({
      operationalDate,
      businessUnitIds: scope.isSuperadmin ? null : Array.from(scope.businessUnitIds || []),
      cityIds: scope.isSuperadmin ? null : Array.from(scope.cityIds || []),
    });
    return sendSuccess(res, {
      ...metrics,
      pushSchemaReady: Boolean(pushSchemaReady),
    });
  }

  const stopNoticeAckMatch=subPath.match(/^\/me\/dcc-stop-notices\/([0-9a-f-]{36})\/ack$/i);
  if(method==='POST'&&stopNoticeAckMatch){
    orgScopeService.assertPermission(scope,'ops.attendance.self');
    const staffIdentity=scope.staffId||authContext.actor.staffId||authContext.actor.staffCode;
    if(!staffIdentity) return sendError(res,'Authenticated staff identity required',403,'STAFF_IDENTITY_REQUIRED');
    const repos=require('../../db/repositories/index');
    const staff=/^[0-9a-f]{8}-/i.test(String(staffIdentity))?await repos.staff.findById(staffIdentity):await repos.staff.findByStaffCode(staffIdentity);
    if(!staff?.is_active) return sendError(res,'Staff identity not active',403,'STAFF_IDENTITY_REQUIRED');
    const body=await readJsonBody(req);
    const result=await db.withTransaction(client=>require('../../services/dccStopNoticeService').acknowledgeStopNotice(client,{staffId:staff.id,noticeId:stopNoticeAckMatch[1],expectedDate:body.serviceDate}));
    return sendSuccess(res,result);
  }

  if (subPath === '/me/roster' && method === 'GET') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = scope.staffId || authContext.actor.staffCode || authContext.actor.staffId;
    if (!staffId) return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    const staffPortalService = deps.staffPortalService || require('../../services/staffPortalService');
    const staffData = await staffPortalService.getStaffData(staffId);
    return sendSuccess(res, { ...staffData, unchanged: false });
  }

  if (subPath === '/me/history' && method === 'GET') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = scope.staffId || authContext.actor.staffCode || authContext.actor.staffId;
    if (!staffId) return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    const staffPortalService = deps.staffPortalService || require('../../services/staffPortalService');
    const serviceCategory = query ? (query.get('serviceCategory') || null) : null;
    const dateFrom = query ? (query.get('dateFrom') || null) : null;
    const dateTo = query ? (query.get('dateTo') || null) : null;
    const limit = query && query.get('limit') ? Math.min(500, Math.max(1, Number(query.get('limit')))) : 50;
    const offset = query && query.get('offset') ? Math.max(0, Number(query.get('offset'))) : 0;
    const histRes = await staffPortalService.getStaffServiceHistory(staffId, { serviceCategory, dateFrom, dateTo, limit, offset });
    return sendSuccess(res, histRes);
  }

  if (subPath === '/me/app-policy' && method === 'GET') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const latestApkVersion = String(process.env.STAFF_APK_VERSION || '1.7').trim() || '1.7';
    const policy = {
      platform: 'android',
      minVersionCode: Number(process.env.STAFF_APK_MIN_VERSION_CODE || 6),
      recommendedVersionCode: Number(process.env.STAFF_APK_RECOMMENDED_VERSION_CODE || 8),
      latestVersionName: latestApkVersion,
      forceUpdate: String(process.env.STAFF_APK_FORCE_UPDATE || 'false').toLowerCase() === 'true',
      downloadUrl: String(process.env.STAFF_APK_DOWNLOAD_ENABLED || 'true').toLowerCase() !== 'false' ? '/staff/download' : null,
      sha256: String(process.env.STAFF_APK_SHA256 || '27FF6D562DFA7F73FAF97625DC1C6D5CE3F717C87BBAF41C0B4A21CE397AC7D2').trim(),
      message: 'A new CWP Staff update is available.',
    };
    try {
      const dbPool = require('../../db');
      const r = await dbPool.query(
        `SELECT value FROM public.app_settings WHERE key = 'staff_android_release_policy' LIMIT 1`
      );
      if (r.rows[0]?.value && typeof r.rows[0].value === 'object') {
        Object.assign(policy, r.rows[0].value);
      }
    } catch {
      // safe default when no release policy row is configured
    }
    return sendSuccess(res, { policy });
  }

  if (subPath === '/me/evidence/policy' && method === 'GET') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const evidenceSecurityService = deps.evidenceSecurityService || require('../../services/evidenceSecurityService');
    const p = evidenceSecurityService.getEvidencePolicy();
    return sendSuccess(res, {
      captureSessionTtlSeconds: p.captureSessionTtlSeconds,
      preferredGpsAccuracyMeters: p.preferredGpsAccuracyMeters,
      maxLocationAgeSeconds: p.maxLocationAgeSeconds,
      geofenceRadiusMeters: p.geofenceRadiusMeters,
      liveCameraOnly: true,
    });
  }

  if (subPath === '/me/evidence/sessions' && method === 'POST') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = scope.staffId || authContext.actor.staffCode || authContext.actor.staffId;
    if (!staffId) return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    const body = await readJsonBody(req, 64 * 1024);
    const evidenceSecurityService = deps.evidenceSecurityService || require('../../services/evidenceSecurityService');
    const clientIp = (req && req.headers && req.headers['x-forwarded-for'])
      ? String(req.headers['x-forwarded-for']).split(',')[0].trim()
      : (req && req.socket && req.socket.remoteAddress) || null;
    const userAgent = (req && req.headers && req.headers['user-agent']) || null;
    const session = await evidenceSecurityService.issueCaptureSession({
      staffCodeOrId: staffId,
      targetType: body.targetType,
      targetId: body.targetId,
      evidenceType: body.evidenceType,
      isAdmin: authContext.actorType === 'admin',
      clientIp,
      userAgent,
    });
    return sendSuccess(res, session, 201);
  }

  const evidenceInvalidateMatch = subPath.match(/^\/evidence\/([^/]+)\/invalidate$/);
  if (evidenceInvalidateMatch && method === 'POST') {
    orgScopeService.assertPermission(scope, 'ops.work.verify');
    if (authContext.actorType !== 'admin') {
      return sendError(res, 'Only authorized administrators can invalidate evidence.', 403, 'ADMIN_REQUIRED');
    }
    const evidenceId = decodeURIComponent(evidenceInvalidateMatch[1]);
    const body = await readJsonBody(req, 64 * 1024);
    const evidenceSecurityService = deps.evidenceSecurityService || require('../../services/evidenceSecurityService');
    const invalidated = await evidenceSecurityService.invalidateEvidence({
      evidenceId,
      adminActor: authContext.actor.adminId || authContext.actor.email || 'admin',
      reason: body.reason,
    });
    return sendSuccess(res, { evidence: invalidated });
  }

  if (subPath === '/me/dcc-completions' && method === 'POST') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = scope.staffId || authContext.actor.staffCode || authContext.actor.staffId;
    if (!staffId) return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    const body = await readJsonBody(req, 10 * 1024 * 1024);
    const dccExec = deps.dccExecutionService || require('../../services/dccExecutionService');
    const result = await dccExec.recordDailyCleanWithPhoto({
      payload: body,
      staffCode: staffId,
      isAdmin: authContext.actorType === 'admin'
    });
    return sendSuccess(res, result);
  }

  if (subPath === '/me/sync-completions' && method === 'POST') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = scope.staffId || authContext.actor.staffCode || authContext.actor.staffId;
    if (!staffId) return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    const body = await readJsonBody(req, 15 * 1024 * 1024);
    const offlineSyncService = deps.offlineSyncService || require('../../services/offlineSyncService');
    const mediaUploadService = deps.mediaUploadService || require('../../services/mediaUploadService');
    const realtimeEventService = deps.realtimeEventService || require('../../services/realtimeEventService');
    const result = typeof offlineSyncService.processCompletionBatch === 'function'
      ? await offlineSyncService.processCompletionBatch({
          staffCodeOrId: staffId,
          completions: body.completions || [],
          clientIp: (req && req.headers && req.headers['x-forwarded-for']) ? String(req.headers['x-forwarded-for']).split(',')[0].trim() : (req && req.socket && req.socket.remoteAddress) || 'unknown',
          uploadPhotoFn: mediaUploadService.uploadToCloudinary
        })
      : await offlineSyncService.processSyncBatch(body.completions || [], staffId);

    if (result && Array.isArray(result.results)) {
      for (const r of result.results) {
        if (r && r.status === 'synced' && !r.idempotent) {
          if (r.jobId) {
            await realtimeEventService.broadcastAuthoritativeSpecialJobEvent('completed', {
              jobId: r.jobId,
              logId: r.logId,
              clientMutationId: r.mutationId,
              staffCode: staffId,
              isStaffAction: true
            });
          } else if (r.logId) {
            await realtimeEventService.broadcastAuthoritativeDailyCleanEvent(r.status === 'car_not_present' ? 'car_not_present' : 'completed', {
              logId: r.logId,
              clientMutationId: r.mutationId,
              staffCode: staffId,
              serviceDate: r.serviceDate,
              isStaffAction: true
            });
          }
        }
      }
    }
    return sendSuccess(res, result);
  }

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

  if (subPath === '/me/pending-handovers' && method === 'GET') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = scope.staffId || authContext.actor.staffId;
    const staffCode = authContext.actor.staffCode || null;
    if (!staffId && !staffCode) {
      return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    }
    if (!usePg) {
      return sendSuccess(res, { items: [], count: 0, totalPendingAmount: 0 });
    }
    // Strict D-18 isolation: operational handover tracking ONLY (zero salary, advance, or payroll fields).
    let resolvedStaffUuid = null;
    if (staffId && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(staffId))) {
      resolvedStaffUuid = String(staffId);
    } else {
      const lookupCode = staffCode || staffId;
      const sRes = await db.query(
        `SELECT id FROM public.staff WHERE LOWER(staff_code) = LOWER($1) LIMIT 1`,
        [String(lookupCode)]
      );
      resolvedStaffUuid = sRes.rows[0]?.id || null;
    }
    if (!resolvedStaffUuid) {
      return sendSuccess(res, { items: [], count: 0, totalPendingAmount: 0 });
    }
    const r = await db.query(
      `SELECT p.id, p.receipt_number, p.amount, p.payment_date, p.staff_collection_channel,
              p.payment_mode, c.name AS customer_name
       FROM public.payments p
       LEFT JOIN public.customers c ON c.id = p.customer_id
       WHERE p.collected_by_staff_id = $1
         AND p.custody_status = 'held_by_staff'
         AND p.verification_status = 'pending_verification'
       ORDER BY p.payment_date DESC, p.recorded_at DESC`,
      [resolvedStaffUuid]
    );
    const totalPendingAmount = Math.round(
      r.rows.reduce((sum, row) => sum + Number(row.amount || 0), 0) * 100
    ) / 100;
    return sendSuccess(res, {
      items: r.rows,
      count: r.rows.length,
      totalPendingAmount,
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

  // B6-B/D: Staff-scoped Solar Visits (no financial data exposed; strict IDOR)
  if (method === 'GET' && subPath === '/me/solar-visits') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = scope.staffId || authContext.actor.staffId;
    if (!staffId) {
      return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    }
    if (!usePg) return sendSuccess(res, { visits: [] });
    const r = await db.query(
      `SELECT wo.id, wo.contract_id, wo.contract_visit_number, wo.solar_installation_id, wo.scheduled_date, wo.scheduled_time,
              wo.work_status, wo.rescheduled_from_date, wo.reschedule_reason, wo.outcome_notes,
              wo.completed_at,
              c.contract_number, c.panel_count_snapshot,
              cust.name AS customer_name, cust.phone AS customer_phone,
              si.site_label, si.panel_count AS current_panel_count, si.kw_load,
              si.is_estimated AS solar_is_estimated, si.verification_status AS solar_verification_status, si.verified_at AS solar_verified_at,
              loc.label AS location_label, loc.address_text, loc.google_maps_url
       FROM public.work_occurrences wo
       JOIN public.contracts c ON c.id = wo.contract_id
       JOIN public.customers cust ON cust.id = wo.customer_id
       LEFT JOIN public.solar_installations si ON si.id = wo.solar_installation_id
       LEFT JOIN public.service_locations loc ON loc.id = si.location_id
       WHERE wo.assigned_staff_id = $1
         AND c.contract_type = 'solar_amc'
       ORDER BY wo.scheduled_date ASC, wo.contract_visit_number ASC
       LIMIT 100`,
      [staffId]
    );
    return sendSuccess(res, { visits: r.rows, persistenceMode: 'postgresql' });
  }

  // --- Staff-Scoped Asset Verification (Vehicle Plate + Solar Panel Count, D-18 zero payroll) ---
  if (method === 'GET' && subPath === '/me/asset-verifications') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = scope.staffId || authContext.actor.staffId || authContext.actor.staffCode;
    if (!staffId) return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    if (!usePg) return sendSuccess(res, { requests: [] });
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(staffId));
    const stRes = await db.query(
      isUuid ? `SELECT id FROM public.staff WHERE id = $1::uuid LIMIT 1` : `SELECT id FROM public.staff WHERE UPPER(staff_code) = UPPER($1) LIMIT 1`,
      [String(staffId)]
    );
    const resolvedId = stRes.rows[0]?.id;
    if (!resolvedId) return sendSuccess(res, { requests: [] });
    const r = await db.query(
      `SELECT id, request_number, asset_type, vehicle_id, solar_installation_id,
              booking_id, service_job_id, dcc_daily_job_id, work_occurrence_id,
              request_kind, status, old_value_json, proposed_value_json,
              exception_code, conflict_scope, requires_negotiated_quote,
              customer_ack_status, review_reason, submitted_at, reviewed_at
       FROM public.asset_verification_requests
       WHERE submitted_by_staff_id = $1::uuid
       ORDER BY created_at DESC
       LIMIT 100`,
      [resolvedId]
    );
    return sendSuccess(res, { requests: r.rows });
  }

  if (method === 'POST' && subPath === '/me/asset-verifications/vehicle') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = scope.staffId || authContext.actor.staffCode || authContext.actor.staffId;
    if (!staffId) return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req, 10 * 1024 * 1024));
    const avService = require('../../services/assetVerificationService');
    const mediaSecurityService = require('../../services/mediaSecurityService');
    const mediaUploadService = require('../../services/mediaUploadService');

    let evidenceUrl = null;
    if (body.photoBase64) {
      const check = mediaSecurityService.validateUploadPayload({ base64: body.photoBase64, mimeType: body.mimeType || 'image/jpeg' }, { allowPdf: false });
      if (!check.valid) return sendError(res, check.error || 'Invalid plate photo', 400, 'INVALID_IMAGE');
      evidenceUrl = await mediaUploadService.uploadToCloudinary({ base64: check.dataUri, mimeType: check.mimeType });
      if (!evidenceUrl) return sendError(res, 'Failed to upload plate photo', 502, 'PHOTO_UPLOAD_FAILED');
    } else if (body.evidenceUrl && !/^https?:\/\//i.test(String(body.evidenceUrl))) {
      evidenceUrl = String(body.evidenceUrl);
    }

    const result = await avService.submitVehicleVerification(db, {
      staffIdOrCode: staffId,
      vehicleId: body.vehicleId,
      dccDailyJobId: body.dccDailyJobId || null,
      serviceJobId: body.serviceJobId || null,
      registrationNo: body.registrationNo || null,
      exceptionCode: body.exceptionCode || null,
      reason: body.reason || null,
      evidenceId: body.evidenceId || null,
      evidenceUrl,
      idempotencyKey: (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || body.clientMutationId || null,
    });
    const statusCode = result.duplicateSameCustomer ? 409 : (result.idempotentReplay ? 200 : 201);
    return sendSuccess(res, result, statusCode);
  }

  if (method === 'POST' && subPath === '/me/asset-verifications/solar') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = scope.staffId || authContext.actor.staffCode || authContext.actor.staffId;
    if (!staffId) return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req, 10 * 1024 * 1024));
    const avService = require('../../services/assetVerificationService');
    const mediaSecurityService = require('../../services/mediaSecurityService');
    const mediaUploadService = require('../../services/mediaUploadService');

    let evidenceUrl = null;
    if (body.photoBase64) {
      const check = mediaSecurityService.validateUploadPayload({ base64: body.photoBase64, mimeType: body.mimeType || 'image/jpeg' }, { allowPdf: false });
      if (!check.valid) return sendError(res, check.error || 'Invalid solar site photo', 400, 'INVALID_IMAGE');
      evidenceUrl = await mediaUploadService.uploadToCloudinary({ base64: check.dataUri, mimeType: check.mimeType });
      if (!evidenceUrl) return sendError(res, 'Failed to upload solar site photo', 502, 'PHOTO_UPLOAD_FAILED');
    } else if (body.evidenceUrl && !/^https?:\/\//i.test(String(body.evidenceUrl))) {
      evidenceUrl = String(body.evidenceUrl);
    }

    const result = await avService.submitSolarVerification(db, {
      staffIdOrCode: staffId,
      solarId: body.solarId,
      serviceJobId: body.serviceJobId || null,
      workOccurrenceId: body.workOccurrenceId || null,
      observedPanelCount: body.observedPanelCount,
      reason: body.reason || null,
      evidenceId: body.evidenceId || null,
      evidenceUrl,
      customerAckStatus: body.customerAckStatus || null,
      customerAckNotes: body.customerAckNotes || null,
      idempotencyKey: (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || body.clientMutationId || null,
    });
    const statusCode = result.duplicateSameCustomer ? 409 : (result.idempotentReplay ? 200 : 201);
    return sendSuccess(res, result, statusCode);
  }

  const meSolarMatch = subPath.match(/^\/me\/solar-visits\/([^/]+)\/(start|complete|outcome)$/);
  if (method === 'POST' && meSolarMatch) {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = scope.staffId || authContext.actor.staffId;
    if (!staffId) {
      return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    }
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const visitId = decodeURIComponent(meSolarMatch[1]);
    const action = meSolarMatch[2];
    const maxBodyBytes = action === 'complete' ? 10 * 1024 * 1024 : 256 * 1024;
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req, maxBodyBytes));
    const { createSolarContractLifecycleService } = require('../../services/solarContractLifecycleService');
    const solarLifecycle = createSolarContractLifecycleService({ db });

    const assertStaffOwnsVisit = (occ) => {
      if (String(occ.assigned_staff_id || '') !== String(staffId)) {
        const err = new Error('Forbidden: Solar visit is not assigned to you');
        err.statusCode = 403;
        err.code = 'STAFF_IDOR_FORBIDDEN';
        throw err;
      }
    };

    const staffTrackingRepo = deps.staffTrackingRepo || require('../../db/repositories/staffTrackingRepo');
    if (action === 'start') {
      const data = await solarLifecycle.startVisit({
        workOccurrenceId: visitId,
        actor: actorName,
        assertScope: assertStaffOwnsVisit
      });
      await staffTrackingRepo.recordActionLocationSafe(staffId, body, {
        triggerType: 'solar_visit_start',
        clientEventId: body.clientMutationId || visitId,
        logEvent: true,
        eventType: 'solar_visit_start',
        severity: 'info',
        title: 'Solar visit started',
        details: `Visit ${visitId}`,
        metadata: { workOccurrenceId: visitId },
      });
      return sendSuccess(res, data);
    }
    if (action === 'complete') {
      const data = await solarLifecycle.completeVisit({
        workOccurrenceId: visitId,
        completionProof: body.completionProof,
        inspection: body.inspection || {},
        performedAddonIds: body.performedAddonIds || [],
        idempotencyKey: (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || body.clientMutationId || null,
        actor: actorName,
        assertScope: assertStaffOwnsVisit
      });
      await staffTrackingRepo.recordActionLocationSafe(staffId, body, {
        triggerType: 'solar_visit_complete',
        clientEventId: body.clientMutationId || visitId,
        logEvent: true,
        eventType: 'solar_visit_complete',
        severity: 'info',
        title: 'Solar visit completed',
        details: `Visit ${visitId}`,
        metadata: { workOccurrenceId: visitId },
      });
      return sendSuccess(res, data);
    }
    const data = await solarLifecycle.markVisitOutcome({
      workOccurrenceId: visitId,
      outcome: body.outcome,
      notes: body.notes || null,
      actor: actorName,
      assertScope: assertStaffOwnsVisit
    });
    await staffTrackingRepo.recordActionLocationSafe(staffId, body, {
      triggerType: 'solar_visit_outcome',
      clientEventId: body.clientMutationId || visitId,
      logEvent: true,
      eventType: 'solar_visit_outcome',
      severity: 'warning',
      title: `Solar visit outcome: ${body.outcome || 'reported'}`,
      details: body.notes || null,
      metadata: { workOccurrenceId: visitId, outcome: body.outcome || null },
    });
    return sendSuccess(res, data);
  }

  // Staff-scoped Pre-Sale Solar Site Visit Surveys (strict D-18: NO financial/quote data exposed)
  if (method === 'GET' && subPath === '/me/solar-site-visits') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = scope.staffId || authContext.actor.staffId;
    if (!staffId) {
      return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    }
    if (!usePg) return sendSuccess(res, { siteVisits: [] });
    const r = await db.query(
      `SELECT r.id, r.request_number, r.status, r.scheduled_date, r.scheduled_time,
              r.requested_panel_count, r.target_plan_name, r.request_notes,
              r.verified_panel_count, r.roof_access_type, r.water_available,
              r.inverter_condition, r.cleaning_difficulty, r.survey_notes,
              r.survey_submitted_at,
              cust.name AS customer_name, cust.phone AS customer_phone,
              si.site_label, si.kw_load,
              loc.label AS location_label, loc.address_text, loc.google_maps_url
       FROM public.solar_site_visit_requests r
       LEFT JOIN public.customers cust ON cust.id::text = r.customer_id
       LEFT JOIN public.solar_installations si ON si.id::text = r.solar_installation_id
       LEFT JOIN public.service_locations loc ON loc.id = si.location_id
       WHERE r.assigned_staff_id = $1::text
         AND r.status IN ('assigned', 'visited', 'quoted', 'converted')
       ORDER BY
         CASE r.status WHEN 'assigned' THEN 1 WHEN 'visited' THEN 2 ELSE 3 END,
         r.scheduled_date ASC NULLS LAST,
         r.created_at DESC
       LIMIT 100`,
      [staffId]
    );
    return sendSuccess(res, { siteVisits: r.rows, persistenceMode: 'postgresql' });
  }

  const meSolarSurveyMatch = subPath.match(/^\/me\/solar-site-visits\/([^/]+)\/submit-survey$/);
  if (method === 'POST' && meSolarSurveyMatch) {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const staffId = scope.staffId || authContext.actor.staffId;
    if (!staffId) {
      return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    }
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const svrId = decodeURIComponent(meSolarSurveyMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req, 256 * 1024));
    const verifiedPanelCount = Number(body.verifiedPanelCount || 0);
    if (!Number.isInteger(verifiedPanelCount) || verifiedPanelCount < 1) {
      return sendError(res, 'Verified panel count must be a positive integer', 400, 'VALIDATION_ERROR');
    }
    const difficulty = ['easy', 'moderate', 'difficult'].includes(body.cleaningDifficulty)
      ? body.cleaningDifficulty
      : null;

    const cur = await db.query(
      `SELECT id, assigned_staff_id, status FROM public.solar_site_visit_requests WHERE id = $1`,
      [svrId]
    );
    const row = cur.rows[0];
    if (!row) return sendError(res, 'Site visit request not found', 404, 'NOT_FOUND');
    if (String(row.assigned_staff_id || '') !== String(staffId)) {
      return sendError(res, 'Forbidden: Site visit is not assigned to you', 403, 'STAFF_IDOR_FORBIDDEN');
    }
    if (['converted', 'cancelled'].includes(row.status)) {
      return sendError(res, 'This site visit is already closed', 409, 'INVALID_STATE');
    }

    const upd = await db.query(
      `UPDATE public.solar_site_visit_requests
       SET verified_panel_count = $1,
           roof_access_type = $2,
           water_available = $3,
           inverter_condition = $4,
           cleaning_difficulty = $5,
           survey_notes = $6,
           status = CASE WHEN status IN ('assigned', 'visited') THEN 'visited' ELSE status END,
           survey_submitted_at = CURRENT_TIMESTAMP,
           survey_submitted_by = $7,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $8
       RETURNING id, request_number, status, verified_panel_count, roof_access_type,
                 water_available, inverter_condition, cleaning_difficulty,
                 survey_notes, survey_submitted_at`,
      [
        verifiedPanelCount,
        body.roofAccessType || null,
        typeof body.waterAvailable === 'boolean' ? body.waterAvailable : null,
        body.inverterCondition || null,
        difficulty,
        body.surveyNotes || null,
        actorName,
        svrId
      ]
    );
    return sendSuccess(res, { siteVisit: upd.rows[0] });
  }

  if (method === 'POST' && subPath === '/me/attendance/checkin') {
    orgScopeService.assertPermission(scope, 'ops.attendance.self');
    const body = await readJsonBody(req, 10 * 1024 * 1024);
    const staffId = scope.staffId || authContext.actor.staffId;
    if (!staffId) {
      return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    }
    const clientMutationId = (body && (body.clientMutationId || body.mutationId || body.idempotencyKey)) ||
      (req && req.headers && (req.headers['idempotency-key'] || req.headers['x-idempotency-key'])) ||
      null;
    if (body.photoBase64) {
      const tStart = Date.now();
      let uploadMs = 0;
      const staffAttendanceService = deps.staffAttendanceService || require('../../services/staffAttendanceService');
      const mediaUploadService = deps.mediaUploadService || require('../../services/mediaUploadService');
      const timedUploadFn = async (uploadArgs) => {
        const tUp = Date.now();
        try {
          return await mediaUploadService.uploadToCloudinary(uploadArgs);
        } finally {
          uploadMs += Date.now() - tUp;
        }
      };
      const result = await staffAttendanceService.submitStaffCheckIn({
        staffId,
        photoBase64: body.photoBase64,
        mimeType: body.mimeType || 'image/jpeg',
        latitude: body.latitude ?? body.lat ?? null,
        longitude: body.longitude ?? body.lng ?? null,
        accuracyMeters: body.accuracyMeters ?? null,
        deviceId: body.deviceId || authContext.actor?.deviceId || null,
        outsideConfirmed: Boolean(body.outsideConfirmed),
        clientMutationId,
        idempotencyStore: deps.idempotencyStore || null,
        uploadPhotoFn: timedUploadFn
      });
      const totalMs = Date.now() - tStart;
      const logger = deps.logger || require('../../lib/logger');
      if (logger && typeof logger.info === 'function') {
        logger.info('attendance_checkin_timing', {
          totalMs,
          uploadMs,
          nonUploadMs: Math.max(0, totalMs - uploadMs),
          approxBytes: Math.floor((String(body.photoBase64).length * 3) / 4),
          replayed: Boolean(result && result.idempotentReplay),
        });
      }
      return sendSuccess(res, result);
    }
    if (usePg) {
      const attendanceDate = body.attendanceDate || operationalCalendarService.formatIstDate();
      const execPg = async () => wfPg.checkIn({
        staffId,
        attendanceDate,
        checkinAt: body.checkinAt || new Date().toISOString(),
        deviceId: body.deviceId || null,
        lat: body.lat ?? null,
        lng: body.lng ?? null,
        accuracyMeters: body.accuracyMeters ?? null,
        photoUrl: body.photoUrl || null,
        actor: actorName,
        scope
      });
      if (clientMutationId) {
        const idempSvc = require('../../services/idempotencyService');
        const store = deps.idempotencyStore || idempSvc.createPgIdempotencyStore({ db });
        const out = await idempSvc.executeIdempotent({
          scope: `staff_att_in:${String(staffId)}`,
          key: String(clientMutationId),
          payload: { staffId: String(staffId), attendanceDate, mode: 'checkin', deviceId: body.deviceId || null },
          store,
          handler: execPg
        });
        return sendSuccess(res, { attendance: out.data, idempotentReplay: out.replayed, persistenceMode: 'postgresql' }, out.replayed ? 200 : 201);
      }
      const record = await execPg();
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
    const body = await readJsonBody(req, 10 * 1024 * 1024);
    const staffId = scope.staffId || authContext.actor.staffId;
    if (!staffId) {
      return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    }
    const clientMutationId = (body && (body.clientMutationId || body.mutationId || body.idempotencyKey)) ||
      (req && req.headers && (req.headers['idempotency-key'] || req.headers['x-idempotency-key'])) ||
      null;
    if (body.photoBase64) {
      const staffAttendanceService = deps.staffAttendanceService || require('../../services/staffAttendanceService');
      const mediaUploadService = deps.mediaUploadService || require('../../services/mediaUploadService');
      const result = await staffAttendanceService.submitStaffCheckOut({
        staffId,
        photoBase64: body.photoBase64,
        mimeType: body.mimeType || 'image/jpeg',
        latitude: body.latitude ?? body.lat ?? null,
        longitude: body.longitude ?? body.lng ?? null,
        accuracyMeters: body.accuracyMeters ?? null,
        deviceId: body.deviceId || authContext.actor?.deviceId || null,
        outsideConfirmed: Boolean(body.outsideConfirmed),
        clientMutationId,
        idempotencyStore: deps.idempotencyStore || null,
        uploadPhotoFn: mediaUploadService.uploadToCloudinary
      });
      try {
        const reminderSubsystem = deps.attendanceReminderSubsystem || require('../../services/attendanceReminder').getDefaultAttendanceReminderSubsystem();
        reminderSubsystem.scheduler.cancelRemindersOnCheckout({
          staffId: authContext.actor.staffId || staffId,
          staffCode: authContext.actor.staffCode || scope.staffId || null,
          operationalDate: result?.todayDate || operationalCalendarService.formatIstDate(),
        });
      } catch (_) {}
      return sendSuccess(res, result);
    }
    if (usePg) {
      const attendanceDate = body.attendanceDate || operationalCalendarService.formatIstDate();
      const execPg = async () => wfPg.checkOut({
        staffId,
        attendanceDate,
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
      if (clientMutationId) {
        const idempSvc = require('../../services/idempotencyService');
        const store = deps.idempotencyStore || idempSvc.createPgIdempotencyStore({ db });
        const out = await idempSvc.executeIdempotent({
          scope: `staff_att_out:${String(staffId)}`,
          key: String(clientMutationId),
          payload: { staffId: String(staffId), attendanceDate, mode: 'checkout', deviceId: body.deviceId || null },
          store,
          handler: execPg
        });
        try {
          const reminderSubsystem = deps.attendanceReminderSubsystem || require('../../services/attendanceReminder').getDefaultAttendanceReminderSubsystem();
          reminderSubsystem.scheduler.cancelRemindersOnCheckout({
            staffId: authContext.actor.staffId || staffId,
            staffCode: authContext.actor.staffCode || scope.staffId || null,
            operationalDate: attendanceDate,
          });
        } catch (_) {}
        return sendSuccess(res, { attendance: out.data, idempotentReplay: out.replayed, persistenceMode: 'postgresql' });
      }
      const record = await execPg();
      try {
        const reminderSubsystem = deps.attendanceReminderSubsystem || require('../../services/attendanceReminder').getDefaultAttendanceReminderSubsystem();
        reminderSubsystem.scheduler.cancelRemindersOnCheckout({
          staffId: authContext.actor.staffId || staffId,
          staffCode: authContext.actor.staffCode || scope.staffId || null,
          operationalDate: attendanceDate,
        });
      } catch (_) {}
      return sendSuccess(res, { attendance: record, persistenceMode: 'postgresql' });
    }
    const record = att.checkOut({
      staffId,
      attendanceDate: body.attendanceDate || operationalCalendarService.formatIstDate(),
      checkoutAt: body.checkoutAt || new Date().toISOString(),
      actor: actorName,
      scope
    });
    try {
      const reminderSubsystem = deps.attendanceReminderSubsystem || require('../../services/attendanceReminder').getDefaultAttendanceReminderSubsystem();
      reminderSubsystem.scheduler.cancelRemindersOnCheckout({
        staffId: authContext.actor.staffId || staffId,
        staffCode: authContext.actor.staffCode || scope.staffId || null,
        operationalDate: body.attendanceDate || operationalCalendarService.formatIstDate(),
      });
    } catch (_) {}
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

  if (method === 'POST' && subPath === '/staff/save') {
    orgScopeService.assertPermission(scope, 'staff.manage');
    const body = await readJsonBody(req, 25 * 1024 * 1024);
    const staffData = body.staffData || body;
    if (usePg && !scope.isSuperadmin) {
      const targetId = staffData.id || staffData.staffCode || null;
      if (targetId) {
        const stRes = await db.query(
          'SELECT business_unit_id, city_id, zone_id FROM public.staff WHERE id::text = $1 OR UPPER(staff_code) = UPPER($1) LIMIT 1',
          [String(targetId)]
        );
        const st = stRes.rows[0];
        if (st) {
          if (st.business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, st.business_unit_id);
          if (scope.role === 'city_manager' && st.city_id) orgScopeService.assertCityAccess(scope, st.city_id, st.business_unit_id || null);
          if (scope.role === 'supervisor' && st.zone_id) orgScopeService.assertZoneAccess(scope, st.zone_id, { targetCityId: st.city_id || null, targetBusinessUnitId: st.business_unit_id || null });
        }
      }
      if (staffData.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, staffData.businessUnitId);
      if (scope.role === 'city_manager' && staffData.cityId) orgScopeService.assertCityAccess(scope, staffData.cityId, staffData.businessUnitId || null);
      if (scope.role === 'supervisor' && staffData.zoneId) orgScopeService.assertZoneAccess(scope, staffData.zoneId, { targetCityId: staffData.cityId || null, targetBusinessUnitId: staffData.businessUnitId || null });
    }
    const adminService = deps.adminService || require('../../services/adminService');
    const result = await adminService.saveStaffMember(staffData, {
      adminId: scope.actorId || null,
      username: actorName
    });
    if (!result || result.success === false) {
      return sendError(res, result?.error || 'Failed to save staff member.', result?.statusCode || 400, 'SAVE_FAILED');
    }
    return sendSuccess(res, result);
  }

  if (method === 'POST' && subPath.startsWith('/staff/') && subPath.endsWith('/reset-pin')) {
    orgScopeService.assertPermission(scope, 'staff.pin.reset');
    const staffId = decodeURIComponent(subPath.slice('/staff/'.length, -'/reset-pin'.length));
    if (usePg && !scope.isSuperadmin) {
      const stRes = await db.query('SELECT business_unit_id, city_id FROM public.staff WHERE id::text = $1 OR staff_code = $1 LIMIT 1', [staffId]);
      const st = stRes.rows[0];
      if (st) {
        if (st.business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, st.business_unit_id);
        if (scope.role === 'city_manager') orgScopeService.assertCityAccess(scope, st.city_id, st.business_unit_id || null);
      }
    }
    const body = await readJsonBody(req);
    const pinStep = await adminStepUpService.checkStepUpForRequest({
      req, authContext, actionKey: 'api.credentials.modify', targetResourceId: staffId, payload: { entityType: 'staff_pin', action: 'reset' },
    });
    if (!pinStep.ok) {
      return sendError(res, pinStep.error, pinStep.statusCode || 403, pinStep.code || 'STEP_UP_REQUIRED', pinStep.policy);
    }
    const authService = deps.authService || require('../../services/authService');
    const result = await authService.resetStaffPin({
      staffId,
      newPin: body.newPin,
      adminUser: actorName
    });
    if (!result || result.success === false) {
      return sendError(res, result?.error || 'Failed to reset PIN.', result?.statusCode || 400, 'PIN_RESET_FAILED');
    }
    return sendSuccess(res, result);
  }

  if (method === 'POST' && subPath.startsWith('/staff/') && subPath.endsWith('/unlock')) {
    orgScopeService.assertPermission(scope, 'staff.manage');
    const staffId = decodeURIComponent(subPath.slice('/staff/'.length, -'/unlock'.length));
    if (usePg && !scope.isSuperadmin) {
      const stRes = await db.query('SELECT business_unit_id, city_id FROM public.staff WHERE id::text = $1 OR staff_code = $1 LIMIT 1', [staffId]);
      const st = stRes.rows[0];
      if (st) {
        if (st.business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, st.business_unit_id);
        if (scope.role === 'city_manager') orgScopeService.assertCityAccess(scope, st.city_id, st.business_unit_id || null);
      }
    }
    const authService = deps.authService || require('../../services/authService');
    const result = await authService.unlockStaff({
      staffCodeOrId: staffId,
      adminUser: actorName
    });
    if (!result || result.success === false) {
      return sendError(res, result?.error || 'Failed to unlock staff.', result?.statusCode || 400, 'UNLOCK_FAILED');
    }
    return sendSuccess(res, result);
  }

  if (method === 'GET' && subPath.startsWith('/staff/') && subPath.endsWith('/attendance-monthly')) {
    const staffId = decodeURIComponent(subPath.slice('/staff/'.length, -'/attendance-monthly'.length));
    const month = query ? query.get('month') : null;
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const report = await wfPg.getStaffMonthlyAttendanceReport({ staffId, month, scope });
    return sendSuccess(res, { ...report, persistenceMode: 'postgresql' });
  }

  if (method === 'GET' && subPath.startsWith('/staff/') && subPath.endsWith('/history')) {
    orgScopeService.assertPermission(scope, 'workforce.staff.read');
    const staffId = decodeURIComponent(subPath.slice('/staff/'.length, -'/history'.length));
    if (usePg && !scope.isSuperadmin) {
      const stRes = await db.query('SELECT business_unit_id, city_id, zone_id FROM public.staff WHERE id::text = $1 OR staff_code = $1 LIMIT 1', [staffId]);
      const st = stRes.rows[0];
      if (st) {
        if (st.business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, st.business_unit_id);
        if (scope.role === 'city_manager') orgScopeService.assertCityAccess(scope, st.city_id, st.business_unit_id || null);
        if (scope.role === 'supervisor') orgScopeService.assertZoneAccess(scope, st.zone_id, { targetCityId: st.city_id || null, targetBusinessUnitId: st.business_unit_id || null });
      }
    }
    const staffPortalService = deps.staffPortalService || require('../../services/staffPortalService');
    const serviceCategory = query ? (query.get('serviceCategory') || null) : null;
    const dateFrom = query ? (query.get('dateFrom') || null) : null;
    const limit = query && query.get('limit') ? Number(query.get('limit')) : 25;
    const histRes = await staffPortalService.getStaffServiceHistory(staffId, { serviceCategory, dateFrom, limit, allowInactive: true });
    return sendSuccess(res, histRes);
  }

  if (method === 'GET' && subPath === '/designations') {
    orgScopeService.assertPermission(scope, 'workforce.staff.read');
    const adminService = deps.adminService || require('../../services/adminService');
    const designations = await adminService.getDesignationsList();
    return sendSuccess(res, { designations });
  }

  if (method === 'GET' && subPath === '/hierarchy') {
    orgScopeService.assertPermission(scope, 'workforce.staff.read');
    const adminService = deps.adminService || require('../../services/adminService');
    const hierarchy = await adminService.getStaffHierarchy();
    return sendSuccess(res, hierarchy);
  }

  if (method === 'POST' && subPath.startsWith('/staff/') && subPath.endsWith('/photo')) {
    orgScopeService.assertPermission(scope, 'staff.manage');
    const staffId = decodeURIComponent(subPath.slice('/staff/'.length, -'/photo'.length));
    const body = await readJsonBody(req, 10 * 1024 * 1024);
    if (!body || !body.photoBase64) {
      return sendError(res, 'photoBase64 is required', 400, 'VALIDATION_ERROR');
    }
    if (usePg) {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(staffId));
      const stRes = await db.query(
        isUuid
          ? 'SELECT id, staff_code, business_unit_id, city_id, photo_url FROM public.staff WHERE id = $1::uuid LIMIT 1'
          : 'SELECT id, staff_code, business_unit_id, city_id, photo_url FROM public.staff WHERE UPPER(staff_code) = UPPER($1) LIMIT 1',
        [String(staffId)]
      );
      const st = stRes.rows[0];
      if (!st) return sendError(res, 'Staff member not found', 404, 'NOT_FOUND');
      if (!scope.isSuperadmin) {
        orgScopeService.assertBusinessUnitAccess(scope, st.business_unit_id);
        if (scope.role === 'city_manager') orgScopeService.assertCityAccess(scope, st.city_id, st.business_unit_id);
      }
      const mediaUploadService = deps.mediaUploadService || require('../../services/mediaUploadService');
      const photoUrl = await mediaUploadService.uploadToCloudinary({
        base64: body.photoBase64,
        mimeType: body.mimeType || 'image/jpeg',
      });
      if (!photoUrl) return sendError(res, 'Failed to store profile photo', 502, 'UPLOAD_FAILED');
      const upd = await db.query(
        'UPDATE public.staff SET photo_url = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1::uuid RETURNING id, staff_code, photo_url',
        [st.id, photoUrl]
      );
      return sendSuccess(res, { photoUrl: upd.rows[0].photo_url, staffId: upd.rows[0].staff_code });
    }
    return sendError(res, 'PostgreSQL required for staff photo upload', 503, 'PG_REQUIRED');
  }

  if (method === 'POST' && subPath.startsWith('/staff/') && subPath.endsWith('/kyc/upload')) {
    orgScopeService.assertPermission(scope, 'staff.manage');
    const staffId = decodeURIComponent(subPath.slice('/staff/'.length, -'/kyc/upload'.length));
    const body = await readJsonBody(req, 10 * 1024 * 1024);
    const adminService = deps.adminService || require('../../services/adminService');
    const result = await adminService.uploadStaffKycDocument({
      staffId,
      docType: body.docType,
      docNumber: body.docNumber || body.number || null,
      filePayload: body.file || body.payload || body,
      expiresAt: body.expiresAt || null,
      adminUser: { adminId: scope.actorId || null, username: actorName },
      scope
    });
    if (!result || result.success === false) {
      return sendError(res, result?.error || 'Failed to upload KYC document.', result?.statusCode || 400, 'KYC_UPLOAD_FAILED');
    }
    return sendSuccess(res, result, 201);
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
    const normalizedStatus = body.newStatus || body.employmentStatus || body.status || (body.active === true ? 'active' : body.active === false ? 'inactive' : undefined);
    if (usePg) {
      const staff = await wfPg.updateEmploymentState({ ...body, newStatus: normalizedStatus, staffId, actor: actorName, scope });
      return sendSuccess(res, { staff, persistenceMode: 'postgresql' });
    }
    const staff = wf.updateEmploymentState({ ...body, newStatus: normalizedStatus, staffId, actor: actorName, scope });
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
      geofenceFilter: query && (query.get('geofence') || query.get('geofenceFilter')),
      scope
    };
    if (usePg) {
      const records = await wfPg.listAttendance(params);
      return sendSuccess(res, { records, persistenceMode: 'postgresql' });
    }
    const records = att.listAttendance(params);
    return sendSuccess(res, { records });
  }

  if (method === 'GET' && subPath === '/shifts') {
    const businessUnitId = query && query.get('businessUnitId');
    const cityId = query && query.get('cityId');
    const includeInactive = query && query.get('includeInactive') === 'true';
    if (usePg) {
      const shifts = await wfPg.listShifts({ scope, businessUnitId, cityId, includeInactive });
      return sendSuccess(res, { shifts, persistenceMode: 'postgresql' });
    }
    return sendSuccess(res, { shifts: [] });
  }

  if (method === 'POST' && subPath === '/shifts') {
    const body = await readJsonBody(req);
    if (usePg) {
      const shift = await wfPg.createShift({ ...body, actor: actorName, scope });
      return sendSuccess(res, { shift, persistenceMode: 'postgresql' }, 201);
    }
    const shift = att.createShift({ ...body, scope });
    return sendSuccess(res, { shift }, 201);
  }

  if ((method === 'PATCH' || method === 'PUT') && subPath.startsWith('/shifts/')) {
    const shiftId = decodeURIComponent(subPath.slice('/shifts/'.length));
    const body = await readJsonBody(req);
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const shift = await wfPg.updateShift({ ...body, shiftId, actor: actorName, scope });
    return sendSuccess(res, { shift, persistenceMode: 'postgresql' });
  }

  if (method === 'GET' && subPath === '/shift-assignments') {
    orgScopeService.assertPermission(scope, 'workforce.staff.read');
    if (!usePg) return sendSuccess(res, { assignments: [] });
    const assignments = await wfPg.listStaffShiftAssignments({
      staffId: query && query.get('staffId'),
      businessUnitId: query && query.get('businessUnitId'),
      includeInactive: query && query.get('includeInactive') === 'true',
      scope,
    });
    return sendSuccess(res, { assignments, persistenceMode: 'postgresql' });
  }

  if (method === 'POST' && subPath === '/shift-assignments') {
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const assignment = await wfPg.assignStaffShift({ ...body, actor: actorName, scope });
    if (assignment?.staff_id) (deps.realtimeEventService || require('../../services/realtimeEventService')).emitStaffEvent?.({staffId:assignment.staff_id,type:'STAFF_SHIFT_CHANGED',data:{assignmentId:assignment.id}});
    return sendSuccess(res, { assignment, persistenceMode: 'postgresql' }, 201);
  }

  if (method === 'POST' && subPath.startsWith('/shift-assignments/') && subPath.endsWith('/deactivate')) {
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const assignmentId = decodeURIComponent(subPath.slice('/shift-assignments/'.length, -'/deactivate'.length));
    const body = await readJsonBody(req);
    const assignment = await wfPg.deactivateShiftAssignment({ assignmentId, reason: body.reason, actor: actorName, scope });
    if (assignment?.staff_id) (deps.realtimeEventService || require('../../services/realtimeEventService')).emitStaffEvent?.({staffId:assignment.staff_id,type:'STAFF_SHIFT_CHANGED',data:{assignmentId:assignment.id}});
    return sendSuccess(res, { assignment, persistenceMode: 'postgresql' });
  }

  if (method === 'GET' && subPath === '/shift-assignments/audit') {
    orgScopeService.assertPermission(scope, 'workforce.staff.read');
    if (!usePg) return sendSuccess(res, { events: [] });
    const events = await wfPg.listShiftAssignmentAudit({
      staffId: query && query.get('staffId'),
      scope,
    });
    return sendSuccess(res, { events, persistenceMode: 'postgresql' });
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

  if (method === 'POST' && subPath === '/attendance/revert-override') {
    const body = await readJsonBody(req);
    if (usePg) {
      const record = await wfPg.revertAttendanceOverride({
        staffId: body.staffId,
        attendanceDate: body.attendanceDate,
        attendanceId: body.attendanceId,
        reason: body.reason,
        actor: actorName,
        scope,
      });
      return sendSuccess(res, { attendance: record, persistenceMode: 'postgresql' });
    }
    return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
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
    if (scope.role === 'cleaner') {
      orgScopeService.assertPermission(scope, 'workforce.leave.request');
    } else {
      orgScopeService.assertPermission(scope, 'workforce.staff.read');
    }
    const cleanerStaffId = scope.role === 'cleaner' ? (scope.staffId || authContext.actor.staffId || scope.actorId) : null;
    if (scope.role === 'cleaner' && !cleanerStaffId) {
      return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    }
    const params = {
      businessUnitId: scope.role === 'cleaner' ? null : (query && query.get('businessUnitId')),
      cityId: scope.role === 'cleaner' ? null : (query && query.get('cityId')),
      status: query && query.get('status'),
      staffId: cleanerStaffId || (query && query.get('staffId')),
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
    if (scope.role === 'cleaner') {
      orgScopeService.assertPermission(scope, 'workforce.leave.request');
    } else {
      orgScopeService.assertPermission(scope, 'ops.attendance.manage');
    }
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const effectiveStaffId = scope.role === 'cleaner'
      ? (scope.staffId || authContext.actor.staffId || scope.actorId)
      : body.staffId;
    if (!effectiveStaffId) {
      return sendError(res, 'Authenticated staff identity is required', 403, 'STAFF_IDENTITY_REQUIRED');
    }
    if (usePg) {
      const leaveRequest = await wfPg.requestLeave({ ...body, staffId: effectiveStaffId, actor: actorName, scope });
      return sendSuccess(res, { leaveRequest, persistenceMode: 'postgresql' }, 201);
    }
    const leaveRequest = att.requestLeave({ ...body, staffId: effectiveStaffId, actor: actorName, scope });
    return sendSuccess(res, { leaveRequest }, 201);
  }

  if (method === 'POST' && subPath.startsWith('/leave-requests/') && subPath.endsWith('/review')) {
    const leaveRequestId = subPath.slice('/leave-requests/'.length, -'/review'.length);
    const body = await readJsonBody(req);
    if (usePg) {
      const leaveRequest = await wfPg.reviewLeave({ ...body, leaveRequestId, actor: actorName, scope });
      if (leaveRequest?.staffId) (deps.realtimeEventService || require('../../services/realtimeEventService')).emitStaffEvent?.({staffId:leaveRequest.staffId,type:'STAFF_LEAVE_REVIEWED',data:{requestId:leaveRequest.id,status:leaveRequest.status}});
      return sendSuccess(res, { leaveRequest, persistenceMode: 'postgresql' });
    }
    const leaveRequest = att.reviewLeave({ ...body, leaveRequestId, actor: actorName, scope });
      if (leaveRequest?.staffId) (deps.realtimeEventService || require('../../services/realtimeEventService')).emitStaffEvent?.({staffId:leaveRequest.staffId,type:'STAFF_LEAVE_REVIEWED',data:{requestId:leaveRequest.id,status:leaveRequest.status}});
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

  // -------------------------------------------------------------------------
  // B6-C: Weekly-Off Roster, Substitutions & Training Sessions
  // -------------------------------------------------------------------------
  if (method === 'GET' && subPath === '/weekly-off-roster') {
    orgScopeService.assertPermission(scope, 'workforce.staff.read');
    if (!usePg) return sendSuccess(res, { roster: [] });
    const staffId = query && query.get('staffId');
    const businessUnitId = query && query.get('businessUnitId');
    const params = [];
    const where = [];
    if (staffId) { params.push(staffId); where.push(`w.staff_id = $${params.length}`); }
    if (businessUnitId) { params.push(businessUnitId); where.push(`s.business_unit_id = $${params.length}`); }
    if (!scope.isSuperadmin && scope.businessUnitIds && scope.businessUnitIds.size > 0) {
      params.push(Array.from(scope.businessUnitIds));
      where.push(`s.business_unit_id = ANY($${params.length}::uuid[])`);
    }
    const r = await db.query(
      `SELECT w.*, s.name AS staff_name, s.staff_code, s.business_unit_id
       FROM public.staff_weekly_off_schedules w
       JOIN public.staff s ON s.id = w.staff_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY w.effective_from DESC, s.staff_code ASC
       LIMIT 200`,
      params
    );
    return sendSuccess(res, { roster: r.rows });
  }

  if (method === 'POST' && subPath === '/weekly-off-roster') {
    orgScopeService.assertPermission(scope, 'workforce.attendance.override');
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    if (!body.staffId || !Array.isArray(body.weeklyOffDays) || !body.effectiveFrom) {
      return sendError(res, 'staffId, weeklyOffDays[], and effectiveFrom are required', 400, 'VALIDATION_ERROR');
    }
    const stRes = await db.query(`SELECT id, business_unit_id, city_id, zone_id FROM public.staff WHERE id = $1 LIMIT 1`, [body.staffId]);
    if (!stRes.rows[0]) return sendError(res, 'Staff not found', 404, 'NOT_FOUND');
    if (stRes.rows[0].business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, stRes.rows[0].business_unit_id);
    if (scope.role === 'city_manager') orgScopeService.assertCityAccess(scope, stRes.rows[0].city_id, stRes.rows[0].business_unit_id || null);
    if (scope.role === 'supervisor') orgScopeService.assertZoneAccess(scope, stRes.rows[0].zone_id, { targetCityId: stRes.rows[0].city_id || null, targetBusinessUnitId: stRes.rows[0].business_unit_id || null });

    const ins = await db.query(
      `INSERT INTO public.staff_weekly_off_schedules (
         staff_id, shift_id, weekly_off_days, effective_from, effective_to, reason, created_by
       ) VALUES ($1, NULL, $2::int[], $3::date, $4::date, $5, $6)
       RETURNING *`,
      [
        body.staffId,
        body.weeklyOffDays.map(Number),
        String(body.effectiveFrom).slice(0, 10),
        body.effectiveTo ? String(body.effectiveTo).slice(0, 10) : null,
        body.reason ? String(body.reason).trim() : null,
        actorName
      ]
    );
    try {
      await db.query(
        `INSERT INTO public.audit_logs (entity_type, entity_id, action, changed_by, after_state)
         VALUES ('staff_weekly_off', $1, 'create', $2, $3::jsonb)`,
        [ins.rows[0].id, actorName, JSON.stringify(ins.rows[0])]
      );
    } catch (_) {}
    return sendSuccess(res, { schedule: ins.rows[0] }, 201);
  }

  if (method === 'GET' && subPath === '/weekly-off-substitutions') {
    orgScopeService.assertPermission(scope, 'workforce.staff.read');
    if (!usePg) return sendSuccess(res, { substitutions: [] });
    const staffId = query && query.get('staffId');
    const params = [];
    const where = [];
    if (staffId) { params.push(staffId); where.push(`sub.staff_id = $${params.length}`); }
    if (!scope.isSuperadmin && scope.businessUnitIds && scope.businessUnitIds.size > 0) {
      params.push(Array.from(scope.businessUnitIds));
      where.push(`s.business_unit_id = ANY($${params.length}::uuid[])`);
    }
    if (!scope.isSuperadmin && scope.role === 'city_manager' && scope.cityIds && scope.cityIds.size > 0) {
      params.push(Array.from(scope.cityIds));
      where.push(`s.city_id = ANY($${params.length}::uuid[])`);
    }
    const r = await db.query(
      `SELECT sub.*, s.name AS staff_name, s.staff_code
       FROM public.staff_weekly_off_substitutions sub
       JOIN public.staff s ON s.id = sub.staff_id
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY sub.original_off_date DESC
       LIMIT 200`,
      params
    );
    return sendSuccess(res, { substitutions: r.rows });
  }

  if (method === 'POST' && subPath === '/weekly-off-substitutions') {
    orgScopeService.assertPermission(scope, 'workforce.attendance.override');
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    if (!body.staffId || !body.originalOffDate || !body.substituteOffDate || !String(body.reason || '').trim()) {
      return sendError(res, 'staffId, originalOffDate, substituteOffDate, and reason are required', 400, 'VALIDATION_ERROR');
    }
    const stRes = await db.query('SELECT id, business_unit_id, city_id FROM public.staff WHERE id = $1 LIMIT 1', [body.staffId]);
    if (!stRes.rows[0]) return sendError(res, 'Staff not found', 404, 'NOT_FOUND');
    if (stRes.rows[0].business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, stRes.rows[0].business_unit_id);
    if (scope.role === 'city_manager') orgScopeService.assertCityAccess(scope, stRes.rows[0].city_id, stRes.rows[0].business_unit_id || null);
    const ins = await db.query(
      `INSERT INTO public.staff_weekly_off_substitutions (
         staff_id, original_off_date, substitute_off_date, reason, authorized_by
       ) VALUES ($1, $2::date, $3::date, $4, $5)
       ON CONFLICT (staff_id, original_off_date) DO UPDATE
         SET substitute_off_date = EXCLUDED.substitute_off_date,
             reason = EXCLUDED.reason,
             authorized_by = EXCLUDED.authorized_by
       RETURNING *`,
      [
        body.staffId,
        String(body.originalOffDate).slice(0, 10),
        String(body.substituteOffDate).slice(0, 10),
        String(body.reason).trim(),
        actorName
      ]
    );
    return sendSuccess(res, { substitution: ins.rows[0] }, 201);
  }

  if (method === 'GET' && subPath === '/training-sessions-v2') {
    orgScopeService.assertPermission(scope, 'workforce.staff.read');
    if (!usePg) return sendSuccess(res, { sessions: [] });
    const businessUnitId = query && query.get('businessUnitId');
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    const params = [];
    const where = [];
    if (businessUnitId) {
      params.push(businessUnitId);
      where.push(`ts.business_unit_id = $${params.length}`);
    } else if (!scope.isSuperadmin && scope.businessUnitIds && scope.businessUnitIds.size > 0) {
      params.push(Array.from(scope.businessUnitIds));
      where.push(`ts.business_unit_id = ANY($${params.length}::uuid[])`);
    }
    const r = await db.query(
      `SELECT ts.*,
              COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                  'id', ta.id, 'staff_id', ta.staff_id, 'staff_name', st.name, 'attendance_status', ta.attendance_status
                ))
                FROM public.training_attendance ta
                JOIN public.staff st ON st.id = ta.staff_id
                WHERE ta.training_session_id = ts.id
              ), '[]'::jsonb) AS attendees
       FROM public.training_sessions ts
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
       ORDER BY ts.training_date DESC
       LIMIT 100`,
      params
    );
    return sendSuccess(res, { sessions: r.rows });
  }

  if (method === 'POST' && subPath === '/training-sessions-v2') {
    orgScopeService.assertPermission(scope, 'workforce.attendance.override');
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    if (!body.businessUnitId || !body.title || !body.trainingDate) {
      return sendError(res, 'businessUnitId, title, and trainingDate are required', 400, 'VALIDATION_ERROR');
    }
    orgScopeService.assertBusinessUnitAccess(scope, body.businessUnitId);
    const ins = await db.query(
      `INSERT INTO public.training_sessions (
         business_unit_id, city_id, title, training_date, start_time, end_time,
         pay_treatment, stipend_amount, notes, created_by
       ) VALUES ($1, $2, $3, $4::date, $5, $6, $7, $8, $9, $10)
       RETURNING *`,
      [
        body.businessUnitId,
        body.cityId || null,
        String(body.title).trim(),
        String(body.trainingDate).slice(0, 10),
        body.startTime || null,
        body.endTime || null,
        body.payTreatment || 'paid_full',
        Number(body.stipendAmount || 0),
        body.notes || null,
        actorName
      ]
    );
    return sendSuccess(res, { session: ins.rows[0] }, 201);
  }

  const trainAttMatch = subPath.match(/^\/training-sessions-v2\/([^/]+)\/attendance$/);
  if (method === 'POST' && trainAttMatch) {
    orgScopeService.assertPermission(scope, 'workforce.attendance.override');
    if (!usePg) return sendError(res, 'PostgreSQL required', 503, 'PERSISTENCE_UNAVAILABLE');
    const sessionId = decodeURIComponent(trainAttMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    if (!body.staffId || !body.attendanceStatus) {
      return sendError(res, 'staffId and attendanceStatus are required', 400, 'VALIDATION_ERROR');
    }
    const tsRes = await db.query('SELECT business_unit_id, city_id FROM public.training_sessions WHERE id = $1 LIMIT 1', [sessionId]);
    if (!tsRes.rows[0]) return sendError(res, 'Training session not found', 404, 'NOT_FOUND');
    orgScopeService.assertBusinessUnitAccess(scope, tsRes.rows[0].business_unit_id);
    if (scope.role === 'city_manager' && tsRes.rows[0].city_id) {
      orgScopeService.assertCityAccess(scope, tsRes.rows[0].city_id, tsRes.rows[0].business_unit_id);
    }
    const ins = await db.query(
      `INSERT INTO public.training_attendance (
         training_session_id, staff_id, attendance_status, marked_by, marked_at
       ) VALUES ($1, $2, $3, $4, CURRENT_TIMESTAMP)
       ON CONFLICT (training_session_id, staff_id) DO UPDATE
         SET attendance_status = EXCLUDED.attendance_status,
             marked_by = EXCLUDED.marked_by,
             marked_at = CURRENT_TIMESTAMP
       RETURNING *`,
      [sessionId, body.staffId, body.attendanceStatus, actorName]
    );
    return sendSuccess(res, { attendance: ins.rows[0] });
  }

  return false;
}

module.exports = {
  handleWorkforceRoute
};

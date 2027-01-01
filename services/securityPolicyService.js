/**
 * Centralized Phase 1A Security Policy, CORS, Content-Type, Auth-Precedence & CSRF Service
 *
 * Security Invariants:
 * 1. Default-deny: every POST /api action key MUST be explicitly classified in ACTION_POLICY.
 * 2. Strict Bearer precedence: explicitly supplied Authorization Bearer tokens override ambient
 *    cookies; invalid/revoked Bearer tokens return 401 immediately with ZERO fallback to cookies.
 * 3. Actor isolation: Admin Bearer never inherits Staff cookie privileges; Staff Bearer never
 *    inherits Admin cookie privileges; Admin/Staff CSRF cookies are never cross-paired.
 * 4. Double-submit CSRF using timingSafeEqual for all cookie-authenticated mutations.
 * 5. Fail-closed exact-origin CORS via ALLOWED_ORIGINS (wildcards, substrings, missing origins rejected).
 */

const crypto = require('crypto');
const adminSecurityService = require('./adminSecurityService');
const orgScopeService = require('./orgScopeService');

const STAFF_COOKIE_SESSION = 'cwp_stf_sess';
const STAFF_COOKIE_CSRF = 'cwp_stf_csrf';
const STAFF_SESSION_TTL_SECONDS = 30 * 24 * 60 * 60; // 30 days (matches STAFF_SESSION_TTL_MS)

// ---------------------------------------------------------------------------
// 1. Fail-Closed Exact-Origin CORS Allowlist
// ---------------------------------------------------------------------------
const CAPACITOR_ALLOWED_ORIGINS = [
  'https://staff.local.cwpdetailers.in',
  'https://staff-dev.local.cwpdetailers.in',
];

function getAllowedOrigins() {
  const allowed = new Set(CAPACITOR_ALLOWED_ORIGINS);
  const raw = String(process.env.ALLOWED_ORIGINS || '').trim();
  if (!raw) return allowed;

  for (const part of raw.split(',')) {
    const entry = part.trim().replace(/\/+$/, '');
    if (!entry || entry.includes('*')) continue;
    try {
      const u = new URL(entry);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') continue;
      if (u.username || u.password || u.pathname !== '/' || u.search || u.hash) continue;
      allowed.add(u.origin);
    } catch (_) {
      // Malformed origin entries are ignored (never relaxed)
    }
  }
  return allowed;
}

function isOriginAllowed(originHeader) {
  if (!originHeader || typeof originHeader !== 'string') return false;
  const trimmed = originHeader.trim().replace(/\/+$/, '');
  if (!trimmed || trimmed.includes('*')) return false;
  return getAllowedOrigins().has(trimmed);
}

function applyCorsHeaders(req, res) {
  const originHeader = req.headers && req.headers.origin ? String(req.headers.origin).trim() : '';
  res.setHeader('Vary', 'Origin');

  if (!originHeader) {
    return { originPresent: false, allowed: true, origin: null };
  }

  if (isOriginAllowed(originHeader)) {
    res.setHeader('Access-Control-Allow-Origin', originHeader);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, X-CSRF-Token, X-Step-Up-Token, X-CWP-Portal, X-CWP-Platform, X-CWP-Background-Poll, Idempotency-Key');
    return { originPresent: true, allowed: true, origin: originHeader };
  }

  // Disallowed origin: never emit wildcard or credentialed ACAO headers
  return { originPresent: true, allowed: false, origin: originHeader };
}

// ---------------------------------------------------------------------------
// 2. Content-Type & Constant-Time Comparison Helpers
// ---------------------------------------------------------------------------
function isStrictJsonContentType(req) {
  const raw = String((req.headers && req.headers['content-type']) || '').trim().toLowerCase();
  if (!raw) return false;
  const mime = raw.split(';')[0].trim();
  return mime === 'application/json';
}

function timingSafeEqualStrings(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = a.trim();
  const right = b.trim();
  if (!left || !right) return false;
  const bufA = Buffer.from(left, 'utf8');
  const bufB = Buffer.from(right, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

// ---------------------------------------------------------------------------
// 3. Authoritative POST /api Action Policy Registry (100% Dispatcher Coverage)
// ---------------------------------------------------------------------------
function buildActionPolicyMap() {
  const policies = Object.create(null);

  const register = (actions, cfg) => {
    for (const action of actions) {
      policies[action] = Object.freeze({
        actor: cfg.actor,
        readOnly: Boolean(cfg.readOnly),
        csrfExempt: Boolean(cfg.csrfExempt),
        requiredRole: cfg.requiredRole || null,
        requiredPermissions: Array.isArray(cfg.requiredPermissions) ? Object.freeze([...cfg.requiredPermissions]) : null,
        buScoped: Boolean(cfg.buScoped),
        blockedStatus: cfg.blockedStatus || null,
        blockedError: cfg.blockedError || null,
        allowOptionalAdmin: Boolean(cfg.allowOptionalAdmin),
        idempotentLogout: Boolean(cfg.idempotentLogout)
      });
    }
  };

  // Pre-auth / Public POST actions
  register(['getAdminCaptcha'], { actor: 'public', readOnly: true, csrfExempt: true });
  register(['verifyAdminPassword', 'verifyStaffPin'], { actor: 'public', readOnly: false, csrfExempt: true });
  register(['getStaffList'], { actor: 'public', readOnly: true, csrfExempt: true, allowOptionalAdmin: true });

  // Permanently blocked endpoint (S-05 / plaintext PIN exposure)
  register(['revealStaffPin'], {
    actor: 'admin',
    readOnly: false,
    blockedStatus: 410,
    blockedError: 'Gone: Plaintext PIN retrieval has been permanently disabled.'
  });

  // Explicit logout actions (CSRF-checked when cookie-authenticated; idempotent if unauthenticated)
  register(['logoutAdmin'], { actor: 'admin', readOnly: false, idempotentLogout: true });
  register(['logoutStaff'], { actor: 'staff', readOnly: false, idempotentLogout: true });

  // Admin-only Read-Only actions
  register([
    'verifyAdminSession',
    'getLeads',
    'getServices',
    'getServiceCatalog',
    'getPackages',
    'getPackageCatalog',
    'getSolarPricingTiers',
    'getAddons',
    'getAdminSettings',
    'getDashboardSummary',
    'getAuditLogs',
    'getCustomerPackages',
    'getPackageRedemptionHistory',
    'getEligiblePackagesForBooking',
    'getCustomerDccDetails',
    'getCustomerDccSubscriptions',
    'getDailyRouteReconciliation',
    'getDesignationsList',
    'getStaffHierarchy',
    'getAdminSecurityOverview',
    'adminGetAttendanceLocations',
    'adminGetStaffAttendance',
    'getStaffTrackingSummary',
    'getStaffTrackingData',
    'getStaffMovementHistory',
    'getStaffTrackingEvents',
    'getMapsConfig',
    'getFinanceBootstrap',
    'getPayments',
    'getPaymentDetails'
  ], { actor: 'admin', readOnly: true });

  // D-17 Scoped Read-Only actions (Stage 10.2 + Customer Management Audit)
  register(['getAllCustomers', 'getCustomerProfile', 'getCustomerTimeline', 'lookupPhoneMatch', 'getCustomerServiceJobs'], {
    actor: 'admin',
    readOnly: true,
    requiredPermissions: ['crm.customers.read']
  });
  register(['getBookings', 'getAllBookings', 'getConsumablesWatchlist', 'getDueConsumables'], {
    actor: 'admin',
    readOnly: true,
    requiredPermissions: ['ops.bookings.manage', 'ops.contracts.read']
  });
  register(['getBookingCancellationPreview'], {
    actor: 'admin',
    readOnly: true,
    requiredPermissions: ['ops.bookings.manage', 'ops.contracts.manage']
  });
  register(['getDccDailyJobs', 'getSpecialJobs'], {
    actor: 'admin',
    readOnly: true,
    requiredPermissions: ['ops.work.verify', 'ops.routes.manage', 'ops.bookings.manage', 'ops.staff.progress.view']
  });
  register(['getAllRoutes', 'getRoutes', 'getRouteDetails', 'getUnassignedDccVehicles', 'getTempRouteAssignments'], {
    actor: 'admin',
    readOnly: true,
    requiredPermissions: ['ops.routes.manage', 'ops.work.verify', 'ops.bookings.manage']
  });

  // Superadmin-only mutations
  register(['saveBusinessUnit'], { actor: 'admin', readOnly: false, requiredRole: 'superadmin' });

  // Admin-only Mutations (D-17 Role & Scope Enforced)
  register(['saveReceivingAccount'], {
    actor: 'admin',
    readOnly: false,
    buScoped: true,
    requiredPermissions: ['finance.gst.policy.manage']
  });
  register(['verifyStaffPayment', 'allocatePayment'], {
    actor: 'admin',
    readOnly: false,
    buScoped: true,
    requiredPermissions: ['finance.payment.record']
  });
  register(['reversePaymentAllocation', 'correctOrReversePayment'], {
    actor: 'admin',
    readOnly: false,
    buScoped: true,
    requiredPermissions: ['finance.allocation.reverse', 'finance.payment.record']
  });

  // D-17 Scoped Admin Mutations (Stage 10.2)
  register(['createBooking', 'createServiceJob', 'createServiceBooking', 'rescheduleServiceJob', 'bulkScheduleConsumables'], {
    actor: 'admin',
    readOnly: false,
    requiredPermissions: ['ops.bookings.manage']
  });
  register(['updateBooking', 'cancelBooking', 'cancelAndSettleBooking'], {
    actor: 'admin',
    readOnly: false,
    requiredPermissions: ['ops.bookings.manage', 'ops.contracts.manage']
  });
  register(['verifySpecialJob', 'reopenSpecialJob'], {
    actor: 'admin',
    readOnly: false,
    requiredPermissions: ['ops.work.verify']
  });
  register(['assignSpecialJob', 'reassignSpecialJob'], {
    actor: 'admin',
    readOnly: false,
    requiredPermissions: ['workforce.operations.assign', 'ops.bookings.manage']
  });
  register(['createTempRouteAssignment', 'endTempRouteAssignment'], {
    actor: 'admin',
    readOnly: false,
    requiredPermissions: ['ops.routes.manage', 'workforce.operations.substitute']
  });

  // D-17 Scoped Customer, Location & Asset Mutations
  register([
    'saveCustomer',
    'updateCustomer',
    'setCustomerActiveStatus',
    'saveCustomerLocation',
    'saveVehicle',
    'saveSolarInstallation'
  ], {
    actor: 'admin',
    readOnly: false,
    requiredPermissions: ['crm.customers.write']
  });
  register([
    'deleteCustomer',
    'archiveCustomer',
    'deleteCustomerLocation',
    'deleteVehicle',
    'deleteSolarInstallation'
  ], {
    actor: 'admin',
    readOnly: false,
    requiredPermissions: ['crm.asset.delete']
  });

  // D-17 Scoped Lead & Pipeline Mutations
  register(['saveLead', 'updateLead', 'addLeadNote'], {
    actor: 'admin',
    readOnly: false,
    requiredPermissions: ['crm.leads.write']
  });
  register(['updateLeadStage'], {
    actor: 'admin',
    readOnly: false,
    requiredPermissions: ['crm.leads.transition', 'crm.leads.write']
  });
  register(['convertLead'], {
    actor: 'admin',
    readOnly: false,
    requiredPermissions: ['crm.leads.convert']
  });
  register(['deleteLead'], {
    actor: 'admin',
    readOnly: false,
    requiredPermissions: ['crm.leads.write', 'crm.asset.delete']
  });

  // D-17 Scoped Catalogue & Pricing Mutations
  register([
    'saveService',
    'deleteService',
    'savePackage',
    'deletePackage',
    'saveSolarPricingTier',
    'deleteSolarPricingTier',
    'saveAddon',
    'deleteAddon'
  ], {
    actor: 'admin',
    readOnly: false,
    requiredPermissions: ['ops.bookings.manage']
  });

  // D-17 Scoped Admin Settings & Utilities
  register(['saveAdminSettings', 'backfillHindi'], {
    actor: 'admin',
    readOnly: false,
    requiredPermissions: ['admin.users.manage']
  });

  // D-17 Scoped Route & Entitlement Operations
  register([
    'createRoute',
    'updateRoute',
    'setRouteStatus',
    'deleteRoute',
    'assignStaffToRoute',
    'unassignStaffFromRoute',
    'addStopToRoute',
    'removeStopFromRoute',
    'moveStopBetweenRoutes',
    'reorderRouteStops',
    'moveStopInRoute'
  ], {
    actor: 'admin',
    readOnly: false,
    requiredPermissions: ['ops.routes.manage']
  });
  register([
    'renewCustomerDccSubscription',
    'stopCustomerDccSubscription',
    'cancelCustomerDccSubscription',
    'sellCustomerPackage',
    'cancelCustomerPackage'
  ], {
    actor: 'admin',
    readOnly: false,
    requiredPermissions: ['ops.bookings.manage', 'ops.contracts.manage']
  });
  register(['redeemPackageEntitlement'], {
    actor: 'admin',
    readOnly: false,
    requiredPermissions: ['ops.work.verify', 'ops.bookings.manage']
  });
  register(['deleteSpecialJob'], {
    actor: 'admin',
    readOnly: false,
    requiredPermissions: ['ops.bookings.manage']
  });

  // D-17 Scoped Staff, Designations, Attendance & Tracking Mutations
  register([
    'saveStaffMember',
    'toggleStaffActive',
    'deleteStaffMember',
    'unlockStaff',
    'cleanAndSyncStaff',
    'saveDesignation',
    'deleteDesignation'
  ], {
    actor: 'admin',
    readOnly: false,
    requiredPermissions: ['staff.manage']
  });
  register(['resetStaffPin'], {
    actor: 'admin',
    readOnly: false,
    requiredPermissions: ['staff.manage', 'staff.pin.reset']
  });
  register(['adminResolveMapsUrl', 'adminSaveAttendanceLocation', 'adminDeleteAttendanceLocation'], {
    actor: 'admin',
    readOnly: false,
    requiredPermissions: ['ops.attendance.manage']
  });
  register(['adminUpdateAttendanceStatus'], {
    actor: 'admin',
    readOnly: false,
    requiredPermissions: ['ops.attendance.manage', 'workforce.attendance.verify', 'workforce.attendance.override']
  });
  register(['pingStaffLocation', 'requestStaffLocationPing', 'acknowledgeTrackingAlert'], {
    actor: 'admin',
    readOnly: false,
    requiredPermissions: ['ops.work.verify', 'ops.routes.manage', 'ops.staff.progress.view']
  });

  // Authenticated Admin Self-Session & Trusted Device Actions
  register([
    'renameAdminDevice',
    'revokeAdminDevice',
    'revokeOtherAdminDevices',
    'logoutAdminSession',
    'logoutOtherAdminSessions',
    'logoutAllAdminSessions'
  ], { actor: 'admin', readOnly: false });

  // Staff-only Read-Only actions
  register([
    'getStaffAttendanceStatus'
  ], { actor: 'staff', readOnly: true });

  // Staff-only Mutations
  register([
    'submitStaffCheckIn',
    'submitStaffCheckOut',
    'syncCompletions',
    'recordStaffHeartbeat',
    'recordStaffLocationHeartbeat'
  ], { actor: 'staff', readOnly: false });

  // Dual Admin or Staff Read-Only actions (handlers enforce staff ownership)
  register([
    'getStaffData',
    'getStaffServiceHistory',
    'getPendingStaffPings',
    'checkStaffLocationPing',
    'getStaffRouteView',
    'getStaffRouteWorklist'
  ], { actor: 'admin_or_staff', readOnly: true });

  // Dual Admin or Staff Mutations (handlers enforce staff ownership & capabilities / pending_verification)
  register([
    'recordPayment',
    'recordDailyCleanWithPhoto',
    'respondToLocationPing',
    'respondStaffLocationPing',
    'enrollSpecialJob',
    'startSpecialJob',
    'uploadSpecialJobProofPhotos',
    'completeSpecialJob',
    'completeServiceBooking',
    'failServiceJob',
    'failServiceBooking',
    'failSpecialJob',
    'cancelSpecialJob'
  ], { actor: 'admin_or_staff', readOnly: false });

  return Object.freeze(policies);
}

const ACTION_POLICY = buildActionPolicyMap();

function getActionPolicy(action) {
  if (!action || typeof action !== 'string') return null;
  return Object.prototype.hasOwnProperty.call(ACTION_POLICY, action) ? ACTION_POLICY[action] : null;
}

// ---------------------------------------------------------------------------
// 4. Unified Actor Authentication + Strict Precedence + Cookie/CSRF Isolation
// ---------------------------------------------------------------------------
function verifyActorCsrf(actor, reqCookies, headerCsrf) {
  const csrfCookieName = actor === 'admin' ? adminSecurityService.COOKIE_CSRF : STAFF_COOKIE_CSRF;
  const cookieCsrf = String((reqCookies && reqCookies[csrfCookieName]) || '').trim();
  const supplied = String(headerCsrf || '').trim();
  return timingSafeEqualStrings(cookieCsrf, supplied);
}

function isTransientSessionLookupError(err) {
  if (!err) return false;
  if (err.isTransientSessionError) return true;
  const msgAndCode = `${err.message || ''} ${err.code || ''}`;
  return /ECONNRESET|ECONNREFUSED|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|Connection terminated|timeout exceeded/i.test(msgAndCode);
}

/**
 * Resolves authenticated actor for HTTP requests while enforcing:
 * - Bearer precedence with NO fallback to cookies when Bearer is supplied & invalid.
 * - Strict isolation between Admin and Staff cookies/CSRF tokens.
 */
async function authenticateRequest(req, policy, payload, resolvers, options = {}) {
  try {
    const { resolveAdminSession, resolveStaffSession } = resolvers;
  const reqCookies = adminSecurityService.parseCookies(req);
  const headerCsrf = String((req.headers && req.headers['x-csrf-token']) || '').trim();
  const authHeader = String((req.headers && req.headers.authorization) || '').trim();
  const allowedActors = policy.actor === 'admin_or_staff'
    ? new Set(['admin', 'staff'])
    : policy.actor === 'admin' || policy.actor === 'staff'
      ? new Set([policy.actor])
      : new Set();

  // Optional unauthenticated endpoints (e.g. redacted vs admin getStaffList)
  if (policy.actor === 'public') {
    if (policy.allowOptionalAdmin) {
      if (authHeader) {
        const match = authHeader.match(/^Bearer\s+(.+)$/i);
        const tok = match ? match[1].trim() : '';
        const adminSess = tok ? await resolveAdminSession(tok) : null;
        if (!adminSess) {
          return { ok: false, status: 401, error: 'Unauthorized: Invalid or expired Bearer token', unauthorized: true };
        }
        return { ok: true, actor: 'admin', adminSess, staffSess: null, token: tok, authMethod: 'bearer' };
      }
      const admCookie = String(reqCookies[adminSecurityService.COOKIE_SESSION] || '').trim();
      if (admCookie) {
        const adminSess = await resolveAdminSession(admCookie);
        return { ok: true, actor: adminSess ? 'admin' : 'public', adminSess, staffSess: null, token: adminSess ? admCookie : '', authMethod: adminSess ? 'cookie' : 'none' };
      }
      const bodyTok = payload && typeof payload === 'object' ? String(payload.token || payload.adminToken || '').trim() : '';
      if (bodyTok) {
        const adminSess = await resolveAdminSession(bodyTok);
        return { ok: true, actor: adminSess ? 'admin' : 'public', adminSess, staffSess: null, token: adminSess ? bodyTok : '', authMethod: adminSess ? 'body_token' : 'none' };
      }
    }
    return { ok: true, actor: 'public', adminSess: null, staffSess: null, token: '', authMethod: 'none' };
  }

  // Rule 1 & 2: Explicit Authorization header ALWAYS takes strict precedence; NEVER falls back to cookies
  if (authHeader) {
    const match = authHeader.match(/^Bearer\s+(.+)$/i);
    if (!match || !match[1].trim()) {
      return { ok: false, status: 401, error: 'Unauthorized: Malformed Bearer token' };
    }
    const bearerToken = match[1].trim();
    const adminSess = allowedActors.has('admin') || policy.actor === 'staff'
      ? await resolveAdminSession(bearerToken)
      : null;
    if (adminSess) {
      if (!allowedActors.has('admin')) {
        return { ok: false, status: 403, error: 'Forbidden: Staff credentials required for this operation' };
      }
      return { ok: true, actor: 'admin', adminSess, staffSess: null, token: bearerToken, authMethod: 'bearer' };
    }

    const staffSess = await resolveStaffSession(bearerToken);
    if (staffSess) {
      if (staffSess.inactive) {
        return { ok: false, status: 403, error: 'Forbidden: Staff account is inactive', inactive: true };
      }
      if (!allowedActors.has('staff')) {
        return { ok: false, status: 403, error: 'Forbidden: Admin authorization required' };
      }
      return { ok: true, actor: 'staff', adminSess: null, staffSess, token: bearerToken, authMethod: 'bearer' };
    }

    return { ok: false, status: 401, error: 'Unauthorized: Invalid, expired, or revoked Bearer token', unauthorized: true };
  }

  // Rule 2b: Query-string token (STRICTLY limited to Staff SSE compatibility until Phase 1D)
  if (options.allowQueryToken && options.queryToken) {
    const qTok = String(options.queryToken).trim();
    const staffSess = await resolveStaffSession(qTok);
    if (!staffSess) {
      return { ok: false, status: 401, error: 'Unauthorized: Invalid or expired stream token', unauthorized: true };
    }
    if (staffSess.inactive) {
      return { ok: false, status: 403, error: 'Forbidden: Staff account is inactive', inactive: true };
    }
    if (!allowedActors.has('staff')) {
      return { ok: false, status: 403, error: 'Forbidden: Staff token cannot access this resource' };
    }
    return { ok: true, actor: 'staff', adminSess: null, staffSess, token: qTok, authMethod: 'query_token' };
  }

  // Rule 3: Explicit transitional body token (without cookies overriding it)
  if (payload && typeof payload === 'object') {
    const staffBodyTok = String(payload.staffToken || '').trim();
    const adminBodyTok = String(payload.adminToken || '').trim();
    const genericBodyTok = String(payload.token || '').trim();

    if (staffBodyTok) {
      if (!allowedActors.has('staff')) {
        return { ok: false, status: 403, error: 'Forbidden: Admin authorization required' };
      }
      const staffSess = await resolveStaffSession(staffBodyTok);
      if (!staffSess) {
        return { ok: false, status: 401, error: 'Unauthorized: Invalid or expired staffToken', unauthorized: true };
      }
      if (staffSess.inactive) {
        return { ok: false, status: 403, error: 'Forbidden: Staff account is inactive', inactive: true };
      }
      return { ok: true, actor: 'staff', adminSess: null, staffSess, token: staffBodyTok, authMethod: 'body_token' };
    }

    if (adminBodyTok) {
      if (!allowedActors.has('admin')) {
        return { ok: false, status: 403, error: 'Forbidden: Staff credentials required' };
      }
      const adminSess = await resolveAdminSession(adminBodyTok);
      if (!adminSess) {
        return { ok: false, status: 401, error: 'Unauthorized: Invalid or expired adminToken', unauthorized: true };
      }
      return { ok: true, actor: 'admin', adminSess, staffSess: null, token: adminBodyTok, authMethod: 'body_token' };
    }

    if (genericBodyTok && !reqCookies[adminSecurityService.COOKIE_SESSION] && !reqCookies[STAFF_COOKIE_SESSION]) {
      const adminSess = await resolveAdminSession(genericBodyTok);
      if (adminSess) {
        if (!allowedActors.has('admin')) {
          return { ok: false, status: 403, error: 'Forbidden: Staff credentials required' };
        }
        return { ok: true, actor: 'admin', adminSess, staffSess: null, token: genericBodyTok, authMethod: 'body_token' };
      }
      const staffSess = await resolveStaffSession(genericBodyTok);
      if (staffSess) {
        if (staffSess.inactive) {
          return { ok: false, status: 403, error: 'Forbidden: Staff account is inactive', inactive: true };
        }
        if (!allowedActors.has('staff')) {
          return { ok: false, status: 403, error: 'Forbidden: Admin authorization required' };
        }
        return { ok: true, actor: 'staff', adminSess: null, staffSess, token: genericBodyTok, authMethod: 'body_token' };
      }
      if (!policy.idempotentLogout) {
        return { ok: false, status: 401, error: 'Unauthorized: Invalid or expired session token', unauthorized: true };
      }
    }
  }

  // Rule 4: Cookie-based authentication (STRICTLY isolated per actor & per CSRF cookie)
  const adminCookieToken = String(reqCookies[adminSecurityService.COOKIE_SESSION] || '').trim();
  const staffCookieToken = String(reqCookies[STAFF_COOKIE_SESSION] || '').trim();

  if (policy.actor === 'admin') {
    if (!adminCookieToken) {
      if (policy.idempotentLogout) {
        return { ok: true, actor: 'admin', adminSess: null, staffSess: null, token: '', authMethod: 'none' };
      }
      return { ok: false, status: 401, error: 'Unauthorized: Valid Admin session required', unauthorized: true };
    }
    const adminSess = await resolveAdminSession(adminCookieToken);
    if (!adminSess) {
      if (policy.idempotentLogout) {
        return { ok: true, actor: 'admin', adminSess: null, staffSess: null, token: adminCookieToken, authMethod: 'cookie_stale' };
      }
      return { ok: false, status: 401, error: 'Unauthorized: Admin session expired or invalid', unauthorized: true };
    }
    if (!policy.readOnly && !policy.csrfExempt && !verifyActorCsrf('admin', reqCookies, headerCsrf)) {
      return { ok: false, status: 403, error: 'CSRF verification failed. Please refresh the page and try again.' };
    }
    return { ok: true, actor: 'admin', adminSess, staffSess: null, token: adminCookieToken, authMethod: 'cookie' };
  }

  if (policy.actor === 'staff') {
    if (!staffCookieToken) {
      if (policy.idempotentLogout) {
        return { ok: true, actor: 'staff', adminSess: null, staffSess: null, token: '', authMethod: 'none' };
      }
      return { ok: false, status: 401, error: 'Unauthorized: Valid Staff session required', unauthorized: true };
    }
    const staffSess = await resolveStaffSession(staffCookieToken);
    if (!staffSess) {
      if (policy.idempotentLogout) {
        return { ok: true, actor: 'staff', adminSess: null, staffSess: null, token: staffCookieToken, authMethod: 'cookie_stale' };
      }
      return { ok: false, status: 401, error: 'Unauthorized: Staff session expired or invalid', unauthorized: true };
    }
    if (staffSess.inactive) {
      return { ok: false, status: 403, error: 'Forbidden: Staff account is inactive', inactive: true };
    }
    if (!policy.readOnly && !policy.csrfExempt && !verifyActorCsrf('staff', reqCookies, headerCsrf)) {
      return { ok: false, status: 403, error: 'CSRF verification failed for Staff cookie session.' };
    }
    return { ok: true, actor: 'staff', adminSess: null, staffSess, token: staffCookieToken, authMethod: 'cookie' };
  }

  // Dual actor cookie path: evaluate each actor independently with its own CSRF cookie
  if (policy.actor === 'admin_or_staff') {
    if (!adminCookieToken && !staffCookieToken) {
      return { ok: false, status: 401, error: 'Unauthorized: Valid Staff or Admin session required', unauthorized: true };
    }

    const portalHint = String((req.headers && req.headers['x-cwp-portal']) || '').toLowerCase().trim();
    const preferStaff = portalHint === 'staff' && Boolean(staffCookieToken);

    if (policy.readOnly || policy.csrfExempt) {
      if (preferStaff) {
        const staffSess = await resolveStaffSession(staffCookieToken);
        if (staffSess && staffSess.inactive) return { ok: false, status: 403, error: 'Forbidden: Staff account is inactive', inactive: true };
        if (staffSess) return { ok: true, actor: 'staff', adminSess: null, staffSess, token: staffCookieToken, authMethod: 'cookie' };
      }
      if (adminCookieToken) {
        const adminSess = await resolveAdminSession(adminCookieToken);
        if (adminSess) return { ok: true, actor: 'admin', adminSess, staffSess: null, token: adminCookieToken, authMethod: 'cookie' };
      }
      if (staffCookieToken) {
        const staffSess = await resolveStaffSession(staffCookieToken);
        if (staffSess && staffSess.inactive) return { ok: false, status: 403, error: 'Forbidden: Staff account is inactive', inactive: true };
        if (staffSess) return { ok: true, actor: 'staff', adminSess: null, staffSess, token: staffCookieToken, authMethod: 'cookie' };
      }
      return { ok: false, status: 401, error: 'Unauthorized: Valid Staff or Admin session required', unauthorized: true };
    }

    // Dual-actor cookie mutation: match header CSRF strictly to its owning actor cookie
    const adminSess = adminCookieToken ? await resolveAdminSession(adminCookieToken) : null;
    const staffSess = staffCookieToken ? await resolveStaffSession(staffCookieToken) : null;

    if (preferStaff && staffSess) {
      if (staffSess.inactive) {
        return { ok: false, status: 403, error: 'Forbidden: Staff account is inactive', inactive: true };
      }
      if (verifyActorCsrf('staff', reqCookies, headerCsrf)) {
        return { ok: true, actor: 'staff', adminSess: null, staffSess, token: staffCookieToken, authMethod: 'cookie' };
      }
    }
    if (adminSess && verifyActorCsrf('admin', reqCookies, headerCsrf)) {
      return { ok: true, actor: 'admin', adminSess, staffSess: null, token: adminCookieToken, authMethod: 'cookie' };
    }
    if (staffSess) {
      if (staffSess.inactive) {
        return { ok: false, status: 403, error: 'Forbidden: Staff account is inactive', inactive: true };
      }
      if (verifyActorCsrf('staff', reqCookies, headerCsrf)) {
        return { ok: true, actor: 'staff', adminSess: null, staffSess, token: staffCookieToken, authMethod: 'cookie' };
      }
    }

    if (!adminSess && !staffSess) {
      return { ok: false, status: 401, error: 'Unauthorized: Valid Staff or Admin session required', unauthorized: true };
    }
    return { ok: false, status: 403, error: 'CSRF verification failed. Token did not match authenticated session actor.' };
  }

  return { ok: false, status: 403, error: 'Forbidden' };
  } catch (err) {
    if (isTransientSessionLookupError(err)) {
      return {
        ok: false,
        status: 503,
        code: 'SERVICE_UNAVAILABLE',
        error: 'Authentication store temporarily unavailable'
      };
    }
    throw err;
  }
}

/**
 * Enforces central policy before POST /api dispatch.
 * Returns { allowed: true, auth } or { allowed: false, status, body }.
 */
async function enforcePostApiPolicy(req, payload, resolvers) {
  const action = payload && typeof payload.action === 'string' ? payload.action.trim() : '';
  const policy = getActionPolicy(action);
  if (!policy) {
    return {
      allowed: false,
      status: 403,
      body: { success: false, error: 'Forbidden: Unknown or unclassified API action: ' + action }
    };
  }

  const auth = await authenticateRequest(req, policy, payload, resolvers);
  if (!auth.ok) {
    return {
      allowed: false,
      status: auth.status || 401,
      body: {
        success: false,
        ...(auth.code ? { code: auth.code } : {}),
        error: auth.error || 'Unauthorized',
        ...(auth.unauthorized ? { unauthorized: true } : {}),
        ...(auth.inactive ? { inactive: true } : {})
      }
    };
  }

  if (policy.blockedStatus) {
    return {
      allowed: false,
      status: policy.blockedStatus,
      body: { success: false, error: policy.blockedError || 'This action has been disabled.' }
    };
  }

  if (policy.requiredRole === 'superadmin') {
    const role = String((auth.adminSess && (auth.adminSess.adminRole || auth.adminSess.role)) || '').toLowerCase();
    if (role !== 'superadmin') {
      return {
        allowed: false,
        status: 403,
        body: { success: false, code: 'ROLE_PERMISSION_DENIED', error: 'Forbidden: Superadmin role required' }
      };
    }
  }

  if (auth.actor === 'admin' && Array.isArray(policy.requiredPermissions) && policy.requiredPermissions.length > 0) {
    // Fail-closed: missing role MUST NEVER default to superadmin
    const rawRole = auth.adminSess && (auth.adminSess.adminRole || auth.adminSess.role);
    if (!rawRole || !String(rawRole).trim()) {
      return {
        allowed: false,
        status: 403,
        body: {
          success: false,
          code: 'ROLE_MISSING',
          error: 'Forbidden: Administrator role is missing from session.'
        }
      };
    }
    const normRole = orgScopeService.normalizeRole(rawRole);
    if (normRole !== 'superadmin') {
      const rolePerms = orgScopeService.D17_ROLE_PERMISSIONS[normRole] || {};
      const hasPerm = policy.requiredPermissions.some((p) => Boolean(rolePerms[p]));
      if (!hasPerm) {
        return {
          allowed: false,
          status: 403,
          body: {
            success: false,
            code: 'ROLE_PERMISSION_DENIED',
            error: `Forbidden: Role '${normRole}' lacks required D-17 permission (${policy.requiredPermissions.join(' | ')})`
          }
        };
      }
    }
  }

  return { allowed: true, policy, auth };
}

// ---------------------------------------------------------------------------
// 5. Staff HttpOnly Session & Double-Submit CSRF Cookie Helpers
// ---------------------------------------------------------------------------
function setStaffAuthCookies(req, res, sessionToken, csrfToken) {
  const isHttps = adminSecurityService.isHttpsRequest(req);
  adminSecurityService.appendSetCookie(
    res,
    adminSecurityService.buildCookieHeader(STAFF_COOKIE_SESSION, sessionToken, {
      httpOnly: true,
      secure: isHttps,
      sameSite: 'Lax',
      maxAge: STAFF_SESSION_TTL_SECONDS
    })
  );
  if (csrfToken) {
    adminSecurityService.appendSetCookie(
      res,
      adminSecurityService.buildCookieHeader(STAFF_COOKIE_CSRF, csrfToken, {
        httpOnly: false,
        secure: isHttps,
        sameSite: 'Lax',
        maxAge: STAFF_SESSION_TTL_SECONDS
      })
    );
  }
}

function clearStaffAuthCookies(req, res) {
  const isHttps = adminSecurityService.isHttpsRequest(req);
  adminSecurityService.appendSetCookie(
    res,
    adminSecurityService.buildCookieHeader(STAFF_COOKIE_SESSION, '', {
      httpOnly: true,
      secure: isHttps,
      sameSite: 'Lax',
      maxAge: 0
    })
  );
  adminSecurityService.appendSetCookie(
    res,
    adminSecurityService.buildCookieHeader(STAFF_COOKIE_CSRF, '', {
      httpOnly: false,
      secure: isHttps,
      sameSite: 'Lax',
      maxAge: 0
    })
  );
}

module.exports = {
  STAFF_COOKIE_SESSION,
  STAFF_COOKIE_CSRF,
  STAFF_SESSION_TTL_SECONDS,
  ACTION_POLICY,
  getAllowedOrigins,
  isOriginAllowed,
  applyCorsHeaders,
  isStrictJsonContentType,
  timingSafeEqualStrings,
  getActionPolicy,
  authenticateRequest,
  enforcePostApiPolicy,
  setStaffAuthCookies,
  clearStaffAuthCookies
};

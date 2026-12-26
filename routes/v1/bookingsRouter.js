/**
 * /api/v1/bookings Domain Router (Phase 4 — Unified Booking, Calendar, Slots & Work Execution)
 */
const { sendSuccess, sendError, readJsonBody } = require('./apiResponse');
const orgScopeService = require('../../services/orgScopeService');
const operationalCalendarService = require('../../services/operationalCalendarService');
const slotCapacityService = require('../../services/slotCapacityService');
const entitlementEligibilityService = require('../../services/entitlementEligibilityService');
const entitlementHistoryService = require('../../services/entitlementHistoryService');
const unifiedBookingService = require('../../services/unifiedBookingService');
const entitlementService = require('../../services/entitlementService');
const unifiedCalendarService = require('../../services/unifiedCalendarService');
const defaultDb = require('../../db');
const { createBookingCalendarPgRepo } = require('../../db/repositories/bookingCalendarPgRepo');

const defaultCal = operationalCalendarService.createCalendarEngine();
const defaultSlots = slotCapacityService.createSlotEngine(defaultCal);
const defaultEnt = entitlementService.createEntitlementEngine();
const defaultBookings = unifiedBookingService.createUnifiedBookingEngine({
  slotEngine: defaultSlots,
  entitlementEngine: defaultEnt
});

async function handleBookingsRoute({ method, subPath, query, req, res, authContext, deps = {} }) {
  if (!authContext || !authContext.actor) {
    return sendError(res, 'Authentication required', 401, 'UNAUTHORIZED');
  }

  const scope = authContext.scope || orgScopeService.buildActorScope(authContext.actor);
  const actorName = scope.username || 'admin';
  const db = deps.db || defaultDb;
  const usePg = !deps.calendarEngine && !deps.slotEngine && !deps.bookingEngine && db && typeof db.isConfigured === 'function' && db.isConfigured();
  const bookingPg = usePg ? createBookingCalendarPgRepo({ db }) : null;
  const cal = deps.calendarEngine || defaultCal;
  const slots = deps.slotEngine || defaultSlots;
  const bookings = deps.bookingEngine || defaultBookings;

  // GET /api/v1/bookings
  if (method === 'GET' && (subPath === '' || subPath === '/')) {
    orgScopeService.assertPermission(scope, 'org.read');
    if (usePg) {
      await bookingPg.assertReady();
      const rawLimit = query && query.get('limit') ? Number(query.get('limit')) : 250;
      const rawOffset = query && query.get('offset') ? Number(query.get('offset')) : 0;
      const limit = Number.isFinite(rawLimit) && rawLimit > 0 ? Math.min(500, Math.floor(rawLimit)) : 250;
      const offset = Number.isFinite(rawOffset) && rawOffset >= 0 ? Math.floor(rawOffset) : 0;

      const where = [];
      const params = [];
      if (!scope.isSuperadmin) {
        if (scope.role === 'customer') {
          params.push(scope.customerId || null);
          where.push(`b.customer_id = $${params.length}`);
        } else {
          if (scope.businessUnitIds && scope.businessUnitIds.size > 0) {
            params.push(Array.from(scope.businessUnitIds).map(String));
            where.push(`(c.business_unit_id IS NULL OR c.business_unit_id::text = ANY($${params.length}::text[]))`);
          }
          if (scope.cityIds && scope.cityIds.size > 0) {
            params.push(Array.from(scope.cityIds).map(String));
            where.push(`(c.city_id IS NULL OR c.city_id::text = ANY($${params.length}::text[]))`);
          }
        }
      }
      const customerIdFilter = query && query.get('customerId');
      if (customerIdFilter) {
        params.push(customerIdFilter);
        where.push(`b.customer_id = $${params.length}`);
      }
      const categoryFilter = query && query.get('category');
      const resolvedCategoryExpr = `
        CASE
          WHEN b.asset_type = 'solar' THEN 'solar'
          WHEN EXISTS (
            SELECT 1 FROM public.package_items pi2
            JOIN public.services s2 ON pi2.service_id = s2.id
            WHERE pi2.package_id = b.package_id
              AND LOWER(COALESCE(s2.category, '')) IN ('dcc', 'daily_car_cleaning')
          ) THEN 'dcc'
          WHEN EXISTS (
            SELECT 1 FROM public.booking_consumables bc
            LEFT JOIN public.services s3 ON bc.service_id = s3.id
            WHERE bc.booking_id = b.id
              AND (LOWER(COALESCE(bc.service_category, s3.category, '')) IN ('dcc', 'daily_car_cleaning') OR bc.cadence_mode = 'dcc_recurring')
          ) THEN 'dcc'
          WHEN LOWER(COALESCE(svc.category, '')) IN ('dcc', 'daily_car_cleaning') THEN 'dcc'
          WHEN COALESCE(p.name, '') ILIKE '%Daily Car Cleaning%' OR COALESCE(p.name, '') ~* '\\mdcc\\M' OR COALESCE(svc.name, '') ILIKE '%Daily Car Cleaning%' THEN 'dcc'
          WHEN b.frequency IN ('daily', 'alternate') THEN 'dcc'
          WHEN LOWER(COALESCE(svc.category, '')) IN ('car_wash', 'car_washing') THEN 'car_wash'
          WHEN LOWER(COALESCE(svc.category, '')) IN ('solar', 'solar_cleaning') THEN 'solar'
          WHEN LOWER(COALESCE(svc.category, '')) IN ('detailing', 'interior_detailing', 'exterior_detailing') THEN 'detailing'
          ELSE COALESCE(
            (SELECT CASE LOWER(COALESCE(s2.category, ''))
               WHEN 'daily_car_cleaning' THEN 'dcc' WHEN 'dcc' THEN 'dcc'
               WHEN 'car_washing' THEN 'car_wash' WHEN 'car_wash' THEN 'car_wash'
               WHEN 'solar_cleaning' THEN 'solar' WHEN 'solar' THEN 'solar'
               WHEN 'interior_detailing' THEN 'detailing' WHEN 'exterior_detailing' THEN 'detailing' WHEN 'detailing' THEN 'detailing'
               ELSE NULL END
             FROM public.package_items pi2 JOIN public.services s2 ON pi2.service_id = s2.id
             WHERE pi2.package_id = b.package_id ORDER BY s2.sort_order ASC, s2.name ASC LIMIT 1),
            NULL
          )
        END`;
      if (categoryFilter && categoryFilter !== 'all') {
        const normCat = String(categoryFilter).trim().toLowerCase();
        params.push(normCat === 'daily_car_cleaning' ? 'dcc' : normCat);
        where.push(`(${resolvedCategoryExpr}) = $${params.length}`);
      }
      const typeFilter = query && query.get('type');
      if (typeFilter === 'package') {
        where.push(`(b.package_id IS NOT NULL OR b.frequency IN ('daily', 'alternate'))`);
      } else if (typeFilter === 'one_time') {
        where.push(`(b.package_id IS NULL AND COALESCE(b.frequency, 'one_time') NOT IN ('daily', 'alternate'))`);
      }
      const statusFilter = query && query.get('status');
      if (statusFilter && statusFilter !== 'all') {
        params.push(String(statusFilter).trim().toLowerCase());
        where.push(`LOWER(COALESCE(b.status, '')) = $${params.length}`);
      }
      const paymentStatusFilter = query && query.get('paymentStatus');
      if (paymentStatusFilter && paymentStatusFilter !== 'all') {
        const psNorm = String(paymentStatusFilter).trim().toLowerCase();
        if (psNorm === 'open' || psNorm === 'unpaid_all') {
          where.push(`LOWER(COALESCE(b.status, '')) <> 'cancelled' AND (LOWER(COALESCE(b.payment_status, 'unpaid')) IN ('unpaid', 'partial', 'legacy_unverified') OR GREATEST(0, COALESCE(b.due_amount, COALESCE(b.total_amount, 0) - COALESCE(b.paid_amount, 0))) > 0)`);
        } else {
          params.push(psNorm);
          where.push(`LOWER(COALESCE(b.payment_status, 'unpaid')) = $${params.length}`);
        }
      }
      const searchFilter = query && query.get('search') ? String(query.get('search')).trim().toLowerCase() : '';
      if (searchFilter) {
        params.push(`%${searchFilter}%`);
        const sIdx = params.length;
        const rawDigits = searchFilter.replace(/\D/g, '');
        const normDigits = rawDigits.length === 12 && rawDigits.startsWith('91')
          ? rawDigits.slice(2)
          : rawDigits.length === 11 && rawDigits.startsWith('0')
            ? rawDigits.slice(1)
            : rawDigits;
        const isPhoneLike = normDigits.length >= 4 && !/[a-z]/.test(searchFilter);
        let phoneDigitSql = '';
        if (isPhoneLike) {
          params.push(`%${normDigits}%`);
          const dIdx = params.length;
          phoneDigitSql = ` OR
          regexp_replace(COALESCE(c.phone, ''), '[^0-9]', '', 'g') LIKE $${dIdx} OR
          regexp_replace(COALESCE(c.alt_phone, ''), '[^0-9]', '', 'g') LIKE $${dIdx}`;
        }
        where.push(`(
          LOWER(COALESCE(c.name, '')) LIKE $${sIdx} OR
          LOWER(COALESCE(c.name_hi, '')) LIKE $${sIdx} OR
          COALESCE(c.phone, '') LIKE $${sIdx} OR
          COALESCE(c.alt_phone, '') LIKE $${sIdx} OR
          LOWER(COALESCE(c.customer_code, '')) LIKE $${sIdx} OR
          LOWER(COALESCE(v.registration_no, '')) LIKE $${sIdx} OR
          LOWER(COALESCE(p.name, svc.name, '')) LIKE $${sIdx} OR
          LOWER(COALESCE(loc.label, '')) LIKE $${sIdx} OR
          LOWER(COALESCE(loc.address_text, '')) LIKE $${sIdx}${phoneDigitSql}
        )`);
      }
      const fromFilter = query && query.get('from');
      if (fromFilter && /^\d{4}-\d{2}-\d{2}$/.test(fromFilter)) {
        params.push(fromFilter);
        where.push(`COALESCE(b.end_date, b.start_date) >= $${params.length}::date`);
      }
      const toFilter = query && query.get('to');
      if (toFilter && /^\d{4}-\d{2}-\d{2}$/.test(toFilter)) {
        params.push(toFilter);
        where.push(`b.start_date <= $${params.length}::date`);
      }
      const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
      const countRes = await db.query(
        `SELECT COUNT(*)::int AS total_count,
                COUNT(*) FILTER (WHERE LOWER(COALESCE(b.status, '')) = 'active')::int AS active_count,
                COUNT(*) FILTER (WHERE b.package_id IS NOT NULL OR b.frequency IN ('daily', 'alternate'))::int AS package_count,
                COUNT(*) FILTER (WHERE b.package_id IS NULL AND COALESCE(b.frequency, 'one_time') NOT IN ('daily', 'alternate'))::int AS one_time_count,
                COUNT(*) FILTER (WHERE LOWER(COALESCE(b.status, '')) <> 'cancelled' AND LOWER(COALESCE(b.payment_status, 'unpaid')) IN ('unpaid', 'partial', 'legacy_unverified'))::int AS unpaid_count,
                COALESCE(SUM(CASE WHEN LOWER(COALESCE(b.status, '')) <> 'cancelled' THEN GREATEST(0, COALESCE(b.total_amount, 0) - COALESCE(b.paid_amount, 0)) ELSE 0 END), 0)::numeric(12,2) AS total_due
         FROM public.bookings b
         LEFT JOIN public.customers c ON c.id = b.customer_id
         LEFT JOIN public.packages p ON b.package_id = p.id
         LEFT JOIN public.services svc ON b.service_id = svc.id
         LEFT JOIN public.vehicles v ON b.vehicle_id = v.id
         LEFT JOIN public.service_locations loc ON b.location_id = loc.id
         ${whereSql}`,
        params
      );
      const totalCount = Number(countRes.rows[0]?.total_count || 0);
      const summary = {
        totalCount,
        activeCount: Number(countRes.rows[0]?.active_count || 0),
        packageCount: Number(countRes.rows[0]?.package_count || 0),
        oneTimeCount: Number(countRes.rows[0]?.one_time_count || 0),
        unpaidCount: Number(countRes.rows[0]?.unpaid_count || 0),
        totalDue: Number(countRes.rows[0]?.total_due || 0),
      };
      const r = await db.query(
        `SELECT b.*,
                c.name AS customer_name, c.name_hi AS customer_name_hi, c.phone AS customer_phone, c.alt_phone AS customer_alt_phone, c.customer_code,
                c.business_unit_id, c.city_id, c.zone_id,
                p.name AS package_name, p.validity_days AS package_validity_days,
                svc.name AS service_name, svc.category AS service_category,
                (${resolvedCategoryExpr}) AS resolved_category,
                v.registration_no, v.seater_type, v.car_model, v.car_color,
                si.panel_count, si.kw_load,
                loc.label AS location_label, loc.address_text,
                r_info.route_id,
                r_info.route_name,
                r_info.route_sequence_order,
                COALESCE(r_info.route_staff_id, b.assigned_dcc_staff_id, cnt_info.contract_staff_id) AS assigned_dcc_staff_id,
                COALESCE(r_info.route_staff_name, st.name, cnt_info.contract_staff_name) AS assigned_dcc_staff_name,
                COALESCE(r_info.route_staff_code, st.staff_code, cnt_info.contract_staff_code) AS assigned_dcc_staff_code
         FROM public.bookings b
         LEFT JOIN public.customers c ON c.id = b.customer_id
         LEFT JOIN public.packages p ON b.package_id = p.id
         LEFT JOIN public.services svc ON b.service_id = svc.id
         LEFT JOIN public.vehicles v ON b.vehicle_id = v.id
         LEFT JOIN public.solar_installations si ON b.solar_id = si.id
         LEFT JOIN public.service_locations loc ON b.location_id = loc.id
         LEFT JOIN public.staff st ON b.assigned_dcc_staff_id = st.id
         LEFT JOIN LATERAL (
           SELECT r.id AS route_id,
                  r.name AS route_name,
                  rs.sequence_order AS route_sequence_order,
                  r.staff_id AS route_staff_id,
                  r_st.name AS route_staff_name,
                  r_st.staff_code AS route_staff_code
           FROM public.route_stops rs
           JOIN public.routes r ON rs.route_id = r.id AND r.is_active = TRUE
           LEFT JOIN public.staff r_st ON r.staff_id = r_st.id
           WHERE b.status = 'active'
             AND b.asset_type = 'vehicle'
             AND rs.is_active = TRUE
             AND (
               rs.booking_id = b.id
               OR (b.vehicle_id IS NOT NULL AND rs.vehicle_id = b.vehicle_id)
             )
           ORDER BY (rs.booking_id = b.id) DESC, rs.updated_at DESC NULLS LAST, rs.created_at DESC
           LIMIT 1
         ) r_info ON TRUE
         LEFT JOIN LATERAL (
           SELECT cnt.assigned_staff_id AS contract_staff_id,
                  c_st.name AS contract_staff_name,
                  c_st.staff_code AS contract_staff_code
           FROM public.contracts cnt
           LEFT JOIN public.staff c_st ON cnt.assigned_staff_id = c_st.id
           WHERE b.status = 'active'
             AND b.asset_type = 'vehicle'
             AND cnt.contract_type = 'dcc'
             AND cnt.status = 'active'
             AND cnt.assigned_staff_id IS NOT NULL
             AND (
               (b.vehicle_id IS NOT NULL AND cnt.asset_id = b.vehicle_id)
               OR (b.vehicle_id IS NULL AND cnt.customer_id = b.customer_id)
             )
           ORDER BY (cnt.asset_id = b.vehicle_id) DESC NULLS LAST, cnt.created_at DESC
           LIMIT 1
         ) cnt_info ON TRUE
         ${whereSql}
         ORDER BY b.created_at DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
        [...params, limit, offset]
      );
      return sendSuccess(res, {
        bookings: r.rows,
        totalCount,
        summary,
        pagination: { limit, offset, totalCount },
        persistenceMode: 'postgresql'
      });
    }
    return sendSuccess(res, { bookings: Array.from(bookings.store?.bookings?.values?.() || []) });
  }

  // GET /api/v1/bookings/slots
  if (method === 'GET' && subPath === '/slots') {
    orgScopeService.assertPermission(scope, 'org.read');
    const dateStr = (query && query.get('date')) || operationalCalendarService.formatIstDate();
    const cityId = query && query.get('cityId');
    const zoneId = query && query.get('zoneId');
    let businessUnitId = query && query.get('businessUnitId');
    const serviceId = query && query.get('serviceId');
    let durationMinutes = query && query.get('durationMinutes') ? Number(query.get('durationMinutes')) : null;
    let bufferBeforeMinutes = 0;
    let bufferAfterMinutes = 0;
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    if (cityId) orgScopeService.assertCityAccess(scope, cityId, businessUnitId || null);
    if (zoneId && !scope.isSuperadmin && scope.role === 'supervisor' && scope.zoneIds?.size > 0 && !scope.zoneIds.has(String(zoneId))) {
      return sendError(res, 'Access denied for target Zone', 403, 'CROSS_ZONE_DENIED');
    }
    if (!businessUnitId && !scope.isSuperadmin && scope.businessUnitIds?.size === 1) {
      businessUnitId = Array.from(scope.businessUnitIds)[0];
    }
    if (usePg) {
      if (serviceId) {
        const svcRes = await db.query(
          `SELECT duration_minutes, buffer_before_minutes, buffer_after_minutes FROM public.services WHERE id = $1 LIMIT 1`,
          [serviceId]
        );
        if (svcRes.rows[0]) {
          durationMinutes = svcRes.rows[0].duration_minutes;
          bufferBeforeMinutes = Number(svcRes.rows[0].buffer_before_minutes || 0);
          bufferAfterMinutes = Number(svcRes.rows[0].buffer_after_minutes || 0);
        }
      }
      const closureStartDate = (query && query.get('closureStartDate')) || dateStr;
      const closureEndDate = (query && query.get('closureEndDate')) || dateStr;
      const [oh, closures, reservations] = await Promise.all([
        bookingPg.getOperatingHours({ businessUnitId, cityId, zoneId }),
        bookingPg.listClosures({ businessUnitId, cityId, startDate: closureStartDate, endDate: closureEndDate }),
        typeof bookingPg.listActiveSlotReservationRows === 'function'
          ? bookingPg.listActiveSlotReservationRows({ businessUnitId, cityId, zoneId, slotDate: dateStr })
          : bookingPg.listSlotReservations({ businessUnitId, cityId, zoneId, slotDate: dateStr })
      ]);
      const effectiveOh = operationalCalendarService.resolveEffectiveOperatingConfig(oh);
      const computed = slotCapacityService.computeAvailableSlotsFromDb({
        dateStr,
        config: effectiveOh,
        closures,
        reservations,
        durationMinutes,
        bufferBeforeMinutes,
        bufferAfterMinutes
      });
      return sendSuccess(res, {
        date: dateStr,
        ...computed,
        operatingHours: effectiveOh,
        closures: (closures || []).filter((c) => (c.status || 'active') === 'active'),
        reservations,
        persistenceMode: 'postgresql'
      });
    }
    const result = slots.getAvailableSlots({ businessUnitId, cityId, zoneId, dateStr, durationMinutes: durationMinutes || 30 });
    return sendSuccess(res, result);
  }

  // GET /api/v1/bookings/calendar/history
  if (method === 'GET' && subPath === '/calendar/history') {
    orgScopeService.assertPermission(scope, 'org.read');
    if (usePg) {
      if (!scope.isSuperadmin && (!scope.businessUnitIds || scope.businessUnitIds.size === 0) && (!scope.cityIds || scope.cityIds.size === 0)) {
        return sendError(res, 'Forbidden: Org scope required for calendar history', 403, 'SCOPE_FORBIDDEN');
      }
      const conds = [];
      const params = [];
      if (!scope.isSuperadmin) {
        if (scope.businessUnitIds && scope.businessUnitIds.size > 0) {
          params.push(Array.from(scope.businessUnitIds));
          conds.push(`(business_unit_id IS NULL OR business_unit_id = ANY($${params.length}::uuid[]))`);
        }
        if (scope.cityIds && scope.cityIds.size > 0) {
          params.push(Array.from(scope.cityIds));
          conds.push(`(city_id IS NULL OR city_id = ANY($${params.length}::uuid[]))`);
        }
      }
      const whereSql = conds.length > 0 ? `WHERE ${conds.join(' AND ')}` : '';
      const r = await db.query(
        `SELECT * FROM public.operating_calendar_audit_logs ${whereSql} ORDER BY created_at DESC LIMIT 50`,
        params
      );
      return sendSuccess(res, { history: r.rows });
    }
    return sendSuccess(res, { history: [] });
  }

  // GET /api/v1/bookings/calendar/events — Unified Calendar Projection (service_jobs + Solar AMC work_occurrences + DCC route summaries)
  if (method === 'GET' && subPath === '/calendar/events') {
    orgScopeService.assertPermission(scope, 'org.read');
    const businessUnitId = (query && query.get('businessUnitId')) || null;
    const cityId = (query && query.get('cityId')) || null;
    const zoneId = (query && query.get('zoneId')) || null;
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    if (cityId) orgScopeService.assertCityAccess(scope, cityId, businessUnitId || null);
    if (zoneId && !scope.isSuperadmin && scope.role === 'supervisor' && scope.zoneIds?.size > 0 && !scope.zoneIds.has(String(zoneId))) {
      return sendError(res, 'Access denied for target Zone', 403, 'CROSS_ZONE_DENIED');
    }
    if (!usePg) {
      return sendSuccess(res, { fromDate: null, toDate: null, events: [], dccRouteSummaries: [], counts: { totalEvents: 0, appointments: 0, solarAmcVisits: 0, dccRoutes: 0 } });
    }
    const todayIst = operationalCalendarService.formatIstDate();
    const fromDate = (query && (query.get('from') || query.get('date'))) || todayIst;
    const toDate = (query && (query.get('to') || query.get('date'))) || fromDate;

    const data = await unifiedCalendarService.getUnifiedCalendarEvents(db, {
      fromDate,
      toDate,
      serviceCategory: (query && query.get('category')) || null,
      staffId: (query && query.get('staffId')) || null,
      status: (query && query.get('status')) || null,
      businessUnitId,
      cityId,
      zoneId,
      includeDccSummary: (query && query.get('includeDccSummary')) !== 'false',
      scope,
    });
    return sendSuccess(res, { ...data, persistenceMode: 'postgresql' });
  }

  // POST /api/v1/bookings/calendar/closures/preview
  if (method === 'POST' && subPath === '/calendar/closures/preview') {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const startDate = String(body.startDate || body.start_date || '').slice(0, 10);
    const endDate = String(body.endDate || body.end_date || startDate).slice(0, 10);
    if (!startDate || endDate < startDate) {
      return sendError(res, 'Valid startDate and endDate (>= startDate) are required', 400, 'INVALID_DATE_RANGE');
    }
    if (usePg) {
      const [srRes, sjRes, woRes] = await Promise.all([
        db.query(
          `SELECT id, slot_date, slot_time, duration_minutes, status, booking_id
           FROM public.slot_reservations
           WHERE slot_date >= $1::date AND slot_date <= $2::date
             AND status IN ('reserved', 'confirmed')
           ORDER BY slot_date ASC, slot_time ASC`,
          [startDate, endDate]
        ),
        db.query(
          `SELECT id, scheduled_date, scheduled_time, status, service_category, booking_id
           FROM public.service_jobs
           WHERE deleted_at IS NULL
             AND scheduled_date >= $1::date AND scheduled_date <= $2::date
             AND status IN ('scheduled', 'assigned', 'enrolled', 'in_progress')
           ORDER BY scheduled_date ASC, scheduled_time ASC NULLS LAST`,
          [startDate, endDate]
        ),
        db.query(
          `SELECT id, scheduled_date, scheduled_time, work_status, contract_id
           FROM public.work_occurrences
           WHERE contract_id IS NOT NULL
             AND scheduled_date >= $1::date AND scheduled_date <= $2::date
             AND work_status IN ('unassigned', 'assigned', 'rescheduled', 'in_progress')
           ORDER BY scheduled_date ASC, scheduled_time ASC NULLS LAST`,
          [startDate, endDate]
        ),
      ]);
      const affectedCount = srRes.rows.length + sjRes.rows.length + woRes.rows.length;
      return sendSuccess(res, {
        affectedCount,
        affectedReservations: srRes.rows,
        affectedServiceJobs: sjRes.rows,
        affectedSolarVisits: woRes.rows,
        counts: {
          reservations: srRes.rows.length,
          serviceJobs: sjRes.rows.length,
          solarAmcVisits: woRes.rows.length,
        },
        requiresConfirmation: affectedCount > 0,
      });
    }
    return sendSuccess(res, { affectedCount: 0, affectedReservations: [], affectedServiceJobs: [], affectedSolarVisits: [], requiresConfirmation: false });
  }

  // POST /api/v1/bookings/calendar/config
  if (method === 'POST' && subPath === '/calendar/config') {
    orgScopeService.assertPermission(scope, 'org.zone.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    if (body.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, body.businessUnitId);
    if (body.cityId) orgScopeService.assertCityAccess(scope, body.cityId, body.businessUnitId || null);

    const openTime = String(body.openTime || operationalCalendarService.GLOBAL_DEFAULT_OPEN_TIME).slice(0, 5);
    const closeTime = String(body.closeTime || operationalCalendarService.GLOBAL_DEFAULT_CLOSE_TIME).slice(0, 5);
    try {
      operationalCalendarService.validateWorkingWindows([{ open: openTime, close: closeTime }]);
    } catch (err) {
      return sendError(res, err.message, 400, 'INVALID_TIME_RANGE');
    }

    const workingDays = Array.isArray(body.workingDays)
      ? body.workingDays.map(Number).filter((d) => d >= 0 && d <= 6)
      : [...operationalCalendarService.GLOBAL_DEFAULT_WORKING_DAYS];
    const weeklyOffDays = Array.isArray(body.weeklyOffDays)
      ? body.weeklyOffDays.map(Number).filter((d) => d >= 0 && d <= 6)
      : operationalCalendarService.GLOBAL_DEFAULT_WORKING_DAYS.filter((d) => !workingDays.includes(d));

    const weeklyWindows = body.weeklyWindows && typeof body.weeklyWindows === 'object' ? body.weeklyWindows : {};
    for (const [dow, wins] of Object.entries(weeklyWindows)) {
      if (Array.isArray(wins) && wins.length > 0) {
        try {
          operationalCalendarService.validateWorkingWindows(wins);
        } catch (err) {
          return sendError(res, `Day ${dow}: ${err.message}`, 400, 'INVALID_TIME_RANGE');
        }
      }
    }

    if (usePg) {
      if (typeof db.withTransaction !== 'function') {
        return sendError(res, 'Database transaction support is required for calendar mutations', 503, 'TRANSACTION_UNAVAILABLE');
      }
      await bookingPg.assertReady();
      const createdConfig = await db.withTransaction(async (client) => {
        const prevRes = await client.query(
          `SELECT * FROM public.operating_hours
           WHERE is_active = TRUE
             AND business_unit_id IS NOT DISTINCT FROM $1::uuid
             AND city_id IS NOT DISTINCT FROM $2::uuid
             AND zone_id IS NOT DISTINCT FROM $3::uuid
           ORDER BY updated_at DESC LIMIT 1`,
          [body.businessUnitId || null, body.cityId || null, body.zoneId || null]
        );
        const prevConfig = prevRes.rows[0] || null;
        await client.query(
          `UPDATE public.operating_hours
           SET is_active = FALSE, updated_at = CURRENT_TIMESTAMP
           WHERE is_active = TRUE
             AND business_unit_id IS NOT DISTINCT FROM $1::uuid
             AND city_id IS NOT DISTINCT FROM $2::uuid
             AND zone_id IS NOT DISTINCT FROM $3::uuid`,
          [body.businessUnitId || null, body.cityId || null, body.zoneId || null]
        );
        const r = await client.query(
          `INSERT INTO public.operating_hours (
             business_unit_id, city_id, zone_id, open_time, close_time, slot_step_minutes, hourly_capacity,
             working_days, weekly_off_days, weekly_windows_json, updated_by, is_active
           ) VALUES ($1, $2, $3, $4::time, $5::time, $6, $7, $8::int[], $9::int[], $10::jsonb, $11, TRUE)
           RETURNING *`,
          [
            body.businessUnitId || null,
            body.cityId || null,
            body.zoneId || null,
            openTime,
            closeTime,
            Number(body.slotStepMinutes || operationalCalendarService.GLOBAL_DEFAULT_SLOT_STEP_MINUTES),
            Number(body.hourlyCapacity || operationalCalendarService.GLOBAL_DEFAULT_HOURLY_CAPACITY),
            workingDays,
            weeklyOffDays,
            JSON.stringify(weeklyWindows),
            actorName
          ]
        );
        await client.query(
          `INSERT INTO public.operating_calendar_audit_logs (
             entity_type, entity_id, business_unit_id, city_id, zone_id, action, previous_value, new_value, changed_by
           ) VALUES ('operating_hours', $1, $2, $3, $4, 'update_weekly_hours', $5::jsonb, $6::jsonb, $7)`,
          [
            r.rows[0].id,
            body.businessUnitId || null,
            body.cityId || null,
            body.zoneId || null,
            JSON.stringify(prevConfig),
            JSON.stringify(r.rows[0]),
            actorName
          ]
        );
        return r.rows[0];
      });
      return sendSuccess(res, { config: createdConfig }, 201);
    }
    const config = cal.setOperatingConfig({ ...body, openTime, closeTime, workingDays, weeklyOffDays });
    return sendSuccess(res, { config });
  }

  // GET /api/v1/bookings/calendar/date-override?date=YYYY-MM-DD
  if (method === 'GET' && subPath === '/calendar/date-override') {
    orgScopeService.assertPermission(scope, 'org.read');
    const dateStr = String((query && query.get('date')) || operationalCalendarService.formatIstDate()).slice(0, 10);
    const businessUnitId = (query && query.get('businessUnitId')) || null;
    const cityId = (query && query.get('cityId')) || null;
    const zoneId = (query && query.get('zoneId')) || null;
    if (usePg) {
      const [oh, closures] = await Promise.all([
        bookingPg.getOperatingHours({ businessUnitId, cityId, zoneId }),
        bookingPg.listClosures({ businessUnitId, cityId, startDate: dateStr, endDate: dateStr })
      ]);
      const effectiveOh = operationalCalendarService.resolveEffectiveOperatingConfig(oh);
      const activeClosures = (closures || []).filter((c) => (c.status || 'active') === 'active');
      const dayRes = operationalCalendarService.resolveDayWindows({ dateStr, config: effectiveOh, closures: activeClosures });
      return sendSuccess(res, {
        date: dateStr,
        source: dayRes.source,
        isOpen: dayRes.isOpen,
        reason: dayRes.reason,
        effectiveWindows: dayRes.windows.map((w) => ({
          open: slotCapacityService.formatMinutesAsTime(w.startMin),
          close: slotCapacityService.formatMinutesAsTime(w.endMin)
        })),
        weeklyDefault: effectiveOh,
        overrides: activeClosures
      });
    }
    const cfg = cal.resolveConfig({ businessUnitId, cityId, zoneId });
    const dayRes = cal.resolveDayWindows({ dateStr, config: cal.resolveEffectiveOperatingConfig(cfg), closures: [] });
    return sendSuccess(res, {
      date: dateStr,
      source: dayRes.source,
      isOpen: dayRes.isOpen,
      reason: dayRes.reason,
      effectiveWindows: dayRes.windows.map((w) => ({
        open: slotCapacityService.formatMinutesAsTime(w.startMin),
        close: slotCapacityService.formatMinutesAsTime(w.endMin)
      })),
      weeklyDefault: cfg,
      overrides: []
    });
  }

  // POST /api/v1/bookings/calendar/date-override
  if (method === 'POST' && subPath === '/calendar/date-override') {
    orgScopeService.assertPermission(scope, 'org.zone.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    if (body.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, body.businessUnitId);
    if (body.cityId) orgScopeService.assertCityAccess(scope, body.cityId, body.businessUnitId || null);

    const dateStr = String(body.date || body.startDate || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      return sendError(res, 'Valid date (YYYY-MM-DD) is required', 400, 'INVALID_DATE');
    }
    const mode = String(body.mode || 'custom_hours');
    if (!['custom_hours', 'full_day_closure', 'partial_closure'].includes(mode)) {
      return sendError(res, 'Invalid override mode', 400, 'INVALID_OVERRIDE_MODE');
    }

    let specialWindows = [];
    let partialWindows = [];
    if (mode === 'custom_hours') {
      const openTime = String(body.openTime || '').slice(0, 5);
      const closeTime = String(body.closeTime || '').slice(0, 5);
      try {
        operationalCalendarService.validateWorkingWindows([{ open: openTime, close: closeTime }]);
      } catch (err) {
        return sendError(res, err.message, 400, 'INVALID_TIME_RANGE');
      }
      specialWindows = [{ open: openTime, close: closeTime }];
    } else if (mode === 'partial_closure') {
      const wins = Array.isArray(body.partialWindows) ? body.partialWindows : [];
      if (wins.length === 0) {
        return sendError(res, 'At least one partial closure window is required', 400, 'INVALID_TIME_RANGE');
      }
      try {
        operationalCalendarService.validateWorkingWindows(wins);
      } catch (err) {
        return sendError(res, err.message, 400, 'INVALID_TIME_RANGE');
      }
      partialWindows = wins.map((w) => ({
        start: String(w.start || w.open).slice(0, 5),
        end: String(w.end || w.close).slice(0, 5)
      }));
    }

    if (usePg) {
      if (typeof db.withTransaction !== 'function') {
        return sendError(res, 'Database transaction support is required for calendar mutations', 503, 'TRANSACTION_UNAVAILABLE');
      }
      await bookingPg.assertReady();
      const txResult = await db.withTransaction(async (client) => {
        const existingRes = await client.query(
          `SELECT * FROM public.operational_closures
           WHERE COALESCE(status, 'active') = 'active'
             AND start_date = $1::date AND end_date = $1::date
             AND business_unit_id IS NOT DISTINCT FROM $2::uuid
             AND city_id IS NOT DISTINCT FROM $3::uuid
             AND zone_id IS NOT DISTINCT FROM $4::uuid`,
          [dateStr, body.businessUnitId || null, body.cityId || null, body.zoneId || null]
        );
        if (existingRes.rows.length > 0 && !body.confirmReplace) {
          return { conflict: true, existingOverrides: existingRes.rows };
        }
        if (existingRes.rows.length > 0) {
          await client.query(
            `UPDATE public.operational_closures
             SET status = 'inactive'
             WHERE COALESCE(status, 'active') = 'active'
               AND start_date = $1::date AND end_date = $1::date
               AND business_unit_id IS NOT DISTINCT FROM $2::uuid
               AND city_id IS NOT DISTINCT FROM $3::uuid
               AND zone_id IS NOT DISTINCT FROM $4::uuid`,
            [dateStr, body.businessUnitId || null, body.cityId || null, body.zoneId || null]
          );
        }

        const isSpecial = mode === 'custom_hours';
        const closureType = mode === 'partial_closure' ? 'partial_day' : 'full_day';
        const ins = await client.query(
          `INSERT INTO public.operational_closures (
             business_unit_id, city_id, zone_id, start_date, end_date,
             closure_policy, is_special_working_day, closure_type,
             partial_windows_json, special_windows_json, status, reason, created_by
           ) VALUES ($1, $2, $3, $4::date, $4::date, $5, $6, $7, $8::jsonb, $9::jsonb, 'active', $10, $11)
           RETURNING *`,
          [
            body.businessUnitId || null,
            body.cityId || null,
            body.zoneId || null,
            dateStr,
            isSpecial ? null : (body.closurePolicy || 'exclude'),
            isSpecial,
            closureType,
            JSON.stringify(partialWindows),
            JSON.stringify(specialWindows),
            body.reason || (isSpecial ? `Custom hours ${specialWindows[0].open}-${specialWindows[0].close}` : mode),
            actorName
          ]
        );

        await client.query(
          `INSERT INTO public.operating_calendar_audit_logs (
             entity_type, entity_id, business_unit_id, city_id, zone_id, action, previous_value, new_value, effective_date, changed_by
           ) VALUES ('operational_closure', $1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8::date, $9)`,
          [
            ins.rows[0].id,
            body.businessUnitId || null,
            body.cityId || null,
            body.zoneId || null,
            `date_override_${mode}`,
            JSON.stringify(existingRes.rows),
            JSON.stringify(ins.rows[0]),
            dateStr,
            actorName
          ]
        );

        return { conflict: false, override: ins.rows[0] };
      });

      if (txResult.conflict) {
        return sendError(
          res,
          `An active date override already exists for ${dateStr}. Confirm to replace it.`,
          409,
          'OVERRIDE_EXISTS',
          { requiresConfirmation: true, existingOverrides: txResult.existingOverrides }
        );
      }

      return sendSuccess(res, { override: txResult.override, date: dateStr, mode }, 201);
    }

    const closure = cal.addClosure({
      businessUnitId: body.businessUnitId || null,
      cityId: body.cityId || null,
      zoneId: body.zoneId || null,
      startDate: dateStr,
      endDate: dateStr,
      policy: body.closurePolicy || 'exclude',
      isSpecialWorkingDay: mode === 'custom_hours',
      reason: body.reason || mode
    });
    return sendSuccess(res, { override: closure, date: dateStr, mode }, 201);
  }

  // DELETE /api/v1/bookings/calendar/date-override?date=YYYY-MM-DD (restore weekly default)
  if (method === 'DELETE' && subPath === '/calendar/date-override') {
    orgScopeService.assertPermission(scope, 'org.zone.manage');
    const dateStr = String((query && query.get('date')) || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      return sendError(res, 'Valid date (YYYY-MM-DD) is required', 400, 'INVALID_DATE');
    }
    const businessUnitId = (query && query.get('businessUnitId')) || null;
    const cityId = (query && query.get('cityId')) || null;
    const zoneId = (query && query.get('zoneId')) || null;
    if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
    if (cityId) orgScopeService.assertCityAccess(scope, cityId, businessUnitId);

    if (usePg) {
      if (typeof db.withTransaction !== 'function') {
        return sendError(res, 'Database transaction support is required for calendar mutations', 503, 'TRANSACTION_UNAVAILABLE');
      }
      await bookingPg.assertReady();
      const restoredCount = await db.withTransaction(async (client) => {
        const prev = await client.query(
          `UPDATE public.operational_closures
           SET status = 'inactive'
           WHERE COALESCE(status, 'active') = 'active'
             AND start_date = $1::date AND end_date = $1::date
             AND business_unit_id IS NOT DISTINCT FROM $2::uuid
             AND city_id IS NOT DISTINCT FROM $3::uuid
             AND zone_id IS NOT DISTINCT FROM $4::uuid
           RETURNING *`,
          [dateStr, businessUnitId, cityId, zoneId]
        );
        await client.query(
          `INSERT INTO public.operating_calendar_audit_logs (
             entity_type, business_unit_id, city_id, zone_id, action, previous_value, new_value, effective_date, changed_by
           ) VALUES ('operational_closure', $1, $2, $3, 'restore_weekly_default', $4::jsonb, '{}'::jsonb, $5::date, $6)`,
          [businessUnitId, cityId, zoneId, JSON.stringify(prev.rows), dateStr, actorName]
        );
        return prev.rows.length;
      });
      return sendSuccess(res, { date: dateStr, restoredCount });
    }
    return sendSuccess(res, { date: dateStr, restoredCount: 0 });
  }

  // POST /api/v1/bookings/calendar/closures
  if (method === 'POST' && subPath === '/calendar/closures') {
    orgScopeService.assertPermission(scope, 'org.zone.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    if (body.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, body.businessUnitId);
    if (body.cityId) orgScopeService.assertCityAccess(scope, body.cityId, body.businessUnitId || null);
    if (usePg) {
      if (typeof db.withTransaction !== 'function') {
        return sendError(res, 'Database transaction support is required for calendar mutations', 503, 'TRANSACTION_UNAVAILABLE');
      }
      await bookingPg.assertReady();
      const closure = await db.withTransaction(async (client) => {
        const r = await client.query(
          `INSERT INTO public.operational_closures (
             business_unit_id, city_id, zone_id, start_date, end_date, closure_policy, is_special_working_day, reason, created_by
           ) VALUES ($1, $2, $3, $4::date, $5::date, $6, $7, $8, $9)
           RETURNING *`,
          [
            body.businessUnitId || null,
            body.cityId || null,
            body.zoneId || null,
            body.startDate,
            body.endDate || body.startDate,
            body.closurePolicy || 'exclude',
            Boolean(body.isSpecialWorkingDay),
            body.reason || null,
            actorName
          ]
        );
        await client.query(
          `INSERT INTO public.operating_calendar_audit_logs (
             entity_type, entity_id, business_unit_id, city_id, zone_id, action, previous_value, new_value, effective_date, changed_by
           ) VALUES ('operational_closure', $1, $2, $3, $4, $5, 'null'::jsonb, $6::jsonb, $7::date, $8)`,
          [
            r.rows[0].id,
            body.businessUnitId || null,
            body.cityId || null,
            body.zoneId || null,
            body.isSpecialWorkingDay ? 'add_special_working_day' : 'add_closure',
            JSON.stringify(r.rows[0]),
            body.startDate,
            actorName
          ]
        );
        return r.rows[0];
      });
      return sendSuccess(res, { closure }, 201);
    }
    const closure = cal.addClosure(body);
    return sendSuccess(res, { closure }, 201);
  }

  // POST /api/v1/bookings/slots/reserve
  if (method === 'POST' && subPath === '/slots/reserve') {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    if (body.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, body.businessUnitId);
    if (body.cityId) orgScopeService.assertCityAccess(scope, body.cityId, body.businessUnitId || null);
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    if (usePg) {
      const r = await bookingPg.reserveSlot({ ...body, idempotencyKey });
      return sendSuccess(res, r, 201);
    }
    return sendError(res, 'Slot reservation requires PostgreSQL', 503, 'PERSISTENCE_UNAVAILABLE');
  }

  // POST /api/v1/bookings/occurrences/:id/outcome
  const occOutcomeMatch = subPath.match(/^\/occurrences\/([^/]+)\/outcome$/);
  if (method === 'POST' && occOutcomeMatch) {
    orgScopeService.assertPermission(scope, 'ops.work.execute');
    const workOccurrenceId = decodeURIComponent(occOutcomeMatch[1]);
    const body = await readJsonBody(req);
    if (usePg) {
      const r = await bookingPg.recordWorkOccurrenceOutcome({
        ...body,
        workOccurrenceId,
        assertScope: (occ) => orgScopeService.assertWorkAccess(scope, occ)
      });
      return sendSuccess(res, r);
    }
    return sendError(res, 'Work occurrence outcome requires PostgreSQL', 503, 'PERSISTENCE_UNAVAILABLE');
  }

  // POST /api/v1/bookings
  if (method === 'POST' && (subPath === '' || subPath === '/')) {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    const clientSuppliedFields = {
      paymentStatus: body.paymentStatus,
      paidAmount: body.paidAmount,
      dueAmount: body.dueAmount,
      unitPrice: body.unitPrice,
      totalAmount: body.totalAmount,
      discountAmount: body.discountAmount,
      taxAmount: body.taxAmount
    };
    if (usePg) {
      let effectiveBuId = body.businessUnitId || null;
      let effectiveCityId = body.cityId || null;
      if (body.customerId) {
        const cScopeRes = await db.query('SELECT business_unit_id, city_id FROM public.customers WHERE id = $1 LIMIT 1', [body.customerId]);
        const cRow = cScopeRes.rows[0];
        if (!cRow) return sendError(res, 'Customer not found', 404, 'NOT_FOUND');
        effectiveBuId = effectiveBuId || cRow.business_unit_id || null;
        effectiveCityId = effectiveCityId || cRow.city_id || null;
      }
      if (body.locationId && !effectiveCityId) {
        const lScopeRes = await db.query('SELECT city_id FROM public.service_locations WHERE id = $1 LIMIT 1', [body.locationId]);
        if (lScopeRes.rows[0]?.city_id) effectiveCityId = lScopeRes.rows[0].city_id;
      }
      if (effectiveBuId) orgScopeService.assertBusinessUnitAccess(scope, effectiveBuId);
      if (effectiveCityId) orgScopeService.assertCityAccess(scope, effectiveCityId, effectiveBuId);
      if (!scope.isSuperadmin && !effectiveBuId && !effectiveCityId) {
        return sendError(res, 'Forbidden: businessUnitId or cityId scope is required for non-superadmin booking creation', 403, 'SCOPE_FORBIDDEN');
      }
      if (!scope.isSuperadmin && !effectiveCityId && scope.cityIds && scope.cityIds.size > 0) {
        return sendError(res, 'Forbidden: cityId is required for city-scoped booking creation', 403, 'SCOPE_FORBIDDEN');
      }
      if (Array.isArray(body.addons) && body.addons.length > 0) {
        const catalogueService = require('../../services/catalogueService');
        const totalAddonUnits = body.addons.reduce((acc, a) => acc + Math.max(1, parseInt(a.quantity || 1, 10)), 0);
        let washCount = null;
        if (body.packageId) {
          const piRes = await db.query(
            `SELECT pi.quantity, s.category FROM public.package_items pi JOIN public.services s ON s.id = pi.service_id WHERE pi.package_id = $1`,
            [body.packageId]
          ).catch(() => ({ rows: [] }));
          if (piRes.rows.length > 0) washCount = catalogueService.resolveActualWashCount({ items: piRes.rows });
        } else if (body.serviceId) {
          const sRes = await db.query(`SELECT category FROM public.services WHERE id = $1 LIMIT 1`, [body.serviceId]).catch(() => ({ rows: [] }));
          if (sRes.rows[0]) washCount = catalogueService.resolveActualWashCount({ serviceCategory: sRes.rows[0].category });
        }
        catalogueService.validateAddonCap({ totalAddonUnits, washCount });
      }
      const result = await bookingPg.createBookingWithSlot({
        ...body,
        idempotencyKey,
        clientSuppliedFields
      });
      return sendSuccess(res, result, 201);
    }
    const result = await bookings.createAndConfirmBooking({
      ...body,
      idempotencyKey,
      actor: actorName,
      scope,
      clientSuppliedFields
    });
    return sendSuccess(res, result, 201);
  }

  // POST /api/v1/bookings/:id/assign
  const assignMatch = subPath.match(/^\/([^/]+)\/assign$/);
  if (method === 'POST' && assignMatch) {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const bookingId = decodeURIComponent(assignMatch[1]);
    const body = await readJsonBody(req);
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    if (usePg) {
      const result = await bookingPg.assignBookingStaffPg({
        bookingId,
        staff: body.staff || (body.staffId ? { id: body.staffId } : null),
        actor: actorName,
        idempotencyKey,
        assertScope: async (booking, client) => {
          if (scope.isSuperadmin) return true;
          const custRes = await client.query(
            'SELECT business_unit_id, city_id FROM public.customers WHERE id = $1 LIMIT 1',
            [booking.customer_id]
          );
          const cust = custRes.rows[0];
          if (cust && cust.business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, cust.business_unit_id);
          if (cust && cust.city_id && ['city_manager', 'supervisor', 'cleaner'].includes(scope.role)) {
            orgScopeService.assertCityAccess(scope, cust.city_id, cust.business_unit_id || null);
          }
          return true;
        }
      });
      return sendSuccess(res, { ...result, persistenceMode: 'postgresql' });
    }
    const booking = bookings.assignStaff(bookingId, body.staff, { actor: actorName, scope });
    return sendSuccess(res, { booking });
  }

  // POST /api/v1/bookings/:id/start
  const startMatch = subPath.match(/^\/([^/]+)\/start$/);
  if (method === 'POST' && startMatch) {
    orgScopeService.assertPermission(scope, 'ops.work.execute');
    const bookingId = decodeURIComponent(startMatch[1]);
    const body = await readJsonBody(req).catch(() => ({}));
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || (body && body.idempotencyKey) || null;
    if (usePg) {
      const result = await bookingPg.startBookingWorkPg({
        bookingId,
        actor: actorName,
        idempotencyKey,
        assertScope: async (booking, client) => {
          if (scope.isSuperadmin) return true;
          const custRes = await client.query(
            'SELECT business_unit_id, city_id, zone_id FROM public.customers WHERE id = $1 LIMIT 1',
            [booking.customer_id]
          );
          const cust = custRes.rows[0] || {};
          orgScopeService.assertWorkAccess(scope, {
            id: booking.id,
            assigned_staff_id: booking.assigned_dcc_staff_id || null,
            business_unit_id: booking.business_unit_id || cust.business_unit_id || null,
            city_id: booking.city_id || cust.city_id || null,
            zone_id: booking.zone_id || cust.zone_id || null
          });
          return true;
        }
      });
      return sendSuccess(res, { ...result, persistenceMode: 'postgresql' });
    }
    const booking = bookings.startWork(bookingId, { actorScope: scope });
    return sendSuccess(res, { booking });
  }

  // POST /api/v1/bookings/:id/complete
  const completeMatch = subPath.match(/^\/([^/]+)\/complete$/);
  if (method === 'POST' && completeMatch) {
    orgScopeService.assertPermission(scope, 'ops.work.execute');
    const bookingId = decodeURIComponent(completeMatch[1]);
    const body = await readJsonBody(req).catch(() => ({}));
    const idempotencyKey = (req.headers && req.headers['idempotency-key']) || (body && body.idempotencyKey) || null;
    if (usePg) {
      const result = await bookingPg.completeBookingWorkPg({
        bookingId,
        actor: actorName,
        idempotencyKey,
        assertScope: async (booking, client) => {
          if (scope.isSuperadmin) return true;
          const custRes = await client.query(
            'SELECT business_unit_id, city_id, zone_id FROM public.customers WHERE id = $1 LIMIT 1',
            [booking.customer_id]
          );
          const cust = custRes.rows[0] || {};
          orgScopeService.assertWorkAccess(scope, {
            id: booking.id,
            assigned_staff_id: booking.assigned_dcc_staff_id || null,
            business_unit_id: booking.business_unit_id || cust.business_unit_id || null,
            city_id: booking.city_id || cust.city_id || null,
            zone_id: booking.zone_id || cust.zone_id || null
          });
          return true;
        }
      });
      return sendSuccess(res, { ...result, persistenceMode: 'postgresql' });
    }
    const result = bookings.completeWork(bookingId, { idempotencyKey, actor: actorName, actorScope: scope });
    return sendSuccess(res, result);
  }

  // POST /api/v1/bookings/:id/cancel
  const cancelMatch = subPath.match(/^\/([^/]+)\/cancel$/);
  if (method === 'POST' && cancelMatch) {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const bookingId = decodeURIComponent(cancelMatch[1]);
    const body = await readJsonBody(req);
    if (usePg) {
      const result = await bookingPg.cancelBookingWithSlot({
        bookingId,
        reason: body.reason || null,
        assertScope: async (booking, client) => {
          if (scope.isSuperadmin) return true;
          const custRes = await client.query(
            'SELECT business_unit_id, city_id FROM public.customers WHERE id = $1 LIMIT 1',
            [booking.customer_id]
          );
          const cust = custRes.rows[0];
          if (cust && cust.business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, cust.business_unit_id);
          if (cust && cust.city_id && ['city_manager', 'supervisor', 'cleaner'].includes(scope.role)) {
            orgScopeService.assertCityAccess(scope, cust.city_id, cust.business_unit_id || null);
          }
          return true;
        }
      });
      return sendSuccess(res, result);
    }
    const booking = bookings.cancelBooking(bookingId, { reason: body.reason, actor: actorName, scope });
    return sendSuccess(res, { booking });
  }

  // GET /api/v1/bookings/:bookingId/entitlements
  const entSummaryMatch = subPath.match(/^\/([^/]+)\/entitlements$/);
  if (method === 'GET' && entSummaryMatch) {
    orgScopeService.assertPermission(scope, 'org.read');
    const bookingId = decodeURIComponent(entSummaryMatch[1]);
    const targetDate = (query && query.get('date')) || operationalCalendarService.formatIstDate();
    if (usePg) {
      const summary = await entitlementEligibilityService.getBookingEntitlementSummary(db, bookingId, targetDate);
      if (summary.booking.business_unit_id) {
        orgScopeService.assertBusinessUnitAccess(scope, summary.booking.business_unit_id);
      }
      return sendSuccess(res, summary);
    }
    return sendError(res, 'PostgreSQL required for entitlement summary', 503, 'PG_REQUIRED');
  }

  // POST /api/v1/bookings/:bookingId/visits/schedule
  const entSchedMatch = subPath.match(/^\/([^/]+)\/visits\/schedule$/);
  if (method === 'POST' && entSchedMatch) {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const bookingId = decodeURIComponent(entSchedMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    if (!body.consumableId || !body.scheduledDate || !body.scheduledTime) {
      return sendError(res, 'consumableId, scheduledDate, and scheduledTime are required', 400, 'VALIDATION_ERROR');
    }
    if (usePg) {
      const result = await entitlementEligibilityService.scheduleServiceVisit(db, {
        bookingId,
        consumableId: body.consumableId,
        scheduledDate: body.scheduledDate,
        scheduledTime: body.scheduledTime,
        staffId: body.staffId || body.assignedStaffId || null,
        notes: body.notes || null,
        idempotencyKey: body.idempotencyKey || null,
        actor: actorName
      });
      return sendSuccess(res, result, 201);
    }
    return sendError(res, 'PostgreSQL required for visit scheduling', 503, 'PG_REQUIRED');
  }

  // POST /api/v1/bookings/visits/:visitId/start
  const entStartMatch = subPath.match(/^\/visits\/([^/]+)\/start$/);
  if (method === 'POST' && entStartMatch) {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const visitId = decodeURIComponent(entStartMatch[1]);
    if (usePg) {
      const visit = await entitlementEligibilityService.startServiceVisit(db, { serviceJobId: visitId, actor: actorName });
      return sendSuccess(res, { visit });
    }
    return sendError(res, 'PostgreSQL required', 503, 'PG_REQUIRED');
  }

  // POST /api/v1/bookings/visits/:visitId/complete
  const entCompMatch = subPath.match(/^\/visits\/([^/]+)\/complete$/);
  if (method === 'POST' && entCompMatch) {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const visitId = decodeURIComponent(entCompMatch[1]);
    if (usePg) {
      const visit = await entitlementEligibilityService.completeServiceVisit(db, { serviceJobId: visitId, actor: actorName });
      return sendSuccess(res, { visit });
    }
    return sendError(res, 'PostgreSQL required', 503, 'PG_REQUIRED');
  }

  // POST /api/v1/bookings/visits/:visitId/cancel
  const entCancelMatch = subPath.match(/^\/visits\/([^/]+)\/cancel$/);
  if (method === 'POST' && entCancelMatch) {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const visitId = decodeURIComponent(entCancelMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    if (usePg) {
      const visit = await entitlementEligibilityService.cancelServiceVisit(db, {
        serviceJobId: visitId,
        reason: body.reason || null,
        actor: actorName
      });
      return sendSuccess(res, { visit });
    }
    return sendError(res, 'PostgreSQL required', 503, 'PG_REQUIRED');
  }

  // POST /api/v1/bookings/visits/:visitId/reschedule
  const entReschedMatch = subPath.match(/^\/visits\/([^/]+)\/reschedule$/);
  if (method === 'POST' && entReschedMatch) {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const visitId = decodeURIComponent(entReschedMatch[1]);
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    if (!body.newDate || !body.newTime) {
      return sendError(res, 'newDate and newTime are required', 400, 'VALIDATION_ERROR');
    }
    if (usePg) {
      const visit = await entitlementEligibilityService.rescheduleServiceVisit(db, {
        serviceJobId: visitId,
        newDate: body.newDate,
        newTime: body.newTime,
        actor: actorName
      });
      return sendSuccess(res, { visit });
    }
    return sendError(res, 'PostgreSQL required', 503, 'PG_REQUIRED');
  }

  // GET /api/v1/bookings/:bookingId/consumables/:consumableId/history
  const entHistMatch = subPath.match(/^\/([^/]+)\/consumables\/([^/]+)\/history$/);
  if (method === 'GET' && entHistMatch) {
    orgScopeService.assertPermission(scope, 'org.read');
    const bookingId = decodeURIComponent(entHistMatch[1]);
    const consumableId = decodeURIComponent(entHistMatch[2]);
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRe.test(bookingId) || !uuidRe.test(consumableId)) {
      return sendError(res, 'Invalid bookingId or consumableId format', 400, 'VALIDATION_ERROR');
    }
    if (usePg) {
      const filters = {
        eventType: (query && query.get('eventType')) || 'all',
        startDate: (query && query.get('startDate')) || null,
        endDate: (query && query.get('endDate')) || null,
        search: (query && query.get('search')) || '',
        page: Number((query && query.get('page')) || 1),
        pageSize: Number((query && query.get('pageSize')) || 25),
      };
      const result = await entitlementHistoryService.getConsumableHistory(db, {
        bookingId,
        consumableId,
        scope,
        filters,
      });
      return sendSuccess(res, result);
    }
    return sendError(res, 'PostgreSQL required for entitlement history', 503, 'PG_REQUIRED');
  }

  // GET /api/v1/bookings/:bookingId/consumables/:consumableId/history/:eventId
  const entHistDetailMatch = subPath.match(/^\/([^/]+)\/consumables\/([^/]+)\/history\/([^/]+)$/);
  if (method === 'GET' && entHistDetailMatch) {
    orgScopeService.assertPermission(scope, 'org.read');
    const bookingId = decodeURIComponent(entHistDetailMatch[1]);
    const consumableId = decodeURIComponent(entHistDetailMatch[2]);
    const eventId = decodeURIComponent(entHistDetailMatch[3]);
    const uuidRe = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    if (!uuidRe.test(bookingId) || !uuidRe.test(consumableId)) {
      return sendError(res, 'Invalid bookingId or consumableId format', 400, 'VALIDATION_ERROR');
    }
    if (usePg) {
      const detail = await entitlementHistoryService.getConsumableEventDetail(db, {
        bookingId,
        consumableId,
        eventId,
        scope,
      });
      return sendSuccess(res, detail);
    }
    return sendError(res, 'PostgreSQL required for entitlement event detail', 503, 'PG_REQUIRED');
  }

  // --- Canonical Bookings & Special Jobs v1 Endpoints (B7-B1 — Zero opsBridge) ---
  const bookingLifecycleService = deps.bookingLifecycleService || require('../../services/bookingLifecycleService');
  const specialJobsService = deps.specialJobsService || require('../../services/specialJobsService');
  const bookingService = deps.bookingService || require('../../services/bookingService');
  const rtSvc = deps.realtimeEventService || require('../../services/realtimeEventService');
  const repos = deps.repos || require('../../db/repositories');

  if (method === 'POST' && subPath === '/legacy-create') {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const body = await readJsonBody(req);
    const idempotencyKey = (req && req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    const result = await bookingLifecycleService.createBooking(body, { actor: actorName, scope, idempotencyKey });
    deps.invalidateLiveCustomersCache?.();
    return sendSuccess(res, result);
  }

  // POST /api/v1/bookings/create-one-time — Atomic booking + slot reservation + service_jobs + entitlement reserve
  if (method === 'POST' && subPath === '/create-one-time') {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const idempotencyKey = (req && req.headers && req.headers['idempotency-key']) || body.idempotencyKey || null;
    const result = await bookingLifecycleService.createAtomicOneTimeBooking(body, { actor: actorName, scope, idempotencyKey });
    deps.invalidateLiveCustomersCache?.();
    return sendSuccess(res, result, 201);
  }

  const patchBookingMatch = subPath.match(/^\/([^/]+)$/);
  if (method === 'PATCH' && patchBookingMatch) {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const bookingId = decodeURIComponent(patchBookingMatch[1]);
    const body = await readJsonBody(req);
    const result = await bookingLifecycleService.updateBooking(bookingId, body, { actor: actorName, scope });
    deps.invalidateLiveCustomersCache?.();
    return sendSuccess(res, result);
  }

  const cancelPreviewMatch = subPath.match(/^\/([^/]+)\/cancellation-preview$/);
  if (method === 'GET' && cancelPreviewMatch) {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const bookingId = decodeURIComponent(cancelPreviewMatch[1]);
    if (!scope.isSuperadmin && repos && repos.bookings) {
      const targetBooking = await repos.bookings.findById(bookingId);
      if (targetBooking) {
        orgScopeService.assertPermission(scope, 'ops.bookings.manage', {
          businessUnitId: targetBooking.business_unit_id || null,
          cityId: targetBooking.city_id || null
        });
      }
    }
    const preview = await bookingService.getBookingCancellationPreview({ bookingId });
    return sendSuccess(res, preview);
  }

  const cancelSettleMatch = subPath.match(/^\/([^/]+)\/cancel-and-settle$/);
  if (method === 'POST' && cancelSettleMatch) {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const bookingId = decodeURIComponent(cancelSettleMatch[1]);
    const body = await readJsonBody(req);
    if (!scope.isSuperadmin && repos && repos.bookings) {
      const targetBooking = await repos.bookings.findById(bookingId);
      if (targetBooking) {
        orgScopeService.assertPermission(scope, 'ops.bookings.manage', {
          businessUnitId: targetBooking.business_unit_id || null,
          cityId: targetBooking.city_id || null
        });
      }
    }
    const result = await bookingService.cancelAndSettleCentralBooking({
      bookingId,
      reason: body.reason || body.cancellationReason || body.notes,
      remarks: body.remarks || body.cancellationRemarks,
      settlementMode: body.settlementMode || 'keep',
      settledAmount: body.settledAmount,
      effectiveEndDate: body.effectiveEndDate
    }, actorName);
    deps.invalidateLiveCustomersCache?.();
    rtSvc.broadcastAdminRealtimeEvent('CUSTOMER_ASSIGNMENT_CHANGED', { action: 'cancelled', bookingId });
    return sendSuccess(res, result);
  }

  if (method === 'POST' && subPath === '/service-jobs') {
    orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    const body = orgScopeService.stripEscalationFields(await readJsonBody(req));
    const result = await specialJobsService.createServiceJob(body, { actor: actorName, scope });
    return sendSuccess(res, result);
  }

  const jobReportMatch = subPath.match(/^\/special-jobs\/([^/]+)\/report$/);
  if (method === 'GET' && jobReportMatch) {
    const report = await require('../../services/jobReportService').getJobReport(decodeURIComponent(jobReportMatch[1]), scope);
    return sendSuccess(res, report);
  }

  if (method === 'GET' && subPath === '/special-jobs') {
    orgScopeService.assertPermission(scope, 'ops.work.verify');
    const filters = query ? Object.fromEntries(query.entries()) : {};
    const result = await specialJobsService.listSpecialJobs(filters, { scope });
    return sendSuccess(res, result);
  }

  const specialJobActionMatch = subPath.match(/^\/special-jobs\/([^/]+)\/(assign|reassign|reschedule|enroll|start|proof-photos|complete|verify|reopen|cancel|fail)$/);
  if (method === 'POST' && specialJobActionMatch) {
    const jobId = decodeURIComponent(specialJobActionMatch[1]);
    const op = specialJobActionMatch[2];
    const maxBodyBytes = ['start', 'proof-photos', 'complete'].includes(op) ? 10 * 1024 * 1024 : 256 * 1024;
    const body = await readJsonBody(req, maxBodyBytes);
    const isStaff = authContext.actorType === 'staff';
    const isStaffAllowed = ['enroll', 'start', 'proof-photos', 'complete', 'fail'].includes(op);
    if (isStaff) {
      if (!isStaffAllowed) return sendError(res, 'Admin session required', 403, 'FORBIDDEN');
      orgScopeService.assertPermission(scope, 'ops.attendance.self');
    } else if (op === 'verify' || op === 'reopen') {
      orgScopeService.assertPermission(scope, 'ops.work.verify');
    } else if (op === 'assign' || op === 'reassign') {
      orgScopeService.assertPermission(scope, 'workforce.operations.assign');
    } else {
      orgScopeService.assertPermission(scope, 'ops.bookings.manage');
    }

    const staffId = isStaff ? (scope.staffId || authContext.actor.staffId || authContext.actor.staffCode) : null;
    const ctxOpts = { actor: actorName, isStaff, staffId, scope };

    let result;
    if (op === 'assign') result = await specialJobsService.assignSpecialJob({ ...body, jobId, id: jobId }, ctxOpts);
    else if (op === 'reassign') result = await specialJobsService.reassignSpecialJob({ ...body, jobId, id: jobId }, ctxOpts);
    else if (op === 'reschedule') result = await specialJobsService.rescheduleServiceJob({ ...body, jobId, id: jobId }, ctxOpts);
    else if (op === 'enroll') result = await specialJobsService.enrollSpecialJob(jobId, body, ctxOpts);
    else if (op === 'start') result = await specialJobsService.startSpecialJob(jobId, body, ctxOpts);
    else if (op === 'proof-photos') result = await specialJobsService.uploadSpecialJobProofPhotos(jobId, body, ctxOpts);
    else if (op === 'complete') result = await specialJobsService.completeSpecialJob(jobId, body, ctxOpts);
    else if (op === 'verify') result = await specialJobsService.verifySpecialJob(jobId, body, ctxOpts);
    else if (op === 'reopen') result = await specialJobsService.reopenSpecialJob(jobId, body, ctxOpts);
    else if (op === 'cancel') result = await specialJobsService.cancelSpecialJob(jobId, body, ctxOpts);
    else if (op === 'fail') result = await specialJobsService.failServiceJob(jobId, body, ctxOpts);

    if (['assign', 'reassign', 'reschedule', 'enroll', 'start', 'complete', 'verify', 'reopen', 'cancel', 'fail'].includes(op)) {
      deps.invalidateLiveCustomersCache?.();
    }
    return sendSuccess(res, result);
  }

  return false;
}

module.exports = {
  handleBookingsRoute
};

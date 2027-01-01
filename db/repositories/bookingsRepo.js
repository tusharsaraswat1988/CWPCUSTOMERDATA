/**
 * Repository for Central Booking Engine (BRD v1.0)
 * Tables: public.bookings, public.booking_addons
 */

'use strict';

const db = require('../index');
const { createCatalogueEntitlementsPgRepo } = require('./catalogueEntitlementsPgRepo');
const addressFoundationService = require('../../services/addressFoundationService');

function getCanonicalEntitlementsRepo() {
  return createCatalogueEntitlementsPgRepo({ db });
}

function normalizePaymentStatus(val) {
  if (!val) return 'unpaid';
  const s = String(val).trim().toLowerCase();
  if (['paid', 'cash', 'upi', 'package_covered', 'completed'].includes(s)) {
    return 'paid';
  }
  if (['partial', 'partially_paid'].includes(s)) {
    return 'partial';
  }
  return 'unpaid';
}

async function hydrateBookings(rows, runner) {
  if (!rows || rows.length === 0) return [];
  const ids = rows.map(r => r.id);
  const addonsRes = await runner.query(
    `SELECT ba.*, a.name AS addon_name
     FROM public.booking_addons ba
     JOIN public.addons a ON ba.addon_id = a.id
     WHERE ba.booking_id = ANY($1::uuid[])
     ORDER BY a.name ASC`,
    [ids]
  );
  const addonsByBooking = new Map();
  for (const ba of addonsRes.rows) {
    if (!addonsByBooking.has(ba.booking_id)) addonsByBooking.set(ba.booking_id, []);
    addonsByBooking.get(ba.booking_id).push({
      ...ba,
      unit_price: ba.unit_price !== null && ba.unit_price !== undefined ? Number(ba.unit_price) : 0
    });
  }
  return rows.map(r => ({
    ...r,
    total_amount: r.total_amount !== null && r.total_amount !== undefined ? Number(r.total_amount) : 0,
    addons: addonsByBooking.get(r.id) || []
  }));
}

function normalizeBookingCategory(raw) {
  const s = String(raw || '').trim().toLowerCase();
  if (!s || s === 'all') return null;
  if (s === 'dcc' || s === 'daily_car_cleaning' || s === 'daily car cleaning') return 'dcc';
  if (s === 'car_wash' || s === 'car_washing' || s === 'car wash') return 'car_wash';
  if (s === 'solar' || s === 'solar_cleaning' || s === 'solar panel cleaning') return 'solar';
  if (s === 'detailing' || s === 'interior_detailing' || s === 'exterior_detailing') return 'detailing';
  return s;
}

const BOOKING_RESOLVED_CATEGORY_SQL = `
  CASE
    WHEN b.asset_type = 'solar' THEN 'solar'
    WHEN EXISTS (
      SELECT 1
      FROM public.package_items pi2
      JOIN public.services s2 ON pi2.service_id = s2.id
      WHERE pi2.package_id = b.package_id
        AND LOWER(COALESCE(s2.category, '')) IN ('dcc', 'daily_car_cleaning')
    ) THEN 'dcc'
    WHEN EXISTS (
      SELECT 1
      FROM public.booking_consumables bc
      LEFT JOIN public.services s3 ON bc.service_id = s3.id
      WHERE bc.booking_id = b.id
        AND (
          LOWER(COALESCE(bc.service_category, s3.category, '')) IN ('dcc', 'daily_car_cleaning')
          OR bc.cadence_mode = 'dcc_recurring'
        )
    ) THEN 'dcc'
    WHEN LOWER(COALESCE(svc.category, '')) IN ('dcc', 'daily_car_cleaning') THEN 'dcc'
    WHEN COALESCE(p.name, '') ILIKE '%Daily Car Cleaning%'
      OR COALESCE(p.name, '') ~* '\\mdcc\\M'
      OR COALESCE(svc.name, '') ILIKE '%Daily Car Cleaning%' THEN 'dcc'
    ELSE CASE LOWER(COALESCE(
      svc.category,
      (
        SELECT s2.category
        FROM public.package_items pi2
        JOIN public.services s2 ON pi2.service_id = s2.id
        WHERE pi2.package_id = b.package_id
        ORDER BY (LOWER(COALESCE(s2.category, '')) IN ('dcc', 'daily_car_cleaning')) DESC, s2.sort_order ASC, s2.name ASC
        LIMIT 1
      ),
      (
        SELECT COALESCE(bc.service_category, s3.category)
        FROM public.booking_consumables bc
        LEFT JOIN public.services s3 ON bc.service_id = s3.id
        WHERE bc.booking_id = b.id
        ORDER BY (LOWER(COALESCE(bc.service_category, s3.category, '')) IN ('dcc', 'daily_car_cleaning')) DESC, bc.created_at ASC
        LIMIT 1
      ),
      CASE WHEN b.frequency IN ('daily', 'alternate') THEN 'dcc' ELSE '' END
    ))
      WHEN 'daily_car_cleaning' THEN 'dcc'
      WHEN 'dcc' THEN 'dcc'
      WHEN 'car_washing' THEN 'car_wash'
      WHEN 'car_wash' THEN 'car_wash'
      WHEN 'solar_cleaning' THEN 'solar'
      WHEN 'solar' THEN 'solar'
      WHEN 'interior_detailing' THEN 'detailing'
      WHEN 'exterior_detailing' THEN 'detailing'
      WHEN 'detailing' THEN 'detailing'
      ELSE NULL
    END
  END
`;

const BOOKING_SELECT_BASE = `
  SELECT b.*,
         c.name AS customer_name, c.name_hi AS customer_name_hi, c.phone AS customer_phone, c.customer_code,
         p.name AS package_name, p.validity_days AS package_validity_days,
         svc.name AS service_name, svc.category AS service_category,
         (${BOOKING_RESOLVED_CATEGORY_SQL}) AS resolved_category,
         v.registration_no, v.seater_type, v.car_model, v.car_color,
         si.panel_count, si.kw_load,
         loc.label AS location_label, loc.address_type, loc.house_unit_details, loc.building_society,
         loc.street_road, loc.locality, loc.landmark, loc.gate_entry_instructions, loc.parking_details,
         loc.address_notes, loc.onsite_contact_name, loc.onsite_contact_mobile, loc.needs_address_review,
         loc.address_text, loc.address_text_hi, loc.google_maps_url, loc.latitude, loc.longitude,
         r_info.route_id,
         r_info.route_name,
         r_info.route_sequence_order,
         CASE
           WHEN r_info.route_id IS NOT NULL THEN r_info.route_staff_id
           ELSE b.assigned_dcc_staff_id
         END AS assigned_dcc_staff_id,
         CASE
           WHEN r_info.route_id IS NOT NULL THEN r_info.route_staff_name
           ELSE st.name
         END AS assigned_dcc_staff_name,
         CASE
           WHEN r_info.route_id IS NOT NULL THEN r_info.route_staff_code
           ELSE st.staff_code
         END AS assigned_dcc_staff_code
  FROM public.bookings b
  JOIN public.customers c ON b.customer_id = c.id
  LEFT JOIN public.packages p ON b.package_id = p.id
  LEFT JOIN public.services svc ON b.service_id = svc.id
  LEFT JOIN public.vehicles v ON b.vehicle_id = v.id
  LEFT JOIN public.solar_installations si ON b.solar_id = si.id
  JOIN public.service_locations loc ON b.location_id = loc.id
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
      AND (
        svc.category = 'dcc'
        OR svc.name ILIKE '%Daily Car Cleaning%'
        OR p.name ILIKE '%DCC%'
        OR p.name ILIKE '%Daily Car Cleaning%'
        OR EXISTS (
          SELECT 1
          FROM public.package_items pi
          JOIN public.services s2 ON pi.service_id = s2.id
          WHERE pi.package_id = b.package_id
            AND (s2.category = 'dcc' OR s2.name ILIKE '%Daily Car Cleaning%')
        )
        OR (
          b.service_id IS NULL
          AND b.package_id IS NULL
          AND b.frequency IN ('daily', 'alternate')
        )
      )
    ORDER BY (rs.booking_id = b.id) DESC, rs.updated_at DESC NULLS LAST, rs.created_at DESC
    LIMIT 1
  ) r_info ON TRUE
`;

async function findAll({
  customerId = null,
  businessUnitId = null,
  startFrom = null,
  startTo = null,
  status = null,
  assetType = null,
  paymentStatus = null,
  category = null,
  search = null,
  limit = 200,
  offset = 0,
  client = null
} = {}) {
  const runner = client || db;
  const conditions = [];
  const params = [];

  if (customerId) {
    params.push(customerId);
    conditions.push(`b.customer_id = $${params.length}`);
  }
  if (businessUnitId) {
    params.push(businessUnitId);
    conditions.push("b.business_unit_id = $" + params.length);
  }
  if (startFrom) {
    params.push(startFrom);
    conditions.push("b.start_date >= $" + params.length + "::date");
  }
  if (startTo) {
    params.push(startTo);
    conditions.push("b.start_date <= $" + params.length + "::date");
  }
  if (status && status !== 'all') {
    params.push(status);
    conditions.push(`b.status = $${params.length}`);
  }
  if (assetType && assetType !== 'all') {
    params.push(assetType);
    conditions.push(`b.asset_type = $${params.length}`);
  }
  if (paymentStatus && paymentStatus !== 'all') {
    params.push(paymentStatus);
    conditions.push(`b.payment_status = $${params.length}`);
  }
  const normalizedCategory = normalizeBookingCategory(category);
  if (normalizedCategory) {
    params.push(normalizedCategory);
    conditions.push(`(${BOOKING_RESOLVED_CATEGORY_SQL}) = $${params.length}`);
  }
  if (search && search.trim()) {
    params.push(`%${search.trim().toLowerCase()}%`);
    const idx = params.length;
    conditions.push(`(
      LOWER(c.name) LIKE $${idx} OR
      COALESCE(c.phone, '') LIKE $${idx} OR
      LOWER(COALESCE(v.registration_no, '')) LIKE $${idx} OR
      LOWER(COALESCE(p.name, svc.name, '')) LIKE $${idx}
    )`);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  params.push(limit);
  const limitIdx = params.length;
  params.push(offset);
  const offsetIdx = params.length;

  const res = await runner.query(
    `${BOOKING_SELECT_BASE}
     ${where}
     ORDER BY b.created_at DESC, b.id DESC
     LIMIT $${limitIdx} OFFSET $${offsetIdx}`,
    params
  );
  return hydrateBookings(res.rows, runner);
}

async function findById(id, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `${BOOKING_SELECT_BASE} WHERE b.id = $1 LIMIT 1`,
    [id]
  );
  if (!res.rows[0]) return null;
  const hydrated = await hydrateBookings(res.rows, runner);
  return hydrated[0];
}

async function findByIdForUpdate(id, client) {
  if (!client || typeof client.query !== 'function') {
    throw new Error('client with active transaction is required for findByIdForUpdate');
  }
  const res = await client.query('SELECT * FROM public.bookings WHERE id = $1 FOR UPDATE', [id]);
  return res.rows[0] || null;
}

async function findByCustomerId(customerId, client = null) {
  return findAll({ customerId, client });
}

async function findActiveDccBookingsForDate(istDate, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `${BOOKING_SELECT_BASE}
     WHERE b.status = 'active'
       AND b.assigned_dcc_staff_id IS NOT NULL
       AND b.start_date <= $1::date
       AND (b.end_date IS NULL OR b.end_date >= $1::date)
     ORDER BY b.created_at ASC`,
    [istDate]
  );
  return res.rows;
}

async function isDccBookingInput({ packageId = null, serviceId = null, frequency = null }, runner) {
  // Guard: If explicit package or service exists, classify by actual catalog items/category
  // (never misclassify a pure car_wash/detailing/solar booking as DCC solely from frequency).
  if (serviceId) {
    const svcRes = await runner.query(
      `SELECT category, name FROM public.services WHERE id = $1 LIMIT 1`,
      [serviceId]
    );
    if (svcRes.rows.length > 0) {
      const s = svcRes.rows[0];
      if (s.category === 'dcc' || /daily car cleaning/i.test(s.name || '')) return true;
      if (!packageId) return false;
    }
  }
  if (packageId) {
    const pkgRes = await runner.query(
      `SELECT (
           p.name ILIKE '%DCC%'
           OR p.name ILIKE '%Daily Car Cleaning%'
           OR EXISTS (
             SELECT 1 FROM public.package_items pi
             JOIN public.services s ON pi.service_id = s.id
             WHERE pi.package_id = p.id
               AND (s.category = 'dcc' OR s.name ILIKE '%Daily Car Cleaning%')
           )
         ) AS is_dcc
       FROM public.packages p
       WHERE p.id = $1
       LIMIT 1`,
      [packageId]
    );
    if (pkgRes.rows.length > 0) return Boolean(pkgRes.rows[0].is_dcc);
  }
  if (frequency === 'daily' || frequency === 'alternate') return true;
  return false;
}

async function findActiveDccByVehicleId(vehicleId, client = null, excludeBookingId = null) {
  if (!vehicleId) return null;
  const runner = client || db;
  const res = await runner.query(
    `SELECT b.id, b.vehicle_id, v.registration_no,
            COALESCE(p.name, svc.name, 'Daily Car Cleaning') AS plan_name
     FROM public.bookings b
     JOIN public.vehicles v ON b.vehicle_id = v.id
     LEFT JOIN public.packages p ON b.package_id = p.id
     LEFT JOIN public.services svc ON b.service_id = svc.id
     WHERE b.vehicle_id = $1
       AND b.asset_type = 'vehicle'
       AND b.status = 'active'
       AND ($2::uuid IS NULL OR b.id<>$2)
       AND (b.contract_id IS NULL OR EXISTS (SELECT 1 FROM public.contracts cc WHERE cc.id=b.contract_id AND cc.status IN ('active','renewal_pending')))
       AND (
         svc.category = 'dcc'
         OR svc.name ILIKE '%Daily Car Cleaning%'
         OR p.name ILIKE '%DCC%'
         OR p.name ILIKE '%Daily Car Cleaning%'
         OR EXISTS (
           SELECT 1 FROM public.package_items pi
           JOIN public.services s2 ON pi.service_id = s2.id
           WHERE pi.package_id = b.package_id
             AND (s2.category = 'dcc' OR s2.name ILIKE '%Daily Car Cleaning%')
         )
         OR (
           b.service_id IS NULL
           AND b.package_id IS NULL
           AND b.frequency IN ('daily', 'alternate')
         )
       )
     ORDER BY b.created_at ASC
     LIMIT 1`,
    [vehicleId,excludeBookingId]
  );
  return res.rows[0] || null;
}

async function createBooking({
  customerId,
  packageId = null,
  serviceId = null,
  assetType,
  vehicleId = null,
  solarId = null,
  locationId,
  businessUnitId = null,
  assignedDccStaffId = null,
  frequency = null,
  startDate = null,
  endDate = null,
  totalAmount = 0,
  paymentStatus = 'unpaid',
  totalCount = null,
  remainingCount = null,
  status = 'active',
  notes = null,
  actor = 'system',
  idempotencyKey = null,
  pricingSnapshot = null,
  autoRenew = true,
  eligibleVehicleIds = null
}, addons = [], client = null) {
  const execute = async (runner) => {
    if (!customerId || !locationId || !assetType) {
      throw new Error('customerId, locationId, and assetType are required for createBooking.');
    }
    if (!packageId && !serviceId) {
      throw new Error('Either packageId or serviceId is required for createBooking.');
    }

    const entRepo = getCanonicalEntitlementsRepo();
    if (idempotencyKey) {
      // Serialize same-key retries before reading the canonical purchase snapshot.
      await runner.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['cwp:booking-request:' + String(idempotencyKey)]);
      const ready = await entRepo.checkReadiness(runner);
      if (!ready.ready) {
        throw Object.assign(new Error('Booking entitlement schema is not ready.'), { statusCode: 503, code: 'ENTITLEMENT_SCHEMA_NOT_READY' });
      }
      if (ready.ready) {
        const dupRes = await runner.query(
          `SELECT sale_reference FROM public.purchase_snapshots
           WHERE pricing_snapshot->>'clientIdempotencyKey' = $1
           LIMIT 1`,
          [String(idempotencyKey)]
        );
        const dupSaleRef = dupRes.rows[0]?.sale_reference || '';
        if (dupSaleRef.startsWith('BOOKING:')) {
          const existingBooking = await findById(dupSaleRef.slice('BOOKING:'.length), runner);
          if (existingBooking) {
            const same = (a,b) => String(a || '') === String(b || '');
            if (!same(existingBooking.customer_id, customerId) || !same(existingBooking.vehicle_id, vehicleId) || !same(existingBooking.solar_id, solarId) || !same(existingBooking.package_id, packageId) || !same(existingBooking.service_id, serviceId) || !same(existingBooking.location_id, locationId) || (businessUnitId && !same(existingBooking.business_unit_id, businessUnitId))) {
              throw Object.assign(new Error('Booking request key already belongs to a different booking.'), { statusCode: 409, code: 'IDEMPOTENCY_CONFLICT' });
            }
            return { ...existingBooking, idempotentReplay: true };
          }
        }
      }
    }

    let isDcc = false;
    if (assetType === 'vehicle' && vehicleId && (status || 'active') === 'active') {
      isDcc = await isDccBookingInput({ packageId, serviceId, frequency }, runner);
      if (isDcc) {
        // Hold a transaction-scoped vehicle lock across duplicate check and insertion.
        await runner.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', ['cwp:dcc-vehicle:' + String(vehicleId).toLowerCase()]);
        const activeContract = (await runner.query(`SELECT id FROM public.contracts WHERE asset_id=$1 AND contract_type='dcc' AND status IN ('active','renewal_pending') LIMIT 1`,[vehicleId])).rows[0];
        if(activeContract) throw Object.assign(new Error('Vehicle already has a canonical DCC contract; manage that contract before creating a new DCC booking.'),{statusCode:409,code:'DUPLICATE_ACTIVE_DCC_CONTRACT'});
        const existingActive = await findActiveDccByVehicleId(vehicleId, runner);
        if (existingActive) {
          const dupErr = new Error(
            `Vehicle ${existingActive.registration_no || vehicleId} already has an active DCC booking (${existingActive.plan_name}). Cancel or complete it before creating a new one.`
          );
          dupErr.statusCode = 409;
          dupErr.code = 'DUPLICATE_ACTIVE_DCC_BOOKING';
          dupErr.existingBookingId = existingActive.id;
          throw dupErr;
        }
      }
    }

    let effTotalCount = totalCount !== null && totalCount !== undefined
      ? Math.max(0, parseInt(totalCount, 10))
      : null;

    if (packageId && (effTotalCount === null || (remainingCount === null || remainingCount === undefined))) {
      const itemRes = await runner.query(
        `SELECT COALESCE(SUM(pi.quantity), 0) AS wash_qty
         FROM public.package_items pi
         JOIN public.services s ON pi.service_id = s.id
         WHERE pi.package_id = $1
           AND s.category IN ('car_wash', 'detailing', 'solar')`,
        [packageId]
      );
      const hasDccRes = await runner.query(
        `SELECT 1 FROM public.package_items pi
         JOIN public.services s ON pi.service_id = s.id
         WHERE pi.package_id = $1 AND s.category = 'dcc' LIMIT 1`,
        [packageId]
      );
      const washQty = Number(itemRes.rows[0]?.wash_qty || 0);
      if (washQty > 0 && (effTotalCount === null || effTotalCount < washQty)) {
        effTotalCount = washQty;
      } else if (effTotalCount === null) {
        effTotalCount = hasDccRes.rows.length > 0 ? 0 : 1;
      }
    }
    if (effTotalCount === null) effTotalCount = 1;

    const effRemaining = remainingCount !== null && remainingCount !== undefined
      ? Math.max(0, parseInt(remainingCount, 10))
      : effTotalCount;

    let effBusinessUnitId = businessUnitId || null;
    if (!effBusinessUnitId) {
      const buRes = await runner.query(
        `SELECT id FROM public.business_units
         WHERE is_active = TRUE
         ORDER BY (code = 'VNS-HQ') DESC, created_at ASC
         LIMIT 1`
      );
      effBusinessUnitId = buRes.rows[0]?.id || null;
    }

    const effTotalAmount = Math.max(0, Number((Number(totalAmount) || 0).toFixed(2)));
    const effPaidAmount = 0;
    const effDueAmount = effTotalAmount;
    // Financial invariant: a new booking cannot be marked paid/partial without a confirmed payment allocation
    const effPaymentStatus = 'unpaid';

    const locRes = await runner.query('SELECT * FROM public.service_locations WHERE id = $1 LIMIT 1', [locationId]);
    const addressSnapshot = addressFoundationService.buildAddressSnapshot(locRes.rows[0] || null);

    const bRes = await runner.query(
      `INSERT INTO public.bookings (
         customer_id, package_id, service_id, asset_type, vehicle_id, solar_id, location_id,
         business_unit_id, assigned_dcc_staff_id, frequency, start_date, end_date,
         total_amount, paid_amount, due_amount, payment_status, historical_classification,
         total_count, remaining_count, status, notes, address_snapshot
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, COALESCE($11::date, (NOW() AT TIME ZONE 'Asia/Kolkata')::date), $12::date, $13, $14, $15, $16, 'verified', $17, $18, $19, $20, $21)
       RETURNING *`,
      [
        customerId,
        packageId || null,
        serviceId || null,
        assetType,
        assetType === 'vehicle' ? vehicleId : null,
        assetType === 'solar' ? solarId : null,
        locationId,
        effBusinessUnitId,
        assignedDccStaffId || null,
        frequency || null,
        startDate || null,
        endDate || null,
        effTotalAmount,
        effPaidAmount,
        effDueAmount,
        effPaymentStatus,
        effTotalCount,
        effRemaining,
        status || 'active',
        notes ? String(notes).trim() : null,
        addressSnapshot ? JSON.stringify(addressSnapshot) : null
      ]
    );

    const booking = bRes.rows[0];
    const bookingConsumablesRepo = require('./bookingConsumablesRepo');
    const provisionedItems = await bookingConsumablesRepo.provisionForBooking(booking, runner);
    if (Array.isArray(addons) && addons.length > 0) {
      for (const ad of addons) {
        const addonId = ad.addonId || ad.addon_id;
        if (!addonId) continue;
        const qty = Math.max(1, parseInt(ad.quantity || 1, 10));
        const adRow = await runner.query('SELECT price FROM public.addons WHERE id = $1 LIMIT 1', [addonId]);
        if (!adRow.rows[0]) {
          throw new Error(`Addon '${addonId}' not found.`);
        }
        const unitPrice = Math.max(0, Number(adRow.rows[0].price || 0));
        await runner.query(
          `INSERT INTO public.booking_addons (booking_id, addon_id, quantity, unit_price)
           VALUES ($1, $2, $3, $4)`,
          [booking.id, addonId, qty, unitPrice]
        );
      }
    }

    const basePricingSnap = pricingSnapshot && typeof pricingSnapshot === 'object' ? { ...pricingSnapshot } : {
      source: 'booking_creation',
      bookingId: booking.id,
      packageId: booking.package_id || null,
      serviceId: booking.service_id || null,
      totalAmount: Number(booking.total_amount || 0),
    };
    if (idempotencyKey) {
      basePricingSnap.clientIdempotencyKey = String(idempotencyKey);
    }
    const issuance = await entRepo.issueBookingEntitlements({
      booking,
      provisionedItems,
      addons,
      pricingSnapshot: basePricingSnap,
      forceSnapshot: isDcc,
      actor: actor || 'system',
      client: runner,
    });

    if (isDcc) {
      const { linkNewDccBooking } = require('../../services/dccBookingContractService');
      await linkNewDccBooking({db,client:runner,booking,snapshot:issuance.snapshot,pricingSnapshot:basePricingSnap,frequency,autoRenew,eligibleVehicleIds,actor,location:locRes.rows[0]});
    }
    return findById(booking.id, runner);
  };

  return client ? execute(client) : db.withTransaction(execute);
}

async function updateBooking(id, updates = {}, client = null) {
  const execute = async (runner) => {
    const eligibilityChanged = ['status','packageId','serviceId','vehicleId','frequency'].some(k=>updates[k]!==undefined);
    if(eligibilityChanged) {
      const current=(await runner.query('SELECT id,vehicle_id,asset_type,package_id,service_id,frequency,status,contract_id FROM public.bookings WHERE id=$1',[id])).rows[0];
      if(current) {
        const vehicleId=updates.vehicleId===undefined?current.vehicle_id:updates.vehicleId;
        const nextStatus=updates.status===undefined?current.status:updates.status;
        const planChanged=['packageId','serviceId','vehicleId','frequency'].some(k=>updates[k]!==undefined);
        if(current.asset_type==='vehicle' && vehicleId && nextStatus==='active' && (planChanged||current.status!=='active') && await isDccBookingInput({packageId:updates.packageId===undefined?current.package_id:updates.packageId,serviceId:updates.serviceId===undefined?current.service_id:updates.serviceId,frequency:updates.frequency===undefined?current.frequency:updates.frequency},runner)) {
          if(current.contract_id) throw Object.assign(new Error('Manage the linked DCC contract instead of changing or reactivating its booking.'),{statusCode:409,code:'DCC_USE_CONTRACT_LIFECYCLE'});
          await runner.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))',['cwp:dcc-vehicle:'+String(vehicleId).toLowerCase()]);
          const contract=(await runner.query("SELECT id FROM public.contracts WHERE asset_id=$1 AND contract_type='dcc' AND status IN ('active','renewal_pending') LIMIT 1",[vehicleId])).rows[0];
          if(contract) throw Object.assign(new Error('Vehicle already has a DCC contract'),{statusCode:409,code:'DUPLICATE_ACTIVE_DCC_CONTRACT'});
          if(await findActiveDccByVehicleId(vehicleId,runner,id)) throw Object.assign(new Error('Vehicle already has an active DCC booking'),{statusCode:409,code:'DUPLICATE_ACTIVE_DCC_BOOKING'});
        }
      }
    }
    const fields = [];
    const params = [id];

    if (updates.packageId !== undefined) {
      params.push(updates.packageId || null);
      fields.push(`package_id = $${params.length}`);
    }
    if (updates.serviceId !== undefined) {
      params.push(updates.serviceId || null);
      fields.push(`service_id = $${params.length}`);
    }
    if (updates.vehicleId !== undefined) {
      params.push(updates.vehicleId || null);
      fields.push(`vehicle_id = $${params.length}`);
    }
    if (updates.solarId !== undefined) {
      params.push(updates.solarId || null);
      fields.push(`solar_id = $${params.length}`);
    }
    if (updates.locationId !== undefined) {
      params.push(updates.locationId);
      fields.push(`location_id = $${params.length}`);
    }
    if (updates.assignedDccStaffId !== undefined) {
      params.push(updates.assignedDccStaffId || null);
      fields.push(`assigned_dcc_staff_id = $${params.length}`);
    }
    if (updates.frequency !== undefined) {
      params.push(updates.frequency || null);
      fields.push(`frequency = $${params.length}`);
    }
    if (updates.startDate !== undefined) {
      params.push(updates.startDate || null);
      fields.push(`start_date = $${params.length}::date`);
    }
    if (updates.endDate !== undefined) {
      params.push(updates.endDate || null);
      fields.push(`end_date = $${params.length}::date`);
    }
    if (updates.totalAmount !== undefined) {
      params.push(Math.max(0, Number((Number(updates.totalAmount) || 0).toFixed(2))));
      fields.push(`total_amount = $${params.length}`);
    }
    if (updates.totalCount !== undefined) {
      params.push(Math.max(0, parseInt(updates.totalCount, 10)));
      fields.push(`total_count = $${params.length}`);
    }
    if (updates.remainingCount !== undefined) {
      params.push(Math.max(0, parseInt(updates.remainingCount, 10)));
      fields.push(`remaining_count = $${params.length}`);
    }
    if (updates.status !== undefined) {
      params.push(updates.status);
      fields.push(`status = $${params.length}`);
    }
    if (updates.notes !== undefined) {
      params.push(updates.notes ? String(updates.notes).trim() : null);
      fields.push(`notes = $${params.length}`);
    }

    if (fields.length === 0) return findById(id, runner);
    fields.push('updated_at = CURRENT_TIMESTAMP');

    const res = await runner.query(
      `UPDATE public.bookings
       SET ${fields.join(', ')}
       WHERE id = $1
       RETURNING *`,
      params
    );
    if (!res.rows[0]) return null;

    const shouldSyncConsumables = (
      updates.packageId !== undefined ||
      updates.serviceId !== undefined ||
      updates.frequency !== undefined ||
      updates.startDate !== undefined ||
      updates.endDate !== undefined ||
      updates.totalCount !== undefined ||
      updates.remainingCount !== undefined ||
      updates.status !== undefined ||
      updates.assignedDccStaffId !== undefined
    );
    if (shouldSyncConsumables) {
      const bookingConsumablesRepo = require('./bookingConsumablesRepo');
      await bookingConsumablesRepo.syncAfterBookingUpdate(res.rows[0], runner);
    }

    if (updates.totalAmount !== undefined) {
      const paymentsRepo = require('./paymentsRepo');
      await paymentsRepo.recalculateBookingPaymentSummary(id, runner);
    }

    return findById(id, runner);
  };

  return client ? execute(client) : db.withTransaction(execute);
}

async function cancelBooking(id, { notes = null } = {}, client = null) {
  const runner = client || db;
  const res = await runner.query(
    `UPDATE public.bookings
     SET status = 'cancelled',
         notes = COALESCE($2, notes),
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1 AND status = 'active'
     RETURNING *`,
    [id, notes ? String(notes).trim() : null]
  );
  return res.rows[0] || null;
}

async function decrementRemainingCount(id, amount = 1, client = null, opts = {}) {
  const runner = client || db;
  const dec = Math.max(1, parseInt(amount, 10));
  const allowAfterEndDate = Boolean(opts && opts.allowAfterEndDate);
  const dateClause = allowAfterEndDate
    ? ''
    : "AND (end_date IS NULL OR end_date >= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date)";
  const res = await runner.query(
    `UPDATE public.bookings
     SET remaining_count = remaining_count - $2,
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1
       AND status = 'active'
       AND remaining_count >= $2
       ${dateClause}
     RETURNING *`,
    [id, dec]
  );
  return res.rows[0] || null;
}

async function restoreRemainingCount(id, amount = 1, client = null) {
  const runner = client || db;
  const inc = Math.max(1, parseInt(amount, 10));
  const res = await runner.query(
    `UPDATE public.bookings
     SET remaining_count = LEAST(total_count, remaining_count + $2),
         updated_at = CURRENT_TIMESTAMP
     WHERE id = $1
     RETURNING *`,
    [id, inc]
  );
  return res.rows[0] || null;
}

async function expireEndedBookings(istDate = null, client = null) {
  const runner = client || db;
  const targetDate = istDate || new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());

  const res = await runner.query(
    `UPDATE public.bookings
     SET status = 'expired', updated_at = CURRENT_TIMESTAMP
     WHERE status = 'active'
       AND end_date IS NOT NULL
       AND end_date < $1::date
     RETURNING *`,
    [targetDate]
  );
  return res.rows;
}

module.exports = {
  BOOKING_RESOLVED_CATEGORY_SQL,
  normalizeBookingCategory,
  findAll,
  findById,
  findByIdForUpdate,
  findByCustomerId,
  findActiveDccByVehicleId,
  findActiveDccBookingsForDate,
  createBooking,
  updateBooking,
  cancelBooking,
  decrementRemainingCount,
  restoreRemainingCount,
  expireEndedBookings
};

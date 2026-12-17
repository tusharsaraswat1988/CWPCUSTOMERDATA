/**
 * Repository for table: booking_consumables
 * Per-item service consumables ledger (total, reserved, consumed, validity, cadence, next_due_date).
 */

'use strict';

const db = require('../index');

function getTodayIst() {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).format(new Date());
}

function resolveCadence(category, frequency, quantity, startDate, endDate) {
  const cat = String(category || '').toLowerCase().trim();
  const rawFreq = String(frequency || '').toLowerCase().trim() || 'one_time';
  if (cat === 'dcc') {
    return {
      cadenceMode: 'dcc_recurring',
      frequency: rawFreq === 'alternate' ? 'alternate' : 'daily',
      intervalDays: rawFreq === 'alternate' ? 2 : 1
    };
  }
  const freq = (rawFreq === 'daily' || rawFreq === 'alternate') ? 'one_time' : rawFreq;
  if (freq === 'weekly' || freq === 'biweekly' || freq === 'monthly') {
    const intervalDays = freq === 'weekly' ? 7 : (freq === 'biweekly' ? 14 : 30);
    return { cadenceMode: 'cadence_scheduled', frequency: freq, intervalDays };
  }
  let intervalDays = null;
  const qty = Number(quantity || 1);
  if (qty > 1 && startDate && endDate) {
    const diffDays = Math.round((Date.parse(String(endDate).slice(0, 10) + 'T00:00:00Z') - Date.parse(String(startDate).slice(0, 10) + 'T00:00:00Z')) / 86400000);
    if (diffDays > 0) intervalDays = Math.max(1, Math.floor(diffDays / qty));
  }
  return { cadenceMode: 'credit_pack', frequency: freq || 'one_time', intervalDays };
}

async function provisionForBooking(booking, client = null) {
  if (!booking || !booking.id) return [];
  const runner = client || db;

  const startStr = booking.start_date
    ? (booking.start_date instanceof Date ? booking.start_date.toISOString().slice(0, 10) : String(booking.start_date).slice(0, 10))
    : getTodayIst();
  const endStr = booking.end_date
    ? (booking.end_date instanceof Date ? booking.end_date.toISOString().slice(0, 10) : String(booking.end_date).slice(0, 10))
    : null;

  let items = [];
  if (booking.package_id) {
    const piRes = await runner.query(
      `SELECT pi.service_id, pi.quantity, pi.frequency, s.category
       FROM public.package_items pi
       JOIN public.services s ON pi.service_id = s.id
       WHERE pi.package_id = $1`,
      [booking.package_id]
    );
    items = piRes.rows;
  } else if (booking.service_id) {
    const svcRes = await runner.query(
      'SELECT id AS service_id, category FROM public.services WHERE id = $1 LIMIT 1',
      [booking.service_id]
    );
    if (svcRes.rows[0]) {
      items = [{
        service_id: svcRes.rows[0].service_id,
        category: svcRes.rows[0].category,
        quantity: Number(booking.total_count ?? 1),
        frequency: booking.frequency || 'one_time'
      }];
    }
  }

  const inserted = [];
  for (const item of items) {
    const cat = item.category;
    const isDcc = cat === 'dcc';
    const qty = isDcc ? 0 : Math.max(1, Number(item.quantity || booking.total_count || 1));
    const { cadenceMode, frequency, intervalDays } = resolveCadence(cat, item.frequency || booking.frequency, qty, startStr, endStr);
    const bookingStatus = String(booking.status || 'active').toLowerCase();
    const rowStatus = bookingStatus === 'cancelled' ? 'cancelled' : (bookingStatus === 'expired' ? 'expired' : 'active');

    const res = await runner.query(
      `INSERT INTO public.booking_consumables (
         booking_id, customer_id, service_id, service_category, cadence_mode,
         frequency, interval_days, total_qty, reserved_qty, consumed_qty,
         valid_from, valid_until, next_due_date, preferred_staff_id, status
       ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, 0, $9::date, $10::date, $11::date, $12, $13)
       ON CONFLICT (booking_id, service_id) DO NOTHING
       RETURNING *`,
      [
        booking.id,
        booking.customer_id,
        item.service_id,
        cat,
        cadenceMode,
        frequency,
        intervalDays,
        qty,
        startStr,
        endStr,
        startStr,
        booking.assigned_dcc_staff_id || null,
        rowStatus
      ]
    );
    if (res.rows[0]) inserted.push(res.rows[0]);
  }
  return inserted;
}

async function reserveCredit(bookingId, serviceId = null, client = null, opts = {}) {
  if (!bookingId) return null;
  const runner = client || db;
  const allowAfterValidity = Boolean(opts && opts.allowAfterValidity);
  const validityClause = allowAfterValidity
    ? ''
    : "AND (valid_until IS NULL OR valid_until >= (CURRENT_TIMESTAMP AT TIME ZONE 'Asia/Kolkata')::date)";
  const runUpdate = async (svcId) => {
    const svcFilter = svcId ? 'AND service_id = $2' : "AND service_category <> 'dcc'";
    const params = svcId ? [bookingId, svcId] : [bookingId];
    return runner.query(
      `UPDATE public.booking_consumables
       SET reserved_qty = reserved_qty + 1,
           updated_at = CURRENT_TIMESTAMP
       WHERE booking_id = $1
         ${svcFilter}
         AND status = 'active'
         AND (total_qty - reserved_qty - consumed_qty) >= 1
         ${validityClause}
       RETURNING *`,
      params
    );
  };
  let res = await runUpdate(serviceId);
  if ((!res || !res.rows || res.rows.length === 0) && serviceId) {
    res = await runUpdate(null);
  }
  return res?.rows?.[0] || null;
}

async function restoreConsumedToReservedCredit(bookingId, serviceId = null, client = null) {
  if (!bookingId) return null;
  const runner = client || db;
  const runUpdate = async (svcId) => {
    const svcFilter = svcId ? 'AND service_id = $2' : "AND service_category <> 'dcc'";
    const params = svcId ? [bookingId, svcId] : [bookingId];
    return runner.query(
      `UPDATE public.booking_consumables
       SET consumed_qty = GREATEST(0, consumed_qty - 1),
           reserved_qty = LEAST(total_qty - GREATEST(0, consumed_qty - 1), reserved_qty + 1),
           status = 'active',
           updated_at = CURRENT_TIMESTAMP
       WHERE booking_id = $1 ${svcFilter}
       RETURNING *`,
      params
    );
  };
  let res = await runUpdate(serviceId);
  if ((!res || !res.rows || res.rows.length === 0) && serviceId) {
    res = await runUpdate(null);
  }
  return res?.rows?.[0] || null;
}

async function releaseReservedCredit(bookingId, serviceId = null, client = null) {
  if (!bookingId) return null;
  const runner = client || db;
  const runUpdate = async (svcId) => {
    const svcFilter = svcId ? 'AND service_id = $2' : "AND service_category <> 'dcc'";
    const params = svcId ? [bookingId, svcId] : [bookingId];
    return runner.query(
      `UPDATE public.booking_consumables
       SET reserved_qty = GREATEST(0, reserved_qty - 1),
           status = CASE WHEN status = 'exhausted' AND (total_qty - GREATEST(0, reserved_qty - 1) - consumed_qty) > 0 THEN 'active' ELSE status END,
           updated_at = CURRENT_TIMESTAMP
       WHERE booking_id = $1 ${svcFilter}
       RETURNING *`,
      params
    );
  };
  let res = await runUpdate(serviceId);
  if ((!res || !res.rows || res.rows.length === 0) && serviceId) {
    res = await runUpdate(null);
  }
  return res?.rows?.[0] || null;
}

async function restoreConsumedToReservedCredit(bookingId, serviceId = null, client = null) {
  if (!bookingId) return null;
  const runner = client || db;
  const runUpdate = async (svcId) => {
    const svcFilter = svcId ? 'AND service_id = $2' : "AND service_category <> 'dcc'";
    const params = svcId ? [bookingId, svcId] : [bookingId];
    return runner.query(
      `UPDATE public.booking_consumables
       SET consumed_qty = GREATEST(0, consumed_qty - 1),
           reserved_qty = LEAST(total_qty - GREATEST(0, consumed_qty - 1), reserved_qty + 1),
           status = 'active',
           updated_at = CURRENT_TIMESTAMP
       WHERE booking_id = $1 ${svcFilter}
       RETURNING *`,
      params
    );
  };
  let res = await runUpdate(serviceId);
  if ((!res || !res.rows || res.rows.length === 0) && serviceId) {
    res = await runUpdate(null);
  }
  return res?.rows?.[0] || null;
}

async function consumeReservedCredit(bookingId, serviceId = null, completedAt = null, client = null) {
  if (!bookingId) return null;
  const runner = client || db;
  const compDate = completedAt
    ? new Date(completedAt).toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
    : getTodayIst();
  const runUpdate = async (svcId) => {
    const svcFilter = svcId ? 'AND service_id = $3' : "AND service_category <> 'dcc'";
    const params = svcId ? [bookingId, compDate, svcId] : [bookingId, compDate];
    return runner.query(
      `UPDATE public.booking_consumables
       SET reserved_qty = GREATEST(0, reserved_qty - 1),
           consumed_qty = LEAST(total_qty, consumed_qty + 1),
           last_completed_at = CURRENT_TIMESTAMP,
           next_due_date = CASE
             WHEN (total_qty - GREATEST(0, reserved_qty - 1) - LEAST(total_qty, consumed_qty + 1)) <= 0 THEN NULL
             WHEN interval_days IS NOT NULL THEN LEAST(COALESCE(valid_until, ($2::date + interval_days)), ($2::date + interval_days))::date
             ELSE next_due_date
           END,
           status = CASE
             WHEN LEAST(total_qty, consumed_qty + 1) >= total_qty AND GREATEST(0, reserved_qty - 1) = 0 THEN 'exhausted'
             ELSE status
           END,
           updated_at = CURRENT_TIMESTAMP
       WHERE booking_id = $1 ${svcFilter}
       RETURNING *`,
      params
    );
  };
  let res = await runUpdate(serviceId);
  if ((!res || !res.rows || res.rows.length === 0) && serviceId) {
    res = await runUpdate(null);
  }
  return res?.rows?.[0] || null;
}

async function restoreConsumedToReservedCredit(bookingId, serviceId = null, client = null) {
  if (!bookingId) return null;
  const runner = client || db;
  const runUpdate = async (svcId) => {
    const svcFilter = svcId ? 'AND service_id = $2' : "AND service_category <> 'dcc'";
    const params = svcId ? [bookingId, svcId] : [bookingId];
    return runner.query(
      `UPDATE public.booking_consumables
       SET consumed_qty = GREATEST(0, consumed_qty - 1),
           reserved_qty = LEAST(total_qty - GREATEST(0, consumed_qty - 1), reserved_qty + 1),
           status = 'active',
           updated_at = CURRENT_TIMESTAMP
       WHERE booking_id = $1 ${svcFilter}
       RETURNING *`,
      params
    );
  };
  let res = await runUpdate(serviceId);
  if ((!res || !res.rows || res.rows.length === 0) && serviceId) {
    res = await runUpdate(null);
  }
  return res?.rows?.[0] || null;
}

async function findByCustomerId(customerId, client = null) {
  if (!customerId) return [];
  const runner = client || db;
  const res = await runner.query(
    `SELECT bc.*, s.name AS service_name, p.name AS package_name,
            b.start_date AS booking_start_date, b.end_date AS booking_end_date,
            COALESCE((
              SELECT COUNT(*)::int FROM public.dcc_daily_jobs d
              WHERE d.customer_id = bc.customer_id
                AND bc.service_category = 'dcc'
                AND (b.start_date IS NULL OR d.job_date >= b.start_date)
                AND d.status = 'completed'
                AND COALESCE(d.notes, '') !~* '(car_not_present|car\\s*nhi\\s*hai|car\\s*nahi\\s*hai|not\\s*available)'
            ), 0) AS dcc_cleaned_count,
            COALESCE((
              SELECT COUNT(*)::int FROM public.dcc_daily_jobs d
              WHERE d.customer_id = bc.customer_id
                AND bc.service_category = 'dcc'
                AND (b.start_date IS NULL OR d.job_date >= b.start_date)
                AND (
                  d.status IN ('car_not_available', 'car_not_present', 'missed', 'skipped')
                  OR (d.status = 'completed' AND COALESCE(d.notes, '') ~* '(car_not_present|car\\s*nhi\\s*hai|car\\s*nahi\\s*hai|not\\s*available)')
                )
            ), 0) AS dcc_exception_count
     FROM public.booking_consumables bc
     JOIN public.services s ON bc.service_id = s.id
     JOIN public.bookings b ON bc.booking_id = b.id
     LEFT JOIN public.packages p ON b.package_id = p.id
     WHERE bc.customer_id = $1
     ORDER BY bc.created_at DESC, bc.service_category ASC`,
    [customerId]
  );
  return res.rows;
}

async function findDueConsumables({ daysAhead = 7, limit = 100 } = {}, client = null) {
  const runner = client || db;
  const todayIst = getTodayIst();
  const ahead = Math.max(0, Math.min(30, Number(daysAhead) || 7));
  const res = await runner.query(
    `SELECT bc.*,
            (bc.total_qty - bc.reserved_qty - bc.consumed_qty) AS available_qty,
            s.name AS service_name,
            b.asset_type, b.vehicle_id, b.solar_id, b.location_id, b.payment_status,
            p.name AS package_name,
            c.name AS customer_name, c.phone AS customer_phone,
            v.registration_no, v.seater_type, si.panel_count,
            loc.address_text,
            st.name AS preferred_staff_name, st.staff_code AS preferred_staff_code
     FROM public.booking_consumables bc
     JOIN public.bookings b ON bc.booking_id = b.id AND b.status = 'active'
     JOIN public.customers c ON bc.customer_id = c.id AND c.deleted_at IS NULL
     JOIN public.services s ON bc.service_id = s.id
     LEFT JOIN public.packages p ON b.package_id = p.id
     LEFT JOIN public.vehicles v ON b.vehicle_id = v.id
     LEFT JOIN public.solar_installations si ON b.solar_id = si.id
     LEFT JOIN public.service_locations loc ON b.location_id = loc.id
     LEFT JOIN public.staff st ON bc.preferred_staff_id = st.id
     WHERE bc.status = 'active'
       AND bc.service_category <> 'dcc'
       AND (bc.total_qty - bc.reserved_qty - bc.consumed_qty) > 0
       AND bc.reserved_qty = 0
       AND (bc.valid_until IS NULL OR bc.valid_until >= $1::date)
       AND (bc.next_due_date IS NULL OR bc.next_due_date <= ($1::date + ($2 * INTERVAL '1 day')))
     ORDER BY bc.next_due_date ASC NULLS LAST, bc.valid_until ASC NULLS LAST
     LIMIT $3`,
    [todayIst, ahead, Math.max(10, Math.min(300, Number(limit) || 100))]
  );
  return res.rows;
}

async function syncAfterBookingUpdate(booking, client = null) {
  if (!booking || !booking.id) return [];
  const runner = client || db;

  const startStr = booking.start_date
    ? (booking.start_date instanceof Date ? booking.start_date.toISOString().slice(0, 10) : String(booking.start_date).slice(0, 10))
    : getTodayIst();
  const endStr = booking.end_date
    ? (booking.end_date instanceof Date ? booking.end_date.toISOString().slice(0, 10) : String(booking.end_date).slice(0, 10))
    : null;

  let items = [];
  if (booking.package_id) {
    const piRes = await runner.query(
      `SELECT pi.service_id, pi.quantity, pi.frequency, s.category
       FROM public.package_items pi
       JOIN public.services s ON pi.service_id = s.id
       WHERE pi.package_id = $1`,
      [booking.package_id]
    );
    items = piRes.rows;
  } else if (booking.service_id) {
    const svcRes = await runner.query(
      'SELECT id AS service_id, category FROM public.services WHERE id = $1 LIMIT 1',
      [booking.service_id]
    );
    if (svcRes.rows[0]) {
      items = [{
        service_id: svcRes.rows[0].service_id,
        category: svcRes.rows[0].category,
        quantity: Number(booking.total_count ?? 1),
        frequency: booking.frequency || 'one_time'
      }];
    }
  }

  if (items.length === 0) return [];

  const existingRes = await runner.query(
    'SELECT * FROM public.booking_consumables WHERE booking_id = $1 ORDER BY created_at ASC',
    [booking.id]
  );
  const existingRows = existingRes.rows || [];
  const bookingStatus = String(booking.status || 'active').toLowerCase();
  const nonDccUsedFromBooking = Math.max(0, Number(booking.total_count ?? 0) - Number(booking.remaining_count ?? 0));

  // Common single-service conversion case (e.g., Solar AMC package -> One-Time Solar service or vice versa)
  if (items.length === 1 && existingRows.length === 1) {
    const item = items[0];
    const ex = existingRows[0];
    const cat = item.category;
    const isDcc = cat === 'dcc';
    const totalQty = isDcc ? 0 : Math.max(0, Number(booking.total_count ?? item.quantity ?? 1));
    const { cadenceMode, frequency, intervalDays } = resolveCadence(
      cat,
      booking.frequency || item.frequency || 'one_time',
      totalQty,
      startStr,
      endStr
    );
    const consumedQty = isDcc ? 0 : Math.max(Number(ex.consumed_qty || 0), Math.min(totalQty, nonDccUsedFromBooking - Number(ex.reserved_qty || 0)));
    const reservedQty = isDcc ? 0 : Number(ex.reserved_qty || 0);
    const availableQty = isDcc ? 0 : Math.max(0, totalQty - consumedQty - reservedQty);
    const rowStatus = bookingStatus === 'cancelled'
      ? 'cancelled'
      : (bookingStatus === 'expired'
        ? 'expired'
        : (!isDcc && availableQty <= 0 && reservedQty === 0 ? 'exhausted' : 'active'));
    const nextDue = isDcc
      ? startStr
      : (availableQty <= 0 ? null : (ex.next_due_date || startStr));

    const upd = await runner.query(
      `UPDATE public.booking_consumables
       SET service_id = $2,
           service_category = $3,
           cadence_mode = $4,
           frequency = $5,
           interval_days = $6,
           total_qty = $7,
           consumed_qty = $8,
           valid_from = $9::date,
           valid_until = $10::date,
           next_due_date = $11::date,
           preferred_staff_id = $12,
           status = $13,
           updated_at = CURRENT_TIMESTAMP
       WHERE id = $1
       RETURNING *`,
      [
        ex.id,
        item.service_id,
        cat,
        cadenceMode,
        frequency,
        intervalDays,
        totalQty,
        consumedQty,
        startStr,
        endStr,
        nextDue,
        booking.assigned_dcc_staff_id || null,
        rowStatus
      ]
    );
    return upd.rows;
  }

  // General case: sync per target item, preserving consumed/reserved rows
  const targetSvcIds = new Set(items.map(i => String(i.service_id)));
  for (const ex of existingRows) {
    if (!targetSvcIds.has(String(ex.service_id))) {
      if (Number(ex.consumed_qty || 0) === 0 && Number(ex.reserved_qty || 0) === 0) {
        await runner.query('DELETE FROM public.booking_consumables WHERE id = $1', [ex.id]);
      } else if (bookingStatus === 'cancelled' || bookingStatus === 'expired') {
        await runner.query(
          'UPDATE public.booking_consumables SET status = $2, updated_at = CURRENT_TIMESTAMP WHERE id = $1',
          [ex.id, bookingStatus]
        );
      }
    }
  }

  const synced = [];
  for (const item of items) {
    const cat = item.category;
    const isDcc = cat === 'dcc';
    const qty = isDcc ? 0 : Math.max(1, Number(items.length === 1 ? (booking.total_count ?? item.quantity ?? 1) : (item.quantity ?? 1)));
    const { cadenceMode, frequency, intervalDays } = resolveCadence(
      cat,
      (items.length === 1 ? (booking.frequency || item.frequency) : (item.frequency || booking.frequency)) || 'one_time',
      qty,
      startStr,
      endStr
    );
    const existing = existingRows.find(r => String(r.service_id) === String(item.service_id));
    if (existing) {
      const consumedQty = isDcc ? 0 : Number(existing.consumed_qty || 0);
      const reservedQty = isDcc ? 0 : Number(existing.reserved_qty || 0);
      const avail = isDcc ? 0 : Math.max(0, qty - consumedQty - reservedQty);
      const rowStatus = bookingStatus === 'cancelled'
        ? 'cancelled'
        : (bookingStatus === 'expired'
          ? 'expired'
          : (!isDcc && avail <= 0 && reservedQty === 0 ? 'exhausted' : 'active'));
      const nextDue = isDcc ? startStr : (avail <= 0 ? null : (existing.next_due_date || startStr));
      const upd = await runner.query(
        `UPDATE public.booking_consumables
         SET cadence_mode = $2,
             frequency = $3,
             interval_days = $4,
             total_qty = $5,
             valid_from = $6::date,
             valid_until = $7::date,
             next_due_date = $8::date,
             preferred_staff_id = $9,
             status = $10,
             updated_at = CURRENT_TIMESTAMP
         WHERE id = $1
         RETURNING *`,
        [existing.id, cadenceMode, frequency, intervalDays, qty, startStr, endStr, nextDue, booking.assigned_dcc_staff_id || null, rowStatus]
      );
      if (upd.rows[0]) synced.push(upd.rows[0]);
    } else {
      const initConsumed = (items.length === 1 && !isDcc && existingRows.length === 0)
        ? Math.min(qty, nonDccUsedFromBooking)
        : 0;
      const avail = isDcc ? 0 : Math.max(0, qty - initConsumed);
      const rowStatus = bookingStatus === 'cancelled'
        ? 'cancelled'
        : (bookingStatus === 'expired'
          ? 'expired'
          : (!isDcc && avail <= 0 ? 'exhausted' : 'active'));
      const nextDue = isDcc ? startStr : (avail <= 0 ? null : startStr);
      const ins = await runner.query(
        `INSERT INTO public.booking_consumables (
           booking_id, customer_id, service_id, service_category, cadence_mode,
           frequency, interval_days, total_qty, reserved_qty, consumed_qty,
           valid_from, valid_until, next_due_date, preferred_staff_id, status
         ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 0, $9, $10::date, $11::date, $12::date, $13, $14)
         ON CONFLICT (booking_id, service_id) DO NOTHING
         RETURNING *`,
        [
          booking.id,
          booking.customer_id,
          item.service_id,
          cat,
          cadenceMode,
          frequency,
          intervalDays,
          qty,
          initConsumed,
          startStr,
          endStr,
          nextDue,
          booking.assigned_dcc_staff_id || null,
          rowStatus
        ]
      );
      if (ins.rows[0]) synced.push(ins.rows[0]);
    }
  }
  return synced;
}

module.exports = {
  provisionForBooking,
  syncAfterBookingUpdate,
  reserveCredit,
  releaseReservedCredit,
  consumeReservedCredit,
  restoreConsumedToReservedCredit,
  findByCustomerId,
  findDueConsumables
};

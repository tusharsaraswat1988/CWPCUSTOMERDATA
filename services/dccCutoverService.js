/**
 * =========================================================================
 * CWP B5-D — Legacy DCC Booking Cutover Service (DRY-RUN ONLY)
 *
 * Inspects active legacy DCC bookings & subscriptions without mutating
 * historical December 2026 bookings, jobs, or contracts.
 * =========================================================================
 */
'use strict';

const defaultDb = require('../db/index');
const cycleCalendar = require('./cycleCalendarService');

function createDccCutoverService({ db = defaultDb } = {}) {
  /**
   * Produces a deterministic dry-run cutover manifest.
   * Never mutates any database rows.
   */
  async function generateCutoverDryRun({ asOfIst = cycleCalendar.toIstDateStr() } = {}) {
    const bookingsRes = await db.query(
      `SELECT b.id, b.customer_id, b.vehicle_id, b.location_id, b.package_id, b.service_id,
              b.business_unit_id, c.city_id, b.start_date, b.end_date, b.frequency,
              b.assigned_dcc_staff_id, b.total_amount, b.due_amount, b.migrated_to_contract_id,
              c.name AS customer_name, c.deleted_at AS customer_deleted_at,
              v.registration_no, v.seater_type, v.is_active AS vehicle_is_active, v.deleted_at AS vehicle_deleted_at,
              p.name AS package_name, p.is_active AS package_is_active, p.archived_at AS package_archived_at,
              (SELECT pv.id FROM public.package_versions pv
               WHERE pv.package_id = p.id AND pv.status = 'published'
               ORDER BY pv.version_number DESC LIMIT 1) AS published_version_id,
              (SELECT cnt.id FROM public.contracts cnt
               WHERE cnt.asset_id = b.vehicle_id AND cnt.contract_type = 'dcc' AND cnt.status = 'active'
               LIMIT 1) AS existing_active_contract_id
       FROM public.bookings b
       LEFT JOIN public.customers c ON c.id = b.customer_id
       LEFT JOIN public.vehicles v ON v.id = b.vehicle_id
       LEFT JOIN public.packages p ON p.id = b.package_id
       LEFT JOIN public.services svc ON svc.id = b.service_id
       WHERE b.status = 'active'
         AND b.migrated_to_contract_id IS NULL
         AND (
           b.frequency IN ('daily', 'alternate')
           OR svc.category = 'dcc'
           OR svc.name ILIKE '%Daily Car Cleaning%'
           OR p.name ILIKE '%DCC%'
           OR p.name ILIKE '%Daily Car Cleaning%'
           OR EXISTS (
             SELECT 1 FROM public.package_items pi
             JOIN public.services s2 ON s2.id = pi.service_id
             WHERE pi.package_id = b.package_id
               AND (s2.category = 'dcc' OR s2.name ILIKE '%Daily Car Cleaning%')
           )
         )
       ORDER BY b.start_date ASC, b.created_at ASC`
    );

    const subReg = await db.query(`SELECT to_regclass('public.subscriptions') IS NOT NULL AS exists`).catch(() => ({ rows: [{ exists: false }] }));
    const legacySubsRes = (subReg.rows[0] && subReg.rows[0].exists)
      ? await db.query(
          `SELECT count(*)::int AS cnt
           FROM public.subscriptions
           WHERE deleted_at IS NULL AND status = 'active' AND service_category_id = 'daily_car_cleaning'`
        )
      : { rows: [{ cnt: 0 }] };

    const seenVehicles = new Map();
    const eligible = [];
    const excluded = [];

    for (const row of bookingsRes.rows) {
      if (!row.vehicle_id || row.vehicle_deleted_at || row.vehicle_is_active === false) {
        excluded.push({ bookingId: row.id, customerId: row.customer_id, reason: 'MISSING_OR_INACTIVE_VEHICLE' });
        continue;
      }
      if (row.customer_deleted_at) {
        excluded.push({ bookingId: row.id, customerId: row.customer_id, reason: 'CUSTOMER_DELETED' });
        continue;
      }
      if (row.existing_active_contract_id) {
        excluded.push({
          bookingId: row.id,
          vehicleId: row.vehicle_id,
          existingContractId: row.existing_active_contract_id,
          reason: 'ALREADY_HAS_ACTIVE_CONTRACT',
        });
        continue;
      }
      if (seenVehicles.has(String(row.vehicle_id))) {
        excluded.push({
          bookingId: row.id,
          vehicleId: row.vehicle_id,
          duplicateOfBookingId: seenVehicles.get(String(row.vehicle_id)),
          reason: 'DUPLICATE_VEHICLE_BOOKING',
        });
        continue;
      }
      seenVehicles.set(String(row.vehicle_id), row.id);

      if (!row.package_id || !row.package_is_active || row.package_archived_at || !row.published_version_id) {
        excluded.push({
          bookingId: row.id,
          vehicleId: row.vehicle_id,
          packageId: row.package_id || null,
          reason: 'MISSING_OR_RETIRED_PACKAGE',
        });
        continue;
      }

      const anchorStart = cycleCalendar.toIstDateStr(row.start_date);
      const anchorDay = cycleCalendar.parseYmd(anchorStart).day;

      // Determine current cycle covering asOfIst
      let cycleNum = 1;
      let bounds = cycleCalendar.computeCycleBounds(anchorStart, cycleNum, anchorDay);
      while (bounds.endDate < asOfIst && cycleNum < 120) {
        cycleNum += 1;
        bounds = cycleCalendar.computeCycleBounds(anchorStart, cycleNum, anchorDay);
      }

      const completedRes = await db.query(
        `SELECT count(*)::int AS cnt
         FROM public.dcc_daily_jobs
         WHERE vehicle_id = $1
           AND status = 'completed'
           AND job_date >= $2::date
           AND job_date <= $3::date`,
        [row.vehicle_id, bounds.startDate, bounds.endDate]
      );
      const completedInCycle = completedRes.rows[0]?.cnt || 0;
      const proposedRemainingBalance = Math.max(0, 26 - completedInCycle);

      eligible.push({
        bookingId: row.id,
        customerId: row.customer_id,
        customerName: row.customer_name,
        vehicleId: row.vehicle_id,
        registrationNo: row.registration_no,
        packageId: row.package_id,
        packageName: row.package_name,
        publishedVersionId: row.published_version_id,
        originalAnchorDate: anchorStart,
        anniversaryDay: anchorDay,
        proposedCycleNumber: cycleNum,
        proposedCycleStart: bounds.startDate,
        proposedCycleEnd: bounds.endDate,
        completedJobsInCycle: completedInCycle,
        proposedEntitlementBalance: proposedRemainingBalance,
        assignedStaffId: row.assigned_dcc_staff_id || null,
      });
    }

    return {
      dryRun: true,
      executed: false,
      asOfIst,
      summary: {
        totalActiveDccBookingsScanned: bookingsRes.rows.length,
        eligibleCount: eligible.length,
        excludedCount: excluded.length,
        legacyActiveSubscriptionsCount: legacySubsRes.rows[0]?.cnt || 0,
      },
      eligible,
      excluded,
    };
  }

  return {
    generateCutoverDryRun,
  };
}

module.exports = {
  createDccCutoverService,
};

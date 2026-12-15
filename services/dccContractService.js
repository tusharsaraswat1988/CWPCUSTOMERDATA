/**
 * DCC Contract Service (Phase 5 — Objective B)
 *
 * Orchestrates Daily Car Cleaning (DCC) contracts on top of Phase 4's
 * operationalCalendarService and dccRecurrenceService without duplicating
 * recurrence generation or booking logic.
 */
const crypto = require('crypto');
const operationalCalendarService = require('./operationalCalendarService');
const dccRecurrenceService = require('./dccRecurrenceService');

function createDccContractService({ contractEngine, calendarEngine, dccRecurrenceEngine }) {
  /**
   * Computes eligible cleaning occurrences dynamically from the operational calendar.
   * Never hardcodes 26: a 30-day cycle with 1 weekly off yields 25-26 depending on calendar & closures.
   */
  function calculateEligibleCycleOccurrences({
    businessUnitId = null,
    cityId = null,
    zoneId = null,
    cycleStart,
    cycleEnd,
    frequency = 'daily',
    weeklyOffOverride = null
  }) {
    const eligibleDates = [];
    const closedDates = [];
    let current = cycleStart;
    let dayIndex = 0;

    while (current <= cycleEnd) {
      const evalResult = calendarEngine.evaluateDate({
        dateStr: current,
        businessUnitId,
        cityId,
        zoneId
      });

      const dow = operationalCalendarService.getDayOfWeekIst(current);
      const isContractWeeklyOff =
        Array.isArray(weeklyOffOverride) &&
        weeklyOffOverride.length > 0 &&
        weeklyOffOverride.includes(dow) &&
        evalResult.reason !== 'special_working_day';

      if (!evalResult.isOpen || isContractWeeklyOff) {
        closedDates.push({
          date: current,
          reason: isContractWeeklyOff ? 'contract_weekly_off' : evalResult.reason,
          policy: isContractWeeklyOff ? 'exclude' : evalResult.closurePolicy
        });
      } else if (frequency === 'alternate' && dayIndex % 2 !== 0) {
        closedDates.push({
          date: current,
          reason: 'alternate_day_off',
          policy: 'exclude'
        });
      } else {
        eligibleDates.push(current);
      }

      current = operationalCalendarService.addDaysIst(current, 1);
      dayIndex += 1;
    }

    return {
      cycleStart,
      cycleEnd,
      eligibleCount: eligibleDates.length,
      eligibleDates,
      closedDates
    };
  }

  function createAndActivateDccContract({
    customer,
    vehicle,
    packageVersion,
    addons = [],
    startDate = operationalCalendarService.formatIstDate(),
    firstBookingDate = null,
    durationDays = null,
    billingFrequency = 'monthly',
    serviceFrequency = 'daily',
    weeklyOffDays = null,
    assignedStaffId = null,
    idempotencyKey = null,
    actor = 'admin',
    scope = null,
    clientSuppliedFields = {}
  }) {
    const anchorDate = firstBookingDate || startDate;
    const cycle = dccRecurrenceService.computeAnniversaryCycleRange(anchorDate, anchorDate);
    const validityDays = Number(durationDays || (packageVersion && packageVersion.validityDays) || 30);
    const endDate = durationDays
      ? operationalCalendarService.addDaysIst(startDate, Math.max(0, validityDays - 1))
      : cycle.cycleEnd;

    const cyclePreview = calculateEligibleCycleOccurrences({
      businessUnitId: customer && customer.business_unit_id,
      cityId: customer && customer.city_id,
      zoneId: customer && customer.zone_id,
      cycleStart: startDate,
      cycleEnd: endDate,
      frequency: serviceFrequency,
      weeklyOffOverride: weeklyOffDays
    });

    const { contract } = contractEngine.createContract({
      contractType: 'dcc',
      customer,
      asset: vehicle,
      assetType: 'vehicle',
      packageVersion,
      addons,
      startDate,
      endDate,
      firstBookingDate: anchorDate,
      billingFrequency,
      serviceFrequency,
      weeklyOffDays,
      validityRules: {
        validityDays,
        carryForwardEligible: true
      },
      assignedStaffId,
      idempotencyKey,
      actor,
      scope,
      clientSuppliedFields
    });

    const activated = contractEngine.activateContract(contract.id, {
      packageVersion,
      entitlementQuantityOverride: Math.max(1, cyclePreview.eligibleCount),
      idempotencyKey: idempotencyKey ? `dcc-act:${idempotencyKey}` : `dcc-act:${contract.id}`,
      actor,
      scope
    });

    return {
      ...activated,
      cyclePreview
    };
  }

  function assignOrSubstituteStaff(contractId, { staffId, assignmentType = 'reassigned', effectiveFrom = operationalCalendarService.formatIstDate(), effectiveTo = null, reason = 'Staff change', actor = 'admin', scope = null }) {
    const contract = contractEngine.getContract(contractId, { scope });
    if (!staffId) {
      throw new Error('staffId is required');
    }
    const previousStaffId = contract.assignedStaffId || null;
    const entry = {
      id: crypto.randomUUID(),
      contractId: contract.id,
      staffId: String(staffId),
      previousStaffId,
      assignmentType,
      effectiveFrom,
      effectiveTo,
      reason,
      assignedBy: actor,
      assignedAt: new Date().toISOString()
    };
    contract.staffAssignmentHistory.push(entry);
    if (assignmentType !== 'temp_cover') {
      contract.assignedStaffId = String(staffId);
    }
    contractEngine.recordAuditAndOutbox(contract, {
      eventType: 'contract.staff_assigned',
      fromStatus: contract.status,
      toStatus: contract.status,
      actor,
      reason,
      metadata: { staffId, previousStaffId, assignmentType, effectiveFrom, effectiveTo }
    });
    return { contract, assignment: entry };
  }

  function generateDailyOccurrencesForContracts(targetDateStr = operationalCalendarService.formatIstDate()) {
    const activeDccBookings = [];
    for (const c of contractEngine.store.contracts.values()) {
      if (c.contractType !== 'dcc') continue;
      if (c.status !== 'active') continue;
      if (targetDateStr < c.startDate || targetDateStr > c.endDate) continue;

      const dow = operationalCalendarService.getDayOfWeekIst(targetDateStr);
      if (Array.isArray(c.weeklyOffDays) && c.weeklyOffDays.includes(dow)) {
        const evalRes = calendarEngine.evaluateDate({
          dateStr: targetDateStr,
          businessUnitId: c.businessUnitId,
          cityId: c.cityId,
          zoneId: c.zoneId
        });
        if (evalRes.reason !== 'special_working_day') {
          continue;
        }
      }

      activeDccBookings.push({
        id: c.id,
        contractId: c.id,
        status: 'active',
        serviceModel: 'recurring',
        frequency: c.serviceFrequency,
        startDate: c.firstBookingDate || c.startDate,
        customerId: c.customerId,
        vehicleId: c.assetId,
        businessUnitId: c.businessUnitId,
        cityId: c.cityId,
        zoneId: c.zoneId,
        assignedStaffId: c.assignedStaffId
      });
    }

    return dccRecurrenceEngine.generateForDate(activeDccBookings, targetDateStr);
  }

  function recordDccExecutionOutcome(contractId, dateStr, outcome, { actor = 'staff', reason = null, scope = null } = {}) {
    const contract = contractEngine.getContract(contractId, { scope });
    const occ = dccRecurrenceEngine.recordOutcome(contract.id, dateStr, outcome, { actor, reason });

    if (outcome === 'completed' && contract.entitlementAccountIds.length > 0) {
      contractEngine.consumeContractEntitlement(contract.id, {
        accountId: contract.entitlementAccountIds[0],
        qty: 1,
        idempotencyKey: `dcc-consume:${contract.id}:${dateStr}`,
        workOccurrenceId: occ.id,
        actor,
        scope,
        atDate: new Date(`${dateStr}T12:00:00+05:30`)
      });
    }
    return { occurrence: occ, contract };
  }

  return {
    calculateEligibleCycleOccurrences,
    createAndActivateDccContract,
    assignOrSubstituteStaff,
    generateDailyOccurrencesForContracts,
    recordDccExecutionOutcome
  };
}

module.exports = {
  createDccContractService
};

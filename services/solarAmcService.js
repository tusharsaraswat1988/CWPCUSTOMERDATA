/**
 * Solar AMC Contract Service (Phase 5 — Objective C)
 *
 * Supports flexible Solar AMC models:
 * - one_time, periodic (monthly/quarterly/semi_annual), annual, custom frequencies
 * - single_slab and progressive slab pricing with minimum billing floor
 * - panel-count-based pricing per solar installation asset
 * - multiple installations per customer under separate contracts
 * - asset-specific entitlement & inspection/service history
 */
const crypto = require('crypto');
const operationalCalendarService = require('./operationalCalendarService');

const SOLAR_SERVICE_MODELS = Object.freeze(['one_time', 'periodic', 'annual', 'custom']);

function createSolarAmcService({ contractEngine }) {
  function resolvePlannedVisitCount({ serviceModel, serviceFrequency, validityDays = 365, customIntervalDays = null, scheduledVisitCount = null }) {
    if (scheduledVisitCount != null && Number(scheduledVisitCount) > 0) {
      return Number(scheduledVisitCount);
    }
    if (serviceModel === 'one_time' || serviceFrequency === 'one_time') return 1;
    if (serviceModel === 'custom' && customIntervalDays && Number(customIntervalDays) > 0) {
      return Math.max(1, Math.floor(Number(validityDays) / Number(customIntervalDays)));
    }
    if (serviceFrequency === 'monthly') return Math.max(1, Math.round(validityDays / 30));
    if (serviceFrequency === 'quarterly') return Math.max(1, Math.round(validityDays / 90));
    if (serviceFrequency === 'semi_annual') return Math.max(1, Math.round(validityDays / 180));
    if (serviceFrequency === 'annual' || serviceModel === 'annual') return 1;
    return 1;
  }

  function createAndActivateSolarContract({
    customer,
    solarInstallation,
    packageVersion = null,
    serviceVersion = null,
    solarTiers = [],
    pricingMode = 'single_slab',
    serviceModel = 'annual',
    serviceFrequency = 'quarterly',
    billingFrequency = 'annual',
    validityDays = 365,
    customIntervalDays = null,
    scheduledVisitCount = null,
    startDate = operationalCalendarService.formatIstDate(),
    addons = [],
    idempotencyKey = null,
    actor = 'admin',
    scope = null,
    clientSuppliedFields = {}
  }) {
    if (!SOLAR_SERVICE_MODELS.includes(serviceModel)) {
      throw new Error(`Invalid solar serviceModel: ${serviceModel}`);
    }
    const panelCount = Number(solarInstallation && (solarInstallation.panel_count || solarInstallation.panelCount));
    if (!Number.isInteger(panelCount) || panelCount <= 0) {
      throw new Error('Solar installation must have a positive integer panel_count');
    }

    const effectiveValidityDays = serviceModel === 'one_time' ? Number(validityDays || 30) : Number(validityDays || 365);
    const visits = resolvePlannedVisitCount({
      serviceModel,
      serviceFrequency,
      validityDays: effectiveValidityDays,
      customIntervalDays,
      scheduledVisitCount
    });

    const { contract } = contractEngine.createContract({
      contractType: 'solar_amc',
      customer,
      asset: solarInstallation,
      assetType: 'solar_installation',
      packageVersion,
      serviceVersion,
      addons,
      solarTiers,
      solarPolicy: {
        mode: pricingMode,
        isAmc: serviceModel !== 'one_time'
      },
      startDate,
      billingFrequency,
      serviceFrequency: serviceModel === 'custom' ? 'custom' : serviceFrequency,
      validityRules: {
        validityDays: effectiveValidityDays,
        carryForwardEligible: serviceModel !== 'one_time'
      },
      idempotencyKey,
      actor,
      scope,
      clientSuppliedFields
    });

    contract.solarConfig = Object.freeze({
      serviceModel,
      pricingMode,
      panelCount,
      plannedVisits: visits,
      customIntervalDays: customIntervalDays ? Number(customIntervalDays) : null
    });

    const activated = contractEngine.activateContract(contract.id, {
      packageVersion: packageVersion || serviceVersion,
      entitlementQuantityOverride: visits,
      idempotencyKey: idempotencyKey ? `solar-act:${idempotencyKey}` : `solar-act:${contract.id}`,
      actor,
      scope
    });

    return activated;
  }

  function recordInspectionAndService(contractId, {
    assetId = null,
    workOccurrenceId = null,
    bookingId = null,
    panelCountChecked,
    preCleanOutputKw = null,
    postCleanOutputKw = null,
    inverterStatus = 'normal',
    hotspotDetected = false,
    waterUsedLiters = null,
    technicianId = null,
    notes = null,
    consumeVisit = true,
    idempotencyKey = null,
    actor = 'technician',
    scope = null
  }) {
    const contract = contractEngine.getContract(contractId, { scope });
    if (contract.contractType !== 'solar_amc') {
      throw new Error('Inspection records are only supported for solar_amc contracts');
    }
    const targetAssetId = assetId ? String(assetId) : contract.assetId;
    if (String(targetAssetId) !== String(contract.assetId)) {
      throw new Error('Asset ID does not match the contract solar installation');
    }

    const record = Object.freeze({
      id: crypto.randomUUID(),
      contractId: contract.id,
      customerId: contract.customerId,
      assetId: targetAssetId,
      workOccurrenceId,
      bookingId,
      panelCountChecked: Number(panelCountChecked || contract.assetSnapshot.panelCount),
      preCleanOutputKw: preCleanOutputKw != null ? Number(preCleanOutputKw) : null,
      postCleanOutputKw: postCleanOutputKw != null ? Number(postCleanOutputKw) : null,
      inverterStatus,
      hotspotDetected: !!hotspotDetected,
      waterUsedLiters: waterUsedLiters != null ? Number(waterUsedLiters) : null,
      technicianId,
      notes,
      inspectedBy: actor,
      inspectedAt: new Date().toISOString()
    });
    contract.inspectionHistory.push(record);

    let consumption = null;
    if (consumeVisit && contract.entitlementAccountIds.length > 0) {
      consumption = contractEngine.consumeContractEntitlement(contract.id, {
        accountId: contract.entitlementAccountIds[0],
        qty: 1,
        idempotencyKey: idempotencyKey || `solar-visit:${contract.id}:${record.id}`,
        workOccurrenceId,
        actor,
        scope
      });
    }

    contractEngine.recordAuditAndOutbox(contract, {
      eventType: 'solar.inspection_recorded',
      fromStatus: contract.status,
      toStatus: contract.status,
      actor,
      reason: notes || 'Solar inspection and cleaning recorded',
      metadata: {
        inspectionId: record.id,
        assetId: targetAssetId,
        panelCountChecked: record.panelCountChecked,
        hotspotDetected: record.hotspotDetected
      }
    });

    return { record, consumption, contract };
  }

  function listCustomerSolarContracts(customerId, { scope = null } = {}) {
    return contractEngine.listContracts({ scope, contractType: 'solar_amc', customerId });
  }

  return {
    resolvePlannedVisitCount,
    createAndActivateSolarContract,
    recordInspectionAndService,
    listCustomerSolarContracts
  };
}

module.exports = {
  SOLAR_SERVICE_MODELS,
  createSolarAmcService
};

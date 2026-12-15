/**
 * Canonical Contract Management Engine (Phase 5 — Objectives A, D, E, G)
 *
 * Implements the 11-state contract lifecycle, immutable commercial snapshots,
 * server-authoritative pricing, transactional entitlement issuance & reconciliation,
 * renewal & amendment workflows, D-17 RBAC/org scope, idempotency, audit logs,
 * and canonical outbox events.
 */
const crypto = require('crypto');
const orgScopeService = require('./orgScopeService');
const pricingService = require('./pricingService');
const entitlementService = require('./entitlementService');
const idempotencyService = require('./idempotencyService');
const outboxService = require('./outboxService');
const operationalCalendarService = require('./operationalCalendarService');

const CONTRACT_STATUSES = Object.freeze([
  'draft',
  'quoted',
  'pending_confirmation',
  'active',
  'suspended',
  'on_hold',
  'expired',
  'renewal_pending',
  'renewed',
  'cancelled',
  'terminated'
]);

const ALLOWED_CONTRACT_TRANSITIONS = Object.freeze({
  draft: ['quoted', 'pending_confirmation', 'cancelled'],
  quoted: ['pending_confirmation', 'active', 'cancelled', 'expired'],
  pending_confirmation: ['active', 'cancelled', 'on_hold'],
  active: ['suspended', 'on_hold', 'renewal_pending', 'expired', 'cancelled', 'terminated'],
  suspended: ['active', 'on_hold', 'cancelled', 'terminated', 'expired'],
  on_hold: ['active', 'suspended', 'cancelled', 'terminated', 'expired'],
  renewal_pending: ['renewed', 'active', 'expired', 'cancelled'],
  expired: ['renewal_pending', 'renewed'],
  renewed: [],
  cancelled: [],
  terminated: []
});

const CONTRACT_TYPES = Object.freeze(['dcc', 'solar_amc', 'detailing_amc', 'custom']);
const BILLING_FREQUENCIES = Object.freeze(['one_time', 'monthly', 'quarterly', 'semi_annual', 'annual', 'custom']);
const SERVICE_FREQUENCIES = Object.freeze(['daily', 'alternate', 'weekly', 'monthly', 'quarterly', 'semi_annual', 'annual', 'one_time', 'custom']);

function createContractError(message, statusCode = 400, code = 'CONTRACT_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function createInMemoryContractStore() {
  return {
    contracts: new Map(), // id -> contract
    byNumber: new Map(), // contractNumber -> id
    activationLocks: new Set(), // contractId -> concurrent activation guard
    renewalLocks: new Set(), // contractId -> concurrent renewal guard
    idempotency: new Map(), // key -> { requestHash, response }
    auditLogs: [],
    outboxEvents: []
  };
}

function generateContractNumber(seqNum = 1, dateStr = operationalCalendarService.formatIstDate()) {
  const ym = String(dateStr).replace(/-/g, '').slice(0, 6);
  const suffix = String(seqNum).padStart(6, '0');
  const rand = crypto.randomBytes(2).toString('hex').toUpperCase();
  return `CWP-CNT-${ym}-${suffix}-${rand}`;
}

function createContractEngine({
  entitlementEngine = entitlementService.createEntitlementEngine(),
  store = createInMemoryContractStore()
} = {}) {
  function checkIdempotencySync(key, payload = null) {
    if (!key) return { hit: false };
    const rec = store.idempotency.get(key);
    if (!rec) return { hit: false };
    const reqHash = idempotencyService.hashRequestPayload(payload);
    if (rec.requestHash !== reqHash) {
      throw createContractError('Idempotency key reused with a different request payload', 409, 'IDEMPOTENCY_CONFLICT');
    }
    return { hit: true, response: rec.response };
  }

  function saveIdempotencySync(key, payload, response) {
    if (!key) return;
    store.idempotency.set(key, {
      requestHash: idempotencyService.hashRequestPayload(payload),
      response
    });
  }
  function assertContractScope(contract, scope) {
    if (!scope) return;
    if (scope.role === 'customer') {
      if (!scope.customerId || String(contract.customerId) !== String(scope.customerId)) {
        throw createContractError('Customer can only access own contracts', 403, 'CROSS_CUSTOMER_CONTRACT_DENIED');
      }
      return;
    }
    if (contract.businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, contract.businessUnitId);
    if (contract.cityId) orgScopeService.assertCityAccess(scope, contract.cityId, contract.businessUnitId || null);
  }

  function recordAuditAndOutbox(contract, { eventType, fromStatus = null, toStatus = null, actor = 'system', reason = null, metadata = {}, idempotencyKey = null }) {
    const audit = {
      id: crypto.randomUUID(),
      contractId: contract.id,
      contractNumber: contract.contractNumber,
      eventType,
      fromStatus,
      toStatus,
      actor,
      reason,
      metadata,
      createdAt: new Date().toISOString()
    };
    contract.auditHistory.push(audit);
    store.auditLogs.push(audit);

    const outbox = outboxService.buildOutboxEnvelope({
      aggregateType: 'contract',
      aggregateId: contract.id,
      eventType,
      businessUnitId: contract.businessUnitId,
      cityId: contract.cityId,
      idempotencyKey,
      payload: {
        contractId: contract.id,
        contractNumber: contract.contractNumber,
        contractType: contract.contractType,
        customerId: contract.customerId,
        assetId: contract.assetId,
        fromStatus,
        toStatus,
        ...metadata
      }
    });
    store.outboxEvents.push(outbox);
    return { audit, outbox };
  }

  function transitionStatus(contract, nextStatus, { actor = 'system', reason = null, metadata = {}, eventType = null, idempotencyKey = null } = {}) {
    const allowed = ALLOWED_CONTRACT_TRANSITIONS[contract.status] || [];
    if (!allowed.includes(nextStatus)) {
      throw createContractError(
        `Invalid contract transition from '${contract.status}' to '${nextStatus}'`,
        409,
        'INVALID_CONTRACT_TRANSITION'
      );
    }
    const prev = contract.status;
    contract.status = nextStatus;
    contract.updatedBy = actor;
    contract.updatedAt = new Date().toISOString();
    recordAuditAndOutbox(contract, {
      eventType: eventType || `contract.${nextStatus}`,
      fromStatus: prev,
      toStatus: nextStatus,
      actor,
      reason,
      metadata,
      idempotencyKey
    });
    return contract;
  }

  function rejectClientFinancialOverrides(clientSuppliedFields = {}) {
    if (
      clientSuppliedFields.unitPrice !== undefined ||
      clientSuppliedFields.totalAmount !== undefined ||
      clientSuppliedFields.discountAmount !== undefined ||
      clientSuppliedFields.taxAmount !== undefined ||
      clientSuppliedFields.paidAmount !== undefined ||
      clientSuppliedFields.paymentStatus !== undefined
    ) {
      throw createContractError(
        'Client-supplied pricing or payment fields are rejected; contract pricing is server-authoritative',
        400,
        'CLIENT_PRICE_REJECTED'
      );
    }
  }

  function computeServerQuote({
    packageVersion = null,
    serviceVersion = null,
    addons = [],
    solarTiers = [],
    cityId = null,
    zoneId = null,
    vehicleSegment = '5_seater',
    panelCount = null,
    coupon = null,
    solarPolicy = { mode: 'single_slab', isAmc: false },
    taxPolicy = { ratePct: 0, mode: 'exclusive' }
  }) {
    if (!packageVersion && !serviceVersion) {
      return null;
    }
    const quote = pricingService.calculateQuote({
      packageVersion,
      serviceVersion,
      addons,
      solarTiers,
      cityId,
      zoneId,
      vehicleSegment,
      panelCount,
      coupon,
      solarPolicy,
      taxPolicy
    });
    return Object.freeze(JSON.parse(JSON.stringify(quote)));
  }

  function createContract({
    contractType = 'dcc',
    customer,
    asset,
    assetType = null,
    packageVersion = null,
    serviceVersion = null,
    addons = [],
    solarTiers = [],
    solarPolicy = { mode: 'single_slab', isAmc: false },
    taxPolicy = { ratePct: 0, mode: 'exclusive' },
    coupon = null,
    startDate = operationalCalendarService.formatIstDate(),
    endDate = null,
    firstBookingDate = null,
    billingFrequency = 'monthly',
    serviceFrequency = 'daily',
    validityRules = {},
    renewalPolicy = {},
    cancellationPolicy = {},
    assignedStaffId = null,
    weeklyOffDays = null,
    idempotencyKey = null,
    actor = 'admin',
    scope = null,
    clientSuppliedFields = {}
  }) {
    rejectClientFinancialOverrides(clientSuppliedFields);

    if (!CONTRACT_TYPES.includes(contractType)) {
      throw createContractError(`Invalid contractType: ${contractType}`, 400, 'INVALID_CONTRACT_TYPE');
    }
    if (!BILLING_FREQUENCIES.includes(billingFrequency)) {
      throw createContractError(`Invalid billingFrequency: ${billingFrequency}`, 400, 'INVALID_BILLING_FREQUENCY');
    }
    if (!SERVICE_FREQUENCIES.includes(serviceFrequency)) {
      throw createContractError(`Invalid serviceFrequency: ${serviceFrequency}`, 400, 'INVALID_SERVICE_FREQUENCY');
    }
    if (!customer || !customer.id) {
      throw createContractError('Customer is required', 400, 'CUSTOMER_REQUIRED');
    }
    if (!asset || !asset.id || String(asset.customer_id) !== String(customer.id)) {
      throw createContractError('Asset does not belong to customer', 403, 'ASSET_OWNERSHIP_MISMATCH');
    }

    const businessUnitId = customer.business_unit_id || null;
    const cityId = customer.city_id || null;
    const zoneId = customer.zone_id || null;

    if (scope) {
      if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
      if (cityId) orgScopeService.assertCityAccess(scope, cityId, businessUnitId);
    }

    if (idempotencyKey) {
      const cached = checkIdempotencySync(`contract:create:${idempotencyKey}`, { contractType, customerId: customer.id, assetId: asset.id, startDate });
      if (cached.hit) return cached.response;
    }

    const resolvedAssetType = assetType || (contractType === 'solar_amc' ? 'solar_installation' : 'vehicle');
    const catalogueItem = packageVersion || serviceVersion;
    const validityDays = Number(validityRules.validityDays || (catalogueItem && catalogueItem.validityDays) || 30);
    const resolvedEndDate = endDate || operationalCalendarService.addDaysIst(startDate, Math.max(0, validityDays - 1));
    if (resolvedEndDate < startDate) {
      throw createContractError('endDate cannot be before startDate', 400, 'INVALID_CONTRACT_DATES');
    }

    const vehicleSegment = asset.vehicle_segment || asset.segment || '5_seater';
    const panelCount = asset.panel_count || asset.panelCount || null;
    const quote = computeServerQuote({
      packageVersion,
      serviceVersion,
      addons,
      solarTiers,
      cityId,
      zoneId,
      vehicleSegment,
      panelCount,
      coupon,
      solarPolicy: {
        ...solarPolicy,
        isAmc: contractType === 'solar_amc' ? solarPolicy.isAmc !== false : !!solarPolicy.isAmc
      },
      taxPolicy
    });

    const contractId = crypto.randomUUID();
    const contractNumber = generateContractNumber(store.contracts.size + 1, startDate);

    const contract = {
      id: contractId,
      contractNumber,
      contractType,
      status: quote ? 'quoted' : 'draft',
      customerId: String(customer.id),
      assetId: String(asset.id),
      assetType: resolvedAssetType,
      assetSnapshot: Object.freeze({
        id: String(asset.id),
        vehicleSegment,
        panelCount,
        label: asset.registration_number || asset.site_name || asset.name || String(asset.id)
      }),
      businessUnitId,
      cityId,
      zoneId,
      serviceId: serviceVersion ? serviceVersion.entityId : null,
      serviceCode: serviceVersion ? serviceVersion.entityCode : (catalogueItem ? catalogueItem.entityCode : null),
      packageId: packageVersion ? packageVersion.entityId : null,
      packageCode: packageVersion ? packageVersion.entityCode : null,
      catalogueVersionId: catalogueItem ? catalogueItem.id : null,
      catalogueVersionNumber: catalogueItem ? catalogueItem.versionNumber : null,
      packageVersionRef: packageVersion || null,
      serviceVersionRef: serviceVersion || null,
      commercialSnapshot: quote,
      startDate,
      endDate: resolvedEndDate,
      firstBookingDate: firstBookingDate || startDate,
      billingFrequency,
      serviceFrequency,
      weeklyOffDays: Array.isArray(weeklyOffDays) ? weeklyOffDays.map(Number) : null,
      validityRules: Object.freeze({
        validityDays,
        graceDays: Number(validityRules.graceDays || 0),
        carryForwardMaxDays: Number(validityRules.carryForwardMaxDays || 30),
        carryForwardEligible: validityRules.carryForwardEligible !== false
      }),
      renewalPolicy: Object.freeze({
        autoRemindDaysBefore: Number(renewalPolicy.autoRemindDaysBefore || 7),
        allowAutoQuote: renewalPolicy.allowAutoQuote !== false,
        priceFromCurrentCatalogue: true
      }),
      cancellationPolicy: Object.freeze({
        releaseReserved: cancellationPolicy.releaseReserved !== false,
        reverseUnconsumed: cancellationPolicy.reverseUnconsumed !== false,
        allowPartialRefund: !!cancellationPolicy.allowPartialRefund
      }),
      purchaseSnapshotId: null,
      entitlementAccountIds: [],
      parentContractId: null,
      renewedToContractId: null,
      versionNumber: 1,
      assignedStaffId: assignedStaffId ? String(assignedStaffId) : null,
      staffAssignmentHistory: assignedStaffId ? [{
        id: crypto.randomUUID(),
        contractId,
        staffId: String(assignedStaffId),
        previousStaffId: null,
        assignmentType: 'primary',
        effectiveFrom: startDate,
        effectiveTo: null,
        reason: 'Initial contract assignment',
        assignedBy: actor,
        assignedAt: new Date().toISOString()
      }] : [],
      amendments: [],
      inspectionHistory: [],
      renewalReminderSentForEndDate: null,
      idempotencyKey: idempotencyKey || null,
      createdBy: actor,
      updatedBy: actor,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      auditHistory: []
    };

    store.contracts.set(contract.id, contract);
    store.byNumber.set(contract.contractNumber, contract.id);

    recordAuditAndOutbox(contract, {
      eventType: quote ? 'contract.quoted' : 'contract.created',
      fromStatus: null,
      toStatus: contract.status,
      actor,
      reason: 'Contract created',
      idempotencyKey: idempotencyKey ? `create:${idempotencyKey}` : null
    });

    const result = { contract };
    if (idempotencyKey) {
      saveIdempotencySync(`contract:create:${idempotencyKey}`, { contractType, customerId: customer.id, assetId: asset.id, startDate }, result);
    }
    return result;
  }

  function quoteContract(contractId, {
    packageVersion = null,
    serviceVersion = null,
    addons = [],
    solarTiers = [],
    coupon = null,
    solarPolicy = { mode: 'single_slab', isAmc: false },
    taxPolicy = { ratePct: 0, mode: 'exclusive' },
    actor = 'admin',
    scope = null
  } = {}) {
    const contract = store.contracts.get(contractId);
    if (!contract) throw createContractError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
    assertContractScope(contract, scope);

    if (!['draft', 'quoted', 'pending_confirmation'].includes(contract.status)) {
      throw createContractError(`Cannot quote contract in status '${contract.status}'`, 409, 'INVALID_CONTRACT_STATE');
    }

    const pkg = packageVersion || contract.packageVersionRef;
    const svc = serviceVersion || contract.serviceVersionRef;
    const quote = computeServerQuote({
      packageVersion: pkg,
      serviceVersion: svc,
      addons,
      solarTiers,
      cityId: contract.cityId,
      zoneId: contract.zoneId,
      vehicleSegment: contract.assetSnapshot.vehicleSegment,
      panelCount: contract.assetSnapshot.panelCount,
      coupon,
      solarPolicy: {
        ...solarPolicy,
        isAmc: contract.contractType === 'solar_amc' ? solarPolicy.isAmc !== false : !!solarPolicy.isAmc
      },
      taxPolicy
    });
    if (!quote) {
      throw createContractError('packageVersion or serviceVersion is required to quote contract', 400, 'CATALOGUE_ITEM_REQUIRED');
    }

    const catalogueItem = pkg || svc;
    contract.packageVersionRef = pkg || null;
    contract.serviceVersionRef = svc || null;
    contract.catalogueVersionId = catalogueItem.id;
    contract.catalogueVersionNumber = catalogueItem.versionNumber;
    contract.commercialSnapshot = quote;

    if (contract.status === 'draft') {
      transitionStatus(contract, 'quoted', { actor, reason: 'Commercial quote generated' });
    } else {
      contract.updatedBy = actor;
      contract.updatedAt = new Date().toISOString();
      recordAuditAndOutbox(contract, {
        eventType: 'contract.quoted',
        fromStatus: contract.status,
        toStatus: contract.status,
        actor,
        reason: 'Commercial quote updated'
      });
    }
    return { contract, quote };
  }

  function activateContract(contractId, {
    packageVersion = null,
    entitlementQuantityOverride = null,
    idempotencyKey = null,
    actor = 'admin',
    scope = null
  } = {}) {
    const contract = store.contracts.get(contractId);
    if (!contract) throw createContractError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
    assertContractScope(contract, scope);

    if (idempotencyKey) {
      const cached = checkIdempotencySync(`contract:activate:${contractId}:${idempotencyKey}`, { contractId, entitlementQuantityOverride });
      if (cached.hit) return cached.response;
    }

    if (store.activationLocks.has(contractId)) {
      throw createContractError('Concurrent contract activation in progress', 409, 'CONCURRENT_ACTIVATION_CONFLICT');
    }
    if (contract.status === 'active' && contract.purchaseSnapshotId) {
      throw createContractError('Contract is already active with issued entitlements', 409, 'CONTRACT_ALREADY_ACTIVE');
    }
    if (!['draft', 'quoted', 'pending_confirmation'].includes(contract.status)) {
      throw createContractError(`Cannot activate contract from status '${contract.status}'`, 409, 'INVALID_CONTRACT_TRANSITION');
    }
    if (!contract.commercialSnapshot) {
      throw createContractError('Contract must have a server-authoritative commercial snapshot before activation', 409, 'COMMERCIAL_SNAPSHOT_REQUIRED');
    }

    store.activationLocks.add(contractId);
    try {
      const pkg = packageVersion || contract.packageVersionRef || contract.serviceVersionRef;
      if (!pkg) {
        throw createContractError('Published catalogue version is required for entitlement issuance', 400, 'CATALOGUE_VERSION_REQUIRED');
      }

      const effectivePackageVersion = entitlementQuantityOverride != null
        ? {
            ...pkg,
            validityDays: contract.validityRules.validityDays,
            includedServices: (pkg.includedServices && pkg.includedServices.length > 0)
              ? pkg.includedServices.map((item, idx) => (idx === 0 ? { ...item, quantity: Number(entitlementQuantityOverride) } : item))
              : [{ serviceCode: pkg.entityCode, quantity: Number(entitlementQuantityOverride), frequency: contract.serviceFrequency }]
          }
        : {
            ...pkg,
            validityDays: contract.validityRules.validityDays
          };

      const saleReference = `contract:${contract.id}:v${contract.versionNumber}`;
      const issued = entitlementEngine.issueEntitlements({
        saleReference,
        customerId: contract.customerId,
        businessUnitId: contract.businessUnitId,
        cityId: contract.cityId,
        assetId: contract.assetId,
        assetType: contract.assetType,
        packageVersion: effectivePackageVersion,
        pricingQuote: contract.commercialSnapshot,
        validFrom: `${contract.startDate}T00:00:00+05:30`,
        actor,
        scope
      });

      if (issued.idempotentReplay && contract.purchaseSnapshotId) {
        throw createContractError('Duplicate entitlement issuance prevented', 409, 'DUPLICATE_ENTITLEMENT_ISSUANCE');
      }

      contract.purchaseSnapshotId = issued.snapshot.id;
      contract.entitlementAccountIds = issued.accounts.map((a) => a.id);

      transitionStatus(contract, 'active', {
        actor,
        reason: 'Contract activated and entitlements issued',
        idempotencyKey: idempotencyKey ? `activate:${idempotencyKey}` : null,
        metadata: {
          purchaseSnapshotId: issued.snapshot.id,
          entitlementAccountIds: contract.entitlementAccountIds
        }
      });

      const result = {
        contract,
        purchaseSnapshot: issued.snapshot,
        entitlementAccounts: issued.accounts
      };
      if (idempotencyKey) {
        saveIdempotencySync(`contract:activate:${contractId}:${idempotencyKey}`, { contractId, entitlementQuantityOverride }, result);
      }
      return result;
    } finally {
      store.activationLocks.delete(contractId);
    }
  }

  function suspendContract(contractId, { reason = 'Suspended by admin', actor = 'admin', scope = null } = {}) {
    const contract = store.contracts.get(contractId);
    if (!contract) throw createContractError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
    assertContractScope(contract, scope);
    transitionStatus(contract, 'suspended', { actor, reason, eventType: 'contract.suspended' });
    return { contract };
  }

  function holdContract(contractId, { reason = 'Placed on hold', actor = 'admin', scope = null } = {}) {
    const contract = store.contracts.get(contractId);
    if (!contract) throw createContractError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
    assertContractScope(contract, scope);
    transitionStatus(contract, 'on_hold', { actor, reason, eventType: 'contract.on_hold' });
    return { contract };
  }

  function resumeContract(contractId, { reason = 'Resumed by admin', actor = 'admin', scope = null } = {}) {
    const contract = store.contracts.get(contractId);
    if (!contract) throw createContractError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
    assertContractScope(contract, scope);
    if (!['suspended', 'on_hold'].includes(contract.status)) {
      throw createContractError(`Cannot resume contract from status '${contract.status}'`, 409, 'INVALID_CONTRACT_TRANSITION');
    }
    transitionStatus(contract, 'active', { actor, reason, eventType: 'contract.resumed' });
    return { contract };
  }

  function cancelOrTerminateContract(contractId, { targetStatus = 'cancelled', reason = 'Cancelled', idempotencyKey = null, actor = 'admin', scope = null } = {}) {
    if (!['cancelled', 'terminated'].includes(targetStatus)) {
      throw createContractError('targetStatus must be cancelled or terminated', 400, 'INVALID_TARGET_STATUS');
    }
    const contract = store.contracts.get(contractId);
    if (!contract) throw createContractError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
    assertContractScope(contract, scope);

    if (contract.cancellationPolicy.reverseUnconsumed) {
      for (const accId of contract.entitlementAccountIds) {
        const acc = entitlementEngine.store.accounts.get(accId);
        if (!acc || acc.status === 'cancelled' || acc.status === 'expired') continue;
        const cancelQty = Math.max(1, acc.remainingQty + acc.reservedQty);
        if (acc.remainingQty + acc.reservedQty > 0) {
          entitlementEngine.cancelEntitlement({
            accountId: accId,
            qty: cancelQty,
            idempotencyKey: `contract:${targetStatus}:${contractId}:${accId}:${idempotencyKey || 'default'}`,
            customerId: contract.customerId,
            businessUnitId: contract.businessUnitId,
            cityId: contract.cityId,
            actor,
            reason,
            scope
          });
        }
      }
    }

    transitionStatus(contract, targetStatus, {
      actor,
      reason,
      eventType: `contract.${targetStatus}`,
      idempotencyKey: idempotencyKey ? `${targetStatus}:${idempotencyKey}` : null
    });
    return { contract };
  }

  function generateRenewalQuote(contractId, {
    currentPackageVersion = null,
    currentServiceVersion = null,
    addons = [],
    solarTiers = [],
    coupon = null,
    solarPolicy = { mode: 'single_slab', isAmc: false },
    taxPolicy = { ratePct: 0, mode: 'exclusive' },
    actor = 'admin',
    scope = null
  } = {}) {
    const contract = store.contracts.get(contractId);
    if (!contract) throw createContractError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
    assertContractScope(contract, scope);

    if (!['active', 'expired', 'renewal_pending'].includes(contract.status)) {
      throw createContractError(`Cannot generate renewal quote from status '${contract.status}'`, 409, 'INVALID_CONTRACT_STATE');
    }

    const pkg = currentPackageVersion || contract.packageVersionRef;
    const svc = currentServiceVersion || contract.serviceVersionRef;
    const renewalQuote = computeServerQuote({
      packageVersion: pkg,
      serviceVersion: svc,
      addons,
      solarTiers,
      cityId: contract.cityId,
      zoneId: contract.zoneId,
      vehicleSegment: contract.assetSnapshot.vehicleSegment,
      panelCount: contract.assetSnapshot.panelCount,
      coupon,
      solarPolicy: {
        ...solarPolicy,
        isAmc: contract.contractType === 'solar_amc' ? solarPolicy.isAmc !== false : !!solarPolicy.isAmc
      },
      taxPolicy
    });
    if (!renewalQuote) {
      throw createContractError('Current published catalogue version is required for renewal quote', 400, 'CATALOGUE_VERSION_REQUIRED');
    }

    // Never mutate contract.commercialSnapshot (historical snapshot remains immutable)
    contract.pendingRenewalOffer = Object.freeze({
      generatedAt: new Date().toISOString(),
      generatedBy: actor,
      packageVersionId: pkg ? pkg.id : null,
      packageVersionNumber: pkg ? pkg.versionNumber : null,
      serviceVersionId: svc ? svc.id : null,
      quote: renewalQuote
    });

    if (contract.status !== 'renewal_pending') {
      transitionStatus(contract, 'renewal_pending', {
        actor,
        reason: 'Renewal quote generated from current catalogue version',
        eventType: 'contract.renewal_quoted'
      });
    }
    return { contract, renewalQuote, preservedHistoricalSnapshot: contract.commercialSnapshot };
  }

  function renewContract(contractId, {
    currentPackageVersion = null,
    currentServiceVersion = null,
    addons = [],
    solarTiers = [],
    coupon = null,
    solarPolicy = { mode: 'single_slab', isAmc: false },
    taxPolicy = { ratePct: 0, mode: 'exclusive' },
    newStartDate = null,
    entitlementQuantityOverride = null,
    idempotencyKey = null,
    actor = 'admin',
    scope = null
  } = {}) {
    const oldContract = store.contracts.get(contractId);
    if (!oldContract) throw createContractError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
    assertContractScope(oldContract, scope);

    if (idempotencyKey) {
      const cached = checkIdempotencySync(`contract:renew:${contractId}:${idempotencyKey}`, { contractId, newStartDate });
      if (cached.hit) return cached.response;
    }

    if (store.renewalLocks.has(contractId)) {
      throw createContractError('Concurrent renewal in progress', 409, 'CONCURRENT_RENEWAL_CONFLICT');
    }
    if (oldContract.status === 'renewed' || oldContract.renewedToContractId) {
      throw createContractError('Contract has already been renewed; duplicate renewal rejected', 409, 'DUPLICATE_RENEWAL_REJECTED');
    }
    if (!['active', 'expired', 'renewal_pending'].includes(oldContract.status)) {
      throw createContractError(`Cannot renew contract from status '${oldContract.status}'`, 409, 'INVALID_CONTRACT_STATE');
    }

    store.renewalLocks.add(contractId);
    try {
      const pkg = currentPackageVersion || oldContract.packageVersionRef;
      const svc = currentServiceVersion || oldContract.serviceVersionRef;
      const resolvedStart = newStartDate || operationalCalendarService.addDaysIst(oldContract.endDate, 1);

      const created = createContract({
        contractType: oldContract.contractType,
        customer: {
          id: oldContract.customerId,
          business_unit_id: oldContract.businessUnitId,
          city_id: oldContract.cityId,
          zone_id: oldContract.zoneId
        },
        asset: {
          id: oldContract.assetId,
          customer_id: oldContract.customerId,
          vehicle_segment: oldContract.assetSnapshot.vehicleSegment,
          panel_count: oldContract.assetSnapshot.panelCount
        },
        assetType: oldContract.assetType,
        packageVersion: pkg,
        serviceVersion: svc,
        addons,
        solarTiers,
        solarPolicy,
        taxPolicy,
        coupon,
        startDate: resolvedStart,
        billingFrequency: oldContract.billingFrequency,
        serviceFrequency: oldContract.serviceFrequency,
        validityRules: oldContract.validityRules,
        renewalPolicy: oldContract.renewalPolicy,
        cancellationPolicy: oldContract.cancellationPolicy,
        assignedStaffId: oldContract.assignedStaffId,
        weeklyOffDays: oldContract.weeklyOffDays,
        actor,
        scope
      });

      const newContract = created.contract;
      newContract.parentContractId = oldContract.id;
      newContract.versionNumber = oldContract.versionNumber + 1;

      const activated = activateContract(newContract.id, {
        packageVersion: pkg || svc,
        entitlementQuantityOverride,
        idempotencyKey: idempotencyKey ? `renew-act:${idempotencyKey}` : `renew-act:${newContract.id}`,
        actor,
        scope
      });

      oldContract.renewedToContractId = newContract.id;
      transitionStatus(oldContract, 'renewed', {
        actor,
        reason: `Renewed to ${newContract.contractNumber}`,
        eventType: 'contract.renewed',
        metadata: { renewedToContractId: newContract.id, renewedToContractNumber: newContract.contractNumber }
      });

      const result = {
        previousContract: oldContract,
        renewedContract: activated.contract,
        purchaseSnapshot: activated.purchaseSnapshot,
        entitlementAccounts: activated.entitlementAccounts
      };
      if (idempotencyKey) {
        saveIdempotencySync(`contract:renew:${contractId}:${idempotencyKey}`, { contractId, newStartDate }, result);
      }
      return result;
    } finally {
      store.renewalLocks.delete(contractId);
    }
  }

  function amendContract(contractId, {
    amendmentType = 'upgrade',
    newPackageVersion = null,
    additionalAddons = [],
    newWeeklyOffDays = null,
    newPanelCount = null,
    reason = 'Contract amendment',
    idempotencyKey = null,
    actor = 'admin',
    scope = null
  } = {}) {
    const contract = store.contracts.get(contractId);
    if (!contract) throw createContractError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
    assertContractScope(contract, scope);

    if (!['active', 'suspended', 'on_hold', 'quoted'].includes(contract.status)) {
      throw createContractError(`Cannot amend contract in status '${contract.status}'`, 409, 'INVALID_CONTRACT_STATE');
    }

    if (idempotencyKey) {
      const cached = checkIdempotencySync(`contract:amend:${contractId}:${idempotencyKey}`, { contractId, amendmentType, reason });
      if (cached.hit) return cached.response;
    }

    const beforeSnapshot = contract.commercialSnapshot;
    let afterSnapshot = beforeSnapshot;
    let priceDelta = 0;

    if (['upgrade', 'downgrade', 'addon_attach'].includes(amendmentType)) {
      const pkg = newPackageVersion || contract.packageVersionRef;
      const svc = contract.serviceVersionRef;
      afterSnapshot = computeServerQuote({
        packageVersion: pkg,
        serviceVersion: svc,
        addons: additionalAddons,
        cityId: contract.cityId,
        zoneId: contract.zoneId,
        vehicleSegment: contract.assetSnapshot.vehicleSegment,
        panelCount: newPanelCount || contract.assetSnapshot.panelCount
      });
      if (newPackageVersion) {
        contract.packageVersionRef = newPackageVersion;
        contract.packageCode = newPackageVersion.entityCode;
        contract.catalogueVersionId = newPackageVersion.id;
        contract.catalogueVersionNumber = newPackageVersion.versionNumber;
      }
      priceDelta = Number(((afterSnapshot ? afterSnapshot.totalAmount : 0) - (beforeSnapshot ? beforeSnapshot.totalAmount : 0)).toFixed(2));
      contract.commercialSnapshot = afterSnapshot;
    }

    if (Array.isArray(newWeeklyOffDays)) {
      contract.weeklyOffDays = newWeeklyOffDays.map(Number);
    }

    const amendment = Object.freeze({
      id: crypto.randomUUID(),
      contractId: contract.id,
      amendmentType,
      beforeSnapshot,
      afterSnapshot,
      priceDelta,
      reason,
      amendedBy: actor,
      amendedAt: new Date().toISOString()
    });
    contract.amendments.push(amendment);
    contract.updatedBy = actor;
    contract.updatedAt = new Date().toISOString();

    recordAuditAndOutbox(contract, {
      eventType: 'contract.amended',
      fromStatus: contract.status,
      toStatus: contract.status,
      actor,
      reason,
      metadata: { amendmentId: amendment.id, amendmentType, priceDelta }
    });

    const result = { contract, amendment };
    if (idempotencyKey) {
      saveIdempotencySync(`contract:amend:${contractId}:${idempotencyKey}`, { contractId, amendmentType, reason }, result);
    }
    return result;
  }

  function expireElapsedContracts(asOfDate = operationalCalendarService.formatIstDate(), { actor = 'system_cron' } = {}) {
    const expired = [];
    for (const contract of store.contracts.values()) {
      if (['active', 'suspended', 'on_hold', 'renewal_pending'].includes(contract.status) && contract.endDate < asOfDate) {
        transitionStatus(contract, 'expired', {
          actor,
          reason: `Validity elapsed (endDate=${contract.endDate} < asOfDate=${asOfDate})`,
          eventType: 'contract.expired'
        });
        expired.push(contract);
      }
    }
    return expired;
  }

  function detectExpiringContracts(asOfDate = operationalCalendarService.formatIstDate()) {
    const reminders = [];
    for (const contract of store.contracts.values()) {
      if (contract.status !== 'active') continue;
      const remindFrom = operationalCalendarService.addDaysIst(contract.endDate, -Number(contract.renewalPolicy.autoRemindDaysBefore || 7));
      if (asOfDate >= remindFrom && asOfDate <= contract.endDate && contract.renewalReminderSentForEndDate !== contract.endDate) {
        contract.renewalReminderSentForEndDate = contract.endDate;
        recordAuditAndOutbox(contract, {
          eventType: 'contract.renewal_reminder',
          fromStatus: contract.status,
          toStatus: contract.status,
          actor: 'system_cron',
          reason: `Contract expiring on ${contract.endDate}`,
          idempotencyKey: `reminder:${contract.id}:${contract.endDate}`
        });
        reminders.push(contract);
      }
    }
    return reminders;
  }

  function reserveContractEntitlement(contractId, { accountId = null, qty = 1, idempotencyKey, workOccurrenceId = null, actor = 'system', scope = null, atDate = new Date() }) {
    const contract = store.contracts.get(contractId);
    if (!contract) throw createContractError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
    assertContractScope(contract, scope);
    if (contract.status !== 'active') {
      throw createContractError(`Contract is '${contract.status}'; cannot reserve entitlements`, 409, 'CONTRACT_NOT_ACTIVE');
    }
    const targetAccId = accountId || contract.entitlementAccountIds[0];
    if (!targetAccId) throw createContractError('No entitlement account linked to contract', 404, 'ENTITLEMENT_NOT_FOUND');
    return entitlementEngine.reserveCredit({
      accountId: targetAccId,
      qty,
      idempotencyKey,
      customerId: contract.customerId,
      businessUnitId: contract.businessUnitId,
      cityId: contract.cityId,
      workOccurrenceId,
      actor,
      scope,
      atDate
    });
  }

  function consumeContractEntitlement(contractId, { accountId = null, qty = 1, idempotencyKey, workOccurrenceId = null, actor = 'system', scope = null, atDate = new Date() }) {
    const contract = store.contracts.get(contractId);
    if (!contract) throw createContractError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
    assertContractScope(contract, scope);
    if (!['active', 'renewal_pending'].includes(contract.status)) {
      throw createContractError(`Contract is '${contract.status}'; cannot consume entitlements`, 409, 'CONTRACT_NOT_ACTIVE');
    }
    const targetAccId = accountId || contract.entitlementAccountIds[0];
    if (!targetAccId) throw createContractError('No entitlement account linked to contract', 404, 'ENTITLEMENT_NOT_FOUND');
    return entitlementEngine.consumeCredit({
      accountId: targetAccId,
      qty,
      idempotencyKey,
      customerId: contract.customerId,
      businessUnitId: contract.businessUnitId,
      cityId: contract.cityId,
      workOccurrenceId,
      actor,
      scope,
      atDate
    });
  }

  function reconcileContractEntitlements(contractId, { scope = null } = {}) {
    const contract = store.contracts.get(contractId);
    if (!contract) throw createContractError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
    assertContractScope(contract, scope);

    const anomalies = [];
    const accounts = contract.entitlementAccountIds
      .map((id) => entitlementEngine.store.accounts.get(id))
      .filter(Boolean);

    if (contract.status === 'active' && (!contract.purchaseSnapshotId || accounts.length === 0)) {
      anomalies.push({ code: 'MISSING_ENTITLEMENT_ISSUANCE', message: 'Active contract has no issued entitlement accounts' });
    }

    const expectedSaleRef = `contract:${contract.id}:v${contract.versionNumber}`;
    const matchingSnapshots = Array.from(entitlementEngine.store.snapshots.values()).filter((s) => s.saleReference === expectedSaleRef);
    if (matchingSnapshots.length > 1) {
      anomalies.push({ code: 'DUPLICATE_PURCHASE_SNAPSHOT', message: 'Multiple purchase snapshots found for contract version' });
    }

    for (const acc of accounts) {
      const expectedRemaining =
        Number(acc.purchasedQty || 0) +
        Number(acc.adjustedQty || 0) -
        Number(acc.reservedQty || 0) -
        Number(acc.consumedQty || 0) -
        Number(acc.expiredQty || 0) -
        Number(acc.refundedQty || 0);

      if (acc.remainingQty < 0 || expectedRemaining < 0) {
        anomalies.push({ code: 'NEGATIVE_ENTITLEMENT_BALANCE', accountId: acc.id, remainingQty: acc.remainingQty });
      }
      if (acc.remainingQty !== expectedRemaining) {
        anomalies.push({
          code: 'BALANCE_EQUATION_MISMATCH',
          accountId: acc.id,
          storedRemaining: acc.remainingQty,
          computedRemaining: expectedRemaining
        });
      }
      if (contract.status === 'cancelled' && acc.status === 'active') {
        anomalies.push({ code: 'CANCELLED_CONTRACT_ACTIVE_ENTITLEMENT', accountId: acc.id });
      }
    }

    return {
      contractId: contract.id,
      contractNumber: contract.contractNumber,
      consistent: anomalies.length === 0,
      anomalies,
      accounts
    };
  }

  function getContract(contractId, { scope = null } = {}) {
    const contract = store.contracts.get(contractId);
    if (!contract) throw createContractError('Contract not found', 404, 'CONTRACT_NOT_FOUND');
    assertContractScope(contract, scope);
    return contract;
  }

  function listContracts({ scope = null, status = null, contractType = null, customerId = null, cityId = null } = {}) {
    let items = Array.from(store.contracts.values());
    if (scope) {
      if (scope.role === 'customer') {
        items = items.filter((c) => scope.customerId && String(c.customerId) === String(scope.customerId));
      } else if (!scope.isSuperadmin) {
        items = items.filter((c) => {
          if (c.businessUnitId && !scope.businessUnitIds.has(String(c.businessUnitId))) return false;
          if (scope.role === 'city_manager' && c.cityId && !scope.cityIds.has(String(c.cityId))) return false;
          return true;
        });
      }
    }
    if (status) items = items.filter((c) => c.status === status);
    if (contractType) items = items.filter((c) => c.contractType === contractType);
    if (customerId) items = items.filter((c) => String(c.customerId) === String(customerId));
    if (cityId) items = items.filter((c) => String(c.cityId) === String(cityId));
    return items;
  }

  return {
    store,
    entitlementEngine,
    createContract,
    quoteContract,
    activateContract,
    suspendContract,
    holdContract,
    resumeContract,
    cancelContract: (id, opts) => cancelOrTerminateContract(id, { ...opts, targetStatus: 'cancelled' }),
    terminateContract: (id, opts) => cancelOrTerminateContract(id, { ...opts, targetStatus: 'terminated' }),
    generateRenewalQuote,
    renewContract,
    amendContract,
    expireElapsedContracts,
    detectExpiringContracts,
    reserveContractEntitlement,
    consumeContractEntitlement,
    reconcileContractEntitlements,
    getContract,
    listContracts,
    assertContractScope,
    recordAuditAndOutbox
  };
}

module.exports = {
  CONTRACT_STATUSES,
  ALLOWED_CONTRACT_TRANSITIONS,
  CONTRACT_TYPES,
  BILLING_FREQUENCIES,
  SERVICE_FREQUENCIES,
  createContractError,
  createInMemoryContractStore,
  createContractEngine
};

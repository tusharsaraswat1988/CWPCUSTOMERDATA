/**
 * Canonical CRM Separation Service (Packages C & D — DOM-A-01, DOM-A-02, DOM-A-03)
 *
 * Provides DDL-independent domain logic for:
 * - Lead stage state machine (DOM-A-02)
 * - Idempotent lead conversion with cross-BU/city guards (DOM-A-01)
 * - Duplicate customer detection & transactional customer merge (DOM-A-02)
 * - Multi-asset ownership & dependency-guarded deletion (DOM-A-03)
 */
const defaultDb = require('../db/index');
const defaultRepos = require('../db/repositories/index');
const orgScopeService = require('./orgScopeService');
const idempotencyService = require('./idempotencyService');
const outboxService = require('./outboxService');
const addressFoundationService = require('./addressFoundationService');
const {
  normalizeIndianMobile,
  isValidIndianMobile,
  isUniquePhoneViolation
} = require('../utils/phoneUtils');

const LEAD_STAGES = Object.freeze([
  'new',
  'contacted',
  'qualified',
  'quote_sent',
  'negotiating',
  'converted',
  'lost',
  'archived'
]);

const ALLOWED_LEAD_TRANSITIONS = Object.freeze({
  new: ['contacted', 'qualified', 'quote_sent', 'converted', 'lost', 'archived'],
  contacted: ['qualified', 'quote_sent', 'negotiating', 'converted', 'lost', 'archived'],
  qualified: ['quote_sent', 'negotiating', 'converted', 'lost', 'archived'],
  quote_sent: ['negotiating', 'converted', 'lost', 'archived'],
  negotiating: ['quote_sent', 'converted', 'lost', 'archived'],
  converted: [], // Terminal: cannot regress once converted
  lost: ['contacted', 'qualified', 'archived'],
  archived: []
});

function createDomainError(message, statusCode = 400, code = 'CRM_DOMAIN_ERROR', details = null) {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  if (details) err.details = details;
  return err;
}

function normalizeStage(stage) {
  const s = String(stage || 'new').trim().toLowerCase();
  if (s === 'open') return 'new';
  if (s === 'quoted') return 'quote_sent';
  if (s === 'followup' || s === 'follow_up') return 'negotiating';
  if (s === 'won') return 'converted';
  return s;
}

async function findLeadForUpdate(repos, leadId, client) {
  const customers = repos.customers;
  const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(leadId));
  let lead = !isUuid && typeof customers.findByCode === 'function'
    ? await customers.findByCode(leadId, client)
    : await customers.findById(leadId, client);
  if (!lead && !isUuid && typeof customers.findByCode !== 'function') return null;
  if (lead && typeof customers.findByIdForUpdate === 'function') {
    lead = await customers.findByIdForUpdate(lead.id, client);
  }
  return lead;
}

function validateLeadStageTransition(currentStage, nextStage) {
  const from = normalizeStage(currentStage);
  const to = normalizeStage(nextStage);

  if (!LEAD_STAGES.includes(from)) {
    throw createDomainError(`Invalid current lead stage: ${from}`, 400, 'INVALID_LEAD_STAGE');
  }
  if (!LEAD_STAGES.includes(to)) {
    throw createDomainError(`Invalid target lead stage: ${to}`, 400, 'INVALID_LEAD_STAGE');
  }
  if (from === to) {
    return { valid: true, from, to, noOp: true };
  }
  const allowed = ALLOWED_LEAD_TRANSITIONS[from] || [];
  if (!allowed.includes(to)) {
    throw createDomainError(
      `Lead stage transition from '${from}' to '${to}' is not permitted`,
      409,
      'INVALID_LEAD_STAGE_TRANSITION',
      { from, to, allowed }
    );
  }
  return { valid: true, from, to, noOp: false };
}

/**
 * Transitions a lead's stage with state-machine validation and audit logging.
 */
async function transitionLeadStage(leadId, nextStage, { actor = 'admin', reason = null, scope = null, deps = {} } = {}) {
  const db = deps.db || defaultDb;
  const repos = deps.repos || defaultRepos;

  return db.withTransaction(async (client) => {
    const lead = await findLeadForUpdate(repos, leadId, client);
    if (!lead) {
      throw createDomainError('Lead not found', 404, 'LEAD_NOT_FOUND');
    }
    if (scope) {
      if (lead.business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, lead.business_unit_id);
      if (lead.city_id) orgScopeService.assertCityAccess(scope, lead.city_id, lead.business_unit_id || null);
    }

    const currentStage = lead.lead_stage || (lead.is_lead ? 'new' : 'converted');
    const check = validateLeadStageTransition(currentStage, nextStage);
    if (check.noOp) {
      return { success: true, lead, stage: check.to, noOp: true };
    }

    const updated = await repos.customers.updateCustomer(lead.id, {
      leadStage: check.to,
      lead_stage: check.to
    }, client);

    await repos.auditLogs.logChange({
      entityType: 'lead',
      entityId: lead.id,
      action: 'stage_transition',
      changedBy: actor,
      beforeState: { leadStage: currentStage },
      afterState: { leadStage: check.to, reason: reason || null }
    }, client);

    return { success: true, lead: updated || lead, stage: check.to, noOp: false };
  });
}

/**
 * Idempotent Lead Conversion (DOM-A-01).
 * Prevents duplicate customer/asset creation on retries and enforces BU/city containment.
 */
async function convertLead(leadId, convertData = {}, {
  actor = 'admin',
  idempotencyKey = null,
  idempotencyStore = null,
  scope = null,
  deps = {}
} = {}) {
  const db = deps.db || defaultDb;
  const repos = deps.repos || defaultRepos;
  const store = idempotencyStore || idempotencyService.createInMemoryIdempotencyStore();

  const runConversion = async () => {
    let resolvedNormPhone = null;
    try {
      return await db.withTransaction(async (client) => {
        const lead = await findLeadForUpdate(repos, leadId, client);
        if (!lead) {
          throw createDomainError('Lead not found', 404, 'LEAD_NOT_FOUND');
        }

        if (scope) {
          if (lead.business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, lead.business_unit_id);
          if (lead.city_id) orgScopeService.assertCityAccess(scope, lead.city_id, lead.business_unit_id || null);
        }

        // Cross-BU / cross-city association guard
        if (convertData.businessUnitId && lead.business_unit_id && String(convertData.businessUnitId) !== String(lead.business_unit_id)) {
          throw createDomainError('Cannot convert lead into a different Business Unit', 403, 'CROSS_BU_CONVERSION_DENIED');
        }
        if (convertData.cityId && lead.city_id && String(convertData.cityId) !== String(lead.city_id)) {
          throw createDomainError('Cannot convert lead into a different City', 403, 'CROSS_CITY_CONVERSION_DENIED');
        }

        // Idempotent replay if lead was already converted
        if (!lead.is_lead && (lead.lead_stage === 'converted' || lead.converted_at)) {
          const locations = await repos.serviceLocations.findByCustomerId(lead.id, { client });
          const vehicles = await repos.vehicles.findByCustomerId(lead.id, { client });
          const solarInstallations = await repos.solarInstallations.findByCustomerId(lead.id, { client });
          return {
            success: true,
            idempotentReplay: true,
            customer: lead,
            locations,
            vehicles,
            solarInstallations
          };
        }

        const currentStage = lead.lead_stage || 'new';
        validateLeadStageTransition(currentStage, 'converted');

        const rawPhone = (convertData.phone || lead.phone || '').trim();
        if (!rawPhone) {
          throw createDomainError('Phone number is required to convert a lead to an active customer', 400, 'PHONE_REQUIRED');
        }
        if (!isValidIndianMobile(rawPhone)) {
          throw createDomainError('Please enter a valid 10-digit Indian mobile number (starting with 6, 7, 8, or 9).', 400, 'INVALID_INDIAN_MOBILE');
        }
        const phone = normalizeIndianMobile(rawPhone);
        resolvedNormPhone = phone;

        if (typeof repos.customers.findByPhone === 'function') {
          const existingByPhone = await repos.customers.findByPhone(phone, client, { includeDeleted: true });
          const conflict = (existingByPhone || []).find((c) => String(c.id) !== String(lead.id));
          if (conflict) {
            throw createDomainError(
              `This mobile number already belongs to another ${conflict.deleted_at ? 'archived ' : ''}${conflict.is_lead ? 'Lead' : 'Customer'} (${conflict.name || conflict.customer_code || conflict.id}).`,
              409,
              'DUPLICATE_CUSTOMER_PHONE'
            );
          }
        }

        const convertedCustomer = await repos.customers.convertLeadToCustomer(lead.id, { phone }, client);

        const editedName = (convertData.name || convertData.customerName || '').trim();
        const editedCategory = (convertData.interestedService || convertData.serviceCategory || '').trim();
        const customerPatch = {
          leadStage: 'converted',
          lead_stage: 'converted',
          notes: convertData.notes ? `${lead.notes ? `${lead.notes}\n` : ''}[Converted] ${String(convertData.notes).trim()}` : lead.notes
        };
        if (editedName) customerPatch.name = editedName;
        if (convertData.email !== undefined) customerPatch.email = convertData.email ? String(convertData.email).trim() : null;
        if (editedCategory) customerPatch.interestedService = editedCategory;

        const updatedCustomer = await repos.customers.updateCustomer(lead.id, customerPatch, client);

        // Ensure primary location exists or is updated from conversion review
        let locations = await repos.serviceLocations.findByCustomerId(lead.id, { client });
        const incomingLocs = Array.isArray(convertData.locations)
          ? convertData.locations.filter((l) => l && (
              l.addressText || l.address || l.houseUnitDetails || l.house_unit_details || l.locality || l.googleMapsUrl || l.google_maps_url
            ))
          : [];

        if (incomingLocs.length > 0) {
          const item = incomingLocs.find((l) => l.isPrimary || l.is_primary) || incomingLocs[0];
          const hasStructuredSignal = Boolean(
            item.addressVersion === 'v1' ||
            item.houseUnitDetails !== undefined || item.house_unit_details !== undefined ||
            item.locality !== undefined ||
            item.addressType !== undefined || item.address_type !== undefined
          );
          const hasLegacyText = Boolean((item.addressText || item.address || '').trim());
          const allowLegacyFallback = !hasStructuredSignal && hasLegacyText && item.addressVersion !== 'v1';
          const validation = addressFoundationService.validateStructuredAddress(
            { ...item, label: item.label || item.locationName || 'Home', isPrimary: true },
            { allowLegacyFallback }
          );
          if (!validation.valid) {
            throw createDomainError(validation.message || 'Invalid service address', 400, 'INVALID_ADDRESS');
          }
          const vData = validation.data;
          const locPayload = {
            label: vData.label,
            locationName: vData.locationName,
            addressType: vData.addressType,
            addressText: vData.addressText,
            houseUnitDetails: vData.houseUnitDetails,
            locality: vData.locality,
            buildingSociety: vData.buildingSociety,
            streetRoad: vData.streetRoad,
            landmark: vData.landmark,
            gateEntryInstructions: vData.gateEntryInstructions,
            addressNotes: vData.addressNotes,
            onsiteContactName: vData.onsiteContactName,
            onsiteContactMobile: vData.onsiteContactMobile,
            legacyAddressText: vData.legacyAddressText,
            needsAddressReview: vData.needsAddressReview,
            googleMapsUrl: vData.googleMapsUrl,
            latitude: vData.latitude,
            longitude: vData.longitude,
            locationSource: vData.locationSource,
            locationVerifiedAt: vData.locationVerifiedAt,
            parkingDetails: vData.parkingDetails,
            isPrimary: true,
          };
          const existingPrimary = (locations || []).find((l) => l.is_primary) || (locations || [])[0] || null;
          if (existingPrimary && typeof repos.serviceLocations.updateLocation === 'function') {
            const updatedLoc = await repos.serviceLocations.updateLocation(existingPrimary.id, locPayload, client);
            locations = updatedLoc ? [updatedLoc, ...(locations || []).slice(1)] : locations;
          } else {
            const createdLoc = await repos.serviceLocations.createLocation({
              customerId: lead.id,
              cityId: convertData.cityId || lead.city_id || null,
              zoneId: convertData.zoneId || lead.zone_id || null,
              isActive: true,
              ...locPayload,
            }, client);
            locations = createdLoc ? [createdLoc] : [];
          }
        } else if (!locations || locations.length === 0) {
          const createdLoc = await repos.serviceLocations.createLocation({
            customerId: lead.id,
            label: convertData.locationLabel || 'Home',
            addressText: (convertData.addressText || convertData.address || lead.address || 'Address Pending').trim(),
            cityId: convertData.cityId || lead.city_id || null,
            zoneId: convertData.zoneId || lead.zone_id || null,
            isPrimary: true
          }, client);
          locations = createdLoc ? [createdLoc] : [];
        }

        const primaryLocation = (locations || []).find((l) => l.is_primary) || (locations || [])[0] || null;
        let vehicles = await repos.vehicles.findByCustomerId(lead.id, { client });
        let solarInstallations = await repos.solarInstallations.findByCustomerId(lead.id, { client });

        const effectiveCat = editedCategory || lead.interested_service || '';
        const isBothConv = String(convertData.serviceChoice || '').toLowerCase() === 'both'
          || /both|car\s*(?:&|and|\+|\/)\s*solar/i.test(effectiveCat);
        const wantsSolarConv = isBothConv || /solar/i.test(effectiveCat);
        const wantsCarConv = isBothConv || !wantsSolarConv;
        const rawPanelCount = parseInt(convertData.panelCount || convertData.panel_count, 10);
        const rawKw = convertData.kwLoad ?? convertData.kw_load ?? convertData.capacityKw ?? convertData.capacity_kw;
        const parsedKw = (rawKw !== undefined && rawKw !== null && rawKw !== '' && Number(rawKw) > 0) ? Number(rawKw) : undefined;
        const rawVehicleText = (convertData.registrationNo || convertData.registration_no || convertData.vehicle || '').trim();

        if (wantsSolarConv && Number.isInteger(rawPanelCount) && rawPanelCount > 0 && primaryLocation) {
          if (solarInstallations.length === 0 && typeof repos.solarInstallations.createSolarInstallation === 'function') {
            const createdSolar = await repos.solarInstallations.createSolarInstallation({
              customerId: lead.id,
              locationId: primaryLocation.id,
              panelCount: rawPanelCount,
              ...(parsedKw !== undefined ? { kwLoad: parsedKw } : {}),
            }, client);
            if (createdSolar) solarInstallations = [createdSolar];
          } else if (solarInstallations.length > 0 && typeof repos.solarInstallations.updateSolarInstallation === 'function') {
            const updatedSolar = await repos.solarInstallations.updateSolarInstallation(solarInstallations[0].id, {
              panelCount: rawPanelCount,
              ...(parsedKw !== undefined ? { kwLoad: parsedKw } : {}),
            }, client);
            if (updatedSolar) solarInstallations = [updatedSolar, ...solarInstallations.slice(1)];
          }
        }
        if (wantsCarConv && rawVehicleText && primaryLocation && vehicles.length === 0 && typeof repos.vehicles.createVehicle === 'function') {
          const createdVeh = await repos.vehicles.createVehicle({
            customerId: lead.id,
            locationId: primaryLocation.id,
            registrationNo: rawVehicleText,
            seaterType: convertData.seaterType || convertData.seater_type || '5_seater',
          }, client);
          if (createdVeh) vehicles = [createdVeh];
        }

        await repos.auditLogs.logChange({
          entityType: 'lead',
          entityId: lead.id,
          action: 'convert',
          changedBy: actor,
          beforeState: { isLead: true, leadStage: currentStage, customerCode: lead.customer_code || null },
          afterState: {
            isLead: false,
            leadStage: 'converted',
            customerCode: convertedCustomer?.customer_code || null,
            originalLeadCode: convertedCustomer?.original_lead_code || lead.customer_code || null,
            idempotencyKey: idempotencyKey || null
          }
        }, client);

        const outboxRepo = deps.outboxRepo || repos.outbox || null;
        if (outboxRepo && typeof outboxRepo.enqueueEvent === 'function') {
          const ready = typeof outboxRepo.isOutboxTableReady === 'function'
            ? await outboxRepo.isOutboxTableReady(client)
            : true;
          if (ready) {
            const envelope = outboxService.buildOutboxEnvelope({
              aggregateType: 'lead',
              aggregateId: lead.id,
              eventType: 'crm.lead.converted',
              businessUnitId: lead.business_unit_id || convertData.businessUnitId || null,
              cityId: lead.city_id || convertData.cityId || null,
              idempotencyKey: idempotencyKey || null,
              payload: { customerId: lead.id, leadStage: 'converted' }
            });
            await outboxRepo.enqueueEvent(envelope, client);
          }
        }

        return {
          success: true,
          idempotentReplay: false,
          customer: updatedCustomer || convertedCustomer || lead,
          locations,
          vehicles,
          solarInstallations
        };
      });
    } catch (err) {
      if (resolvedNormPhone && isUniquePhoneViolation(err)) {
        let conflictMsg = 'This mobile number is already registered to another customer identity.';
        try {
          if (typeof repos.customers.findByPhone === 'function') {
            const rows = await repos.customers.findByPhone(resolvedNormPhone, null, { includeDeleted: true });
            const conflict = (rows || []).find((c) => String(c.id) !== String(leadId));
            if (conflict) {
              conflictMsg = `This mobile number already belongs to another ${conflict.deleted_at ? 'archived ' : ''}${conflict.is_lead ? 'Lead' : 'Customer'} (${conflict.name || conflict.customer_code || conflict.id}).`;
            }
          }
        } catch (_) {}
        throw createDomainError(conflictMsg, 409, 'DUPLICATE_CUSTOMER_PHONE');
      }
      throw err;
    }
  };

  if (idempotencyKey) {
    const wrapped = await idempotencyService.executeIdempotent({
      scope: `crm:convertLead:${leadId}`,
      key: idempotencyKey,
      payload: { leadId, ...convertData },
      store,
      handler: runConversion
    });
    return {
      ...wrapped.data,
      idempotentReplay: wrapped.replayed || !!wrapped.data.idempotentReplay
    };
  }

  return runConversion();
}

/**
 * Multi-Asset Deletion Guard for Vehicles (DOM-A-03).
 * Blocks deletion if bookings, route stops, daily jobs, service jobs, or payments depend on the vehicle.
 */
async function deleteVehicleGuarded(vehicleId, { customerId = null, scope = null, actor = 'admin', deps = {} } = {}) {
  const db = deps.db || defaultDb;
  const repos = deps.repos || defaultRepos;

  if (!vehicleId) {
    throw createDomainError('vehicleId is required', 400, 'VEHICLE_ID_REQUIRED');
  }

  return db.withTransaction(async (client) => {
    const vehicle = await repos.vehicles.findById(vehicleId, client);
    if (!vehicle) {
      throw createDomainError('Vehicle not found', 404, 'VEHICLE_NOT_FOUND');
    }
    if (customerId && String(vehicle.customer_id) !== String(customerId)) {
      throw createDomainError('Vehicle does not belong to specified customer', 403, 'ASSET_OWNERSHIP_MISMATCH');
    }
    if (scope) {
      const owner = await repos.customers.findById(vehicle.customer_id, client);
      if (owner && owner.business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, owner.business_unit_id);
      if (owner && owner.city_id) orgScopeService.assertCityAccess(scope, owner.city_id, owner.business_unit_id || null);
    }

    const depRes = await client.query(
      `SELECT
         (SELECT count(*)::int FROM public.bookings WHERE vehicle_id = $1 AND status <> 'cancelled') AS active_bookings,
         (SELECT count(*)::int FROM public.route_stops WHERE vehicle_id = $1 AND is_active = TRUE) AS active_route_stops,
         (SELECT count(*)::int FROM public.dcc_daily_jobs WHERE vehicle_id = $1) AS daily_jobs,
         (SELECT count(*)::int FROM public.service_jobs WHERE vehicle_id = $1 AND deleted_at IS NULL) AS service_jobs,
         (SELECT count(*)::int FROM public.payments p JOIN public.bookings b ON b.id = p.booking_id WHERE b.vehicle_id = $1) AS linked_payments`,
      [vehicle.id]
    );
    const depsCount = depRes.rows[0] || {};
    const totalDeps =
      Number(depsCount.active_bookings || 0) +
      Number(depsCount.active_route_stops || 0) +
      Number(depsCount.daily_jobs || 0) +
      Number(depsCount.service_jobs || 0) +
      Number(depsCount.linked_payments || 0);

    if (totalDeps > 0) {
      throw createDomainError(
        'Cannot delete vehicle with dependent bookings, route stops, work records, or payments',
        409,
        'ASSET_HAS_DEPENDENCIES',
        depsCount
      );
    }

    const deleted = await repos.vehicles.softDelete(vehicle.id, client);
    await repos.auditLogs.logChange({
      entityType: 'vehicle',
      entityId: vehicle.id,
      action: 'delete',
      changedBy: actor,
      beforeState: { customerId: vehicle.customer_id, registrationNo: vehicle.registration_no },
      afterState: { deleted: true }
    }, client);

    return { success: true, deleted };
  });
}

/**
 * Multi-Asset Deletion Guard for Solar Installations (DOM-A-03).
 * Blocks deletion if bookings, service jobs, or payments depend on the solar installation.
 */
async function deleteSolarInstallationGuarded(solarId, { customerId = null, scope = null, actor = 'admin', deps = {} } = {}) {
  const db = deps.db || defaultDb;
  const repos = deps.repos || defaultRepos;

  if (!solarId) {
    throw createDomainError('solarId is required', 400, 'SOLAR_ID_REQUIRED');
  }

  return db.withTransaction(async (client) => {
    const solar = await repos.solarInstallations.findById(solarId, client);
    if (!solar) {
      throw createDomainError('Solar installation not found', 404, 'SOLAR_NOT_FOUND');
    }
    if (customerId && String(solar.customer_id) !== String(customerId)) {
      throw createDomainError('Solar installation does not belong to specified customer', 403, 'ASSET_OWNERSHIP_MISMATCH');
    }
    if (scope) {
      const owner = await repos.customers.findById(solar.customer_id, client);
      if (owner && owner.business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, owner.business_unit_id);
      if (owner && owner.city_id) orgScopeService.assertCityAccess(scope, owner.city_id, owner.business_unit_id || null);
    }

    const depRes = await client.query(
      `SELECT
         (SELECT count(*)::int FROM public.bookings WHERE solar_installation_id = $1 AND status <> 'cancelled') AS active_bookings,
         (SELECT count(*)::int FROM public.service_jobs WHERE solar_installation_id = $1 AND deleted_at IS NULL) AS service_jobs,
         (SELECT count(*)::int FROM public.payments p JOIN public.bookings b ON b.id = p.booking_id WHERE b.solar_installation_id = $1) AS linked_payments`,
      [solar.id]
    );
    const depsCount = depRes.rows[0] || {};
    const totalDeps =
      Number(depsCount.active_bookings || 0) +
      Number(depsCount.service_jobs || 0) +
      Number(depsCount.linked_payments || 0);

    if (totalDeps > 0) {
      throw createDomainError(
        'Cannot delete solar installation with dependent bookings, service jobs, or payments',
        409,
        'ASSET_HAS_DEPENDENCIES',
        depsCount
      );
    }

    const deleted = await repos.solarInstallations.softDelete(solar.id, client);
    await repos.auditLogs.logChange({
      entityType: 'solar_installation',
      entityId: solar.id,
      action: 'delete',
      changedBy: actor,
      beforeState: { customerId: solar.customer_id, panelCount: solar.panel_count },
      afterState: { deleted: true }
    }, client);

    return { success: true, deleted };
  });
}

module.exports = {
  LEAD_STAGES,
  ALLOWED_LEAD_TRANSITIONS,
  validateLeadStageTransition,
  transitionLeadStage,
  convertLead,
  deleteVehicleGuarded,
  deleteSolarInstallationGuarded
};

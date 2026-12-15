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
  return String(stage || 'new').trim().toLowerCase();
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
    const lead = await repos.customers.findById(leadId, client);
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
    return db.withTransaction(async (client) => {
      let lead = await repos.customers.findById(leadId, client);
      if (!lead && typeof repos.customers.findByCode === 'function') {
        lead = await repos.customers.findByCode(leadId, client);
      }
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

      const phone = (convertData.phone || lead.phone || '').trim() || null;
      if (!phone) {
        throw createDomainError('Phone number is required to convert a lead to an active customer', 400, 'PHONE_REQUIRED');
      }

      const convertedCustomer = await repos.customers.convertLeadToCustomer(lead.id, { phone }, client);

      await repos.customers.updateCustomer(lead.id, {
        leadStage: 'converted',
        lead_stage: 'converted',
        notes: convertData.notes ? `${lead.notes ? `${lead.notes}\n` : ''}[Converted] ${String(convertData.notes).trim()}` : lead.notes
      }, client);

      // Ensure primary location exists without duplicating
      let locations = await repos.serviceLocations.findByCustomerId(lead.id, { client });
      if (!locations || locations.length === 0) {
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

      const vehicles = await repos.vehicles.findByCustomerId(lead.id, { client });
      const solarInstallations = await repos.solarInstallations.findByCustomerId(lead.id, { client });

      await repos.auditLogs.logChange({
        entityType: 'lead',
        entityId: lead.id,
        action: 'convert',
        changedBy: actor,
        beforeState: { isLead: true, leadStage: currentStage },
        afterState: { isLead: false, leadStage: 'converted', idempotencyKey: idempotencyKey || null }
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
        customer: convertedCustomer || lead,
        locations,
        vehicles,
        solarInstallations
      };
    });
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
 * Duplicate Customer Detection within same Business Unit / City.
 */
async function detectDuplicateCustomers({ phone = null, customerCode = null, businessUnitId = null, cityId = null } = {}, deps = {}) {
  const repos = deps.repos || defaultRepos;
  const matches = [];
  if (phone && typeof repos.customers.findByPhone === 'function') {
    const byPhone = await repos.customers.findByPhone(String(phone).trim());
    for (const row of byPhone || []) {
      if (businessUnitId && row.business_unit_id && String(row.business_unit_id) !== String(businessUnitId)) continue;
      if (cityId && row.city_id && String(row.city_id) !== String(cityId)) continue;
      matches.push(row);
    }
  }
  if (customerCode && typeof repos.customers.findByCode === 'function') {
    const byCode = await repos.customers.findByCode(String(customerCode).trim());
    if (byCode && !matches.some((m) => String(m.id) === String(byCode.id))) {
      matches.push(byCode);
    }
  }
  return matches;
}

/**
 * Transactional Customer Merge (DOM-A-02).
 * Enforces preconditions, same-BU/same-city isolation, asset reassignment, and full audit trail.
 */
async function mergeCustomers({
  sourceCustomerId,
  targetCustomerId,
  reason = 'Duplicate customer merge',
  actor = 'admin',
  scope = null,
  dryRun = false
} = {}, deps = {}) {
  const db = deps.db || defaultDb;
  const repos = deps.repos || defaultRepos;

  if (!sourceCustomerId || !targetCustomerId) {
    throw createDomainError('sourceCustomerId and targetCustomerId are required', 400, 'MERGE_IDS_REQUIRED');
  }
  if (String(sourceCustomerId) === String(targetCustomerId)) {
    throw createDomainError('Cannot merge a customer into itself', 400, 'SELF_MERGE_DENIED');
  }

  return db.withTransaction(async (client) => {
    const source = await repos.customers.findById(sourceCustomerId, client);
    const target = await repos.customers.findById(targetCustomerId, client);

    if (!source) throw createDomainError('Source customer not found', 404, 'SOURCE_CUSTOMER_NOT_FOUND');
    if (!target) throw createDomainError('Target customer not found', 404, 'TARGET_CUSTOMER_NOT_FOUND');

    if (scope) {
      orgScopeService.assertPermission(scope, 'crm.customer.merge', {
        businessUnitId: source.business_unit_id || null,
        cityId: source.city_id || null
      });
      if (source.business_unit_id) orgScopeService.assertBusinessUnitAccess(scope, source.business_unit_id);
      if (source.city_id) orgScopeService.assertCityAccess(scope, source.city_id, source.business_unit_id || null);
    }

    if (source.business_unit_id && target.business_unit_id && String(source.business_unit_id) !== String(target.business_unit_id)) {
      throw createDomainError('Cannot merge customers across different Business Units', 403, 'CROSS_BU_MERGE_DENIED');
    }
    if (source.city_id && target.city_id && String(source.city_id) !== String(target.city_id)) {
      throw createDomainError('Cannot merge customers across different Cities', 403, 'CROSS_CITY_MERGE_DENIED');
    }

    const locations = await repos.serviceLocations.findByCustomerId(source.id, { client });
    const vehicles = await repos.vehicles.findByCustomerId(source.id, { client });
    const solars = await repos.solarInstallations.findByCustomerId(source.id, { client });
    const bookings = await repos.bookings.findAll({ customerId: source.id, client });

    const summary = {
      sourceCustomerId: source.id,
      targetCustomerId: target.id,
      reassignedLocations: (locations || []).length,
      reassignedVehicles: (vehicles || []).length,
      reassignedSolarInstallations: (solars || []).length,
      reassignedBookings: (bookings || []).length
    };

    if (dryRun) {
      return { success: true, dryRun: true, summary };
    }

    await client.query(
      `UPDATE public.service_locations SET customer_id = $2, is_primary = FALSE, updated_at = CURRENT_TIMESTAMP WHERE customer_id = $1 AND deleted_at IS NULL`,
      [source.id, target.id]
    );
    await client.query(
      `UPDATE public.vehicles SET customer_id = $2, updated_at = CURRENT_TIMESTAMP WHERE customer_id = $1 AND deleted_at IS NULL`,
      [source.id, target.id]
    );
    await client.query(
      `UPDATE public.solar_installations SET customer_id = $2, updated_at = CURRENT_TIMESTAMP WHERE customer_id = $1 AND deleted_at IS NULL`,
      [source.id, target.id]
    );
    await client.query(
      `UPDATE public.bookings SET customer_id = $2, updated_at = CURRENT_TIMESTAMP WHERE customer_id = $1`,
      [source.id, target.id]
    );
    await client.query(
      `UPDATE public.service_jobs SET customer_id = $2, updated_at = CURRENT_TIMESTAMP WHERE customer_id = $1`,
      [source.id, target.id]
    );
    await client.query(
      `UPDATE public.payments SET customer_id = $2, updated_at = CURRENT_TIMESTAMP WHERE customer_id = $1`,
      [source.id, target.id]
    );
    const subReg = await client.query(`SELECT to_regclass('public.subscriptions') IS NOT NULL AS exists`).catch(() => ({ rows: [{ exists: false }] }));
    if (subReg.rows[0] && subReg.rows[0].exists) {
      await client.query(
        `UPDATE public.subscriptions SET customer_id = $2, updated_at = CURRENT_TIMESTAMP WHERE customer_id = $1`,
        [source.id, target.id]
      );
    }

    await repos.customers.softDelete(source.id, {
      deletedBy: actor,
      deletionReason: `Merged into ${target.id}: ${reason}`
    }, client);

    await repos.auditLogs.logChange({
      entityType: 'customer',
      entityId: target.id,
      action: 'merge',
      changedBy: actor,
      beforeState: {
        sourceCustomer: { id: source.id, code: source.customer_code, name: source.name },
        summary
      },
      afterState: {
        mergedIntoCustomerId: target.id,
        reason
      }
    }, client);

    const outboxRepo = deps.outboxRepo || repos.outbox || null;
    if (outboxRepo && typeof outboxRepo.enqueueEvent === 'function') {
      const ready = typeof outboxRepo.isOutboxTableReady === 'function'
        ? await outboxRepo.isOutboxTableReady(client)
        : true;
      if (ready) {
        const envelope = outboxService.buildOutboxEnvelope({
          aggregateType: 'customer',
          aggregateId: target.id,
          eventType: 'crm.customer.merged',
          businessUnitId: target.business_unit_id || null,
          cityId: target.city_id || null,
          payload: { sourceCustomerId: source.id, targetCustomerId: target.id, summary }
        });
        await outboxRepo.enqueueEvent(envelope, client);
      }
    }

    return { success: true, dryRun: false, summary };
  });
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
  detectDuplicateCustomers,
  mergeCustomers,
  deleteVehicleGuarded,
  deleteSolarInstallationGuarded
};

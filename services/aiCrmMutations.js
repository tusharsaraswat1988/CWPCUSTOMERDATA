'use strict';
const { isValidIndianMobile, normalizeIndianMobile } = require('../utils/phoneUtils');
const { actionDigest, equalDigest } = require('./aiApprovalPolicy');
const outboxService = require('./outboxService');

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const KINDS = Object.freeze({ 'crm.customers.update': 'customer', 'crm.leads.update': 'lead', 'crm.leads.convert': 'convert' });

function error(message) {
  throw Object.assign(Error(message), { code: 'AI_CRM_MUTATION_DENIED' });
}

function normalizeInput(kind, input) {
  if (!Object.hasOwn(KINDS, kind) || !input || Object.getPrototypeOf(input) !== Object.prototype || !UUID.test(input.customerId || '')) {
    error('Invalid target');
  }
  const mode = KINDS[kind];
  const allowed = mode === 'convert' ? ['customerId', 'phone'] : ['customerId', 'name', 'phone', 'email', 'notes', 'altPhone', ...(mode === 'lead' ? ['leadStage', 'leadSource', 'interestedService'] : [])];
  if (Object.keys(input).some((k) => !allowed.includes(k))) error('Unsupported field');
  const out = { customerId: input.customerId };
  for (const key of ['name', 'phone', 'email', 'notes', 'altPhone', 'leadStage', 'leadSource', 'interestedService']) {
    if (!Object.hasOwn(input, key) || input[key] === undefined) continue;
    if (typeof input[key] !== 'string') error('Invalid ' + key);
    const v = input[key].trim();
    if (key === 'name' && (!v || v.length > 120 || /[\u0000-\u001f]/.test(v))) error('Invalid name');
    if (key === 'phone' && !isValidIndianMobile(v)) error('Invalid phone');
    if (key === 'altPhone' && v && !isValidIndianMobile(v)) error('Invalid alternate phone');
    if (key === 'notes' && v.length > 5000) error('Notes too long');
    if (['leadSource', 'interestedService'].includes(key) && v.length > 120) error('Field too long');
    if (key === 'leadSource' && !['facebook', 'instagram', 'google', 'justdial'].includes(v)) error('Source requires additional attribution or is unsupported');
    if (key === 'leadStage' && (!require('./crmService').LEAD_STAGES.includes(v) || v === 'converted')) error('Use lead conversion to convert a lead');
    if (key === 'email' && (v.length > 254 || (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)))) error('Invalid email');
    out[key] = (key === 'phone' || key === 'altPhone') && v ? normalizeIndianMobile(v) : v;
  }
  if (mode !== 'convert' && Object.keys(out).length === 1) error('No changes specified');
  return out;
}

function snapshot(row) {
  return {
    id: row.id,
    code: row.customer_code,
    name: row.name,
    phone: row.phone || null,
    email: row.email || null,
    isLead: row.is_lead,
    isActive: row.is_active ?? null,
    stage: row.lead_stage || null,
    notes: row.notes || null,
    altPhone: row.alt_phone || null,
    leadSource: row.lead_source || null,
    interestedService: row.interested_service || null,
    updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at)
  };
}

async function scopedTarget(c, unit, id) {
  const result = await c.query('SELECT id,customer_code,name,phone,email,is_lead,is_active,lead_stage,notes,alt_phone,lead_source,interested_service,updated_at FROM public.customers WHERE id=$1 AND business_unit_id=$2 AND deleted_at IS NULL FOR UPDATE', [id, unit]);
  if (result.rows.length !== 1) error('Record unavailable');
  return snapshot(result.rows[0]);
}

function build(kind, unit, input, before) {
  const data = normalizeInput(kind, input);
  const mode = KINDS[kind];
  if (!UUID.test(unit || '') || before.id !== data.customerId || before.isLead !== (mode !== 'customer')) error('Record type mismatch');
  const changes = [
    { label: 'Customer / lead code', value: before.code },
    { label: 'Existing name', value: before.name },
    { label: 'Business unit ID', value: unit },
    { label: 'Record status', value: before.isActive === false ? 'Inactive' : before.isActive === true ? 'Active' : 'Not specified' }
  ];
  if (mode === 'convert') {
    const phone = data.phone || before.phone;
    if (!isValidIndianMobile(phone)) error('Valid phone required for conversion');
    require('./crmService').validateLeadStageTransition(before.stage || 'new', 'converted');
    changes.push({ label: 'Record type', value: 'Lead → Customer' }, { label: 'Mobile', value: normalizeIndianMobile(phone) }, { label: 'Assets and locations', value: 'Existing records retained; no booking or payment created' });
  } else {
    if (data.leadStage) require('./crmService').validateLeadStageTransition(before.stage || 'new', data.leadStage);
    for (const key of ['name', 'phone', 'email', 'notes', 'altPhone', 'leadStage', 'leadSource', 'interestedService']) {
      if (Object.hasOwn(data, key)) changes.push({ label: key, value: ((key === 'leadStage' ? before.stage : before[key]) || 'Not set') + ' → ' + (data[key] || 'Clear') });
    }
  }
  return { kind, businessUnitId: unit, target: data, before, review: { summary: mode === 'convert' ? 'Convert existing lead to customer' : 'Update existing ' + mode + ' profile', changes } };
}

async function prepare(c, kind, unit, input) {
  const data = normalizeInput(kind, input);
  return build(kind, unit, data, await scopedTarget(c, unit, data.customerId));
}

function verify(action, kind, unit, digest) {
  if (!action || !action.before || !equalDigest(actionDigest(action), digest) || !equalDigest(actionDigest(build(kind, unit, action.target, action.before)), digest)) {
    error('Invalid action');
  }
}

async function apply(c, action, ownerId, deps = {}) {
  const repos = deps.repos || require('../db/repositories');
  const current = await scopedTarget(c, action.businessUnitId, action.target.customerId);
  if (!equalDigest(actionDigest(current), actionDigest(action.before))) error('Record changed since proposal; prepare a new action');
  const mode = KINDS[action.kind];
  const data = action.target;
  const phone = data.phone || (mode === 'convert' ? current.phone : null);
  if (phone) {
    await c.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', ['cwp:crm-phone:' + phone]);
    const matches = await repos.customers.findByPhone(phone, c, { includeDeleted: true });
    if (matches.some((x) => String(x.id) !== String(current.id))) error('Mobile already belongs to another record');
  }
  let row;
  if (mode === 'convert') {
    require('./crmService').validateLeadStageTransition(current.stage || 'new', 'converted');
    // Canonical master conversion retains ID, assets and locations, and allocates customer code.
    row = await repos.customers.convertLeadToCustomer(current.id, { phone }, c);
  } else {
    const patch = {};
    for (const key of ['name', 'phone', 'email', 'notes', 'altPhone', 'leadStage', 'leadSource', 'interestedService']) if (Object.hasOwn(data, key)) patch[key] = data[key];
    if (patch.leadSource) {
      patch.referrerCustomerId = null;
      patch.referrerNameSnapshot = null;
      patch.otherSourceName = null;
    }
    // Avoid leaving a stale transliterated name.
    if (patch.name) patch.nameHi = patch.name;
    row = await repos.customers.updateCustomer(current.id, patch, c);
  }
  if (!row || !row.customer_code) error('CRM mutation failed');
  await repos.auditLogs.logChange({
    entityType: 'customer',
    entityId: current.id,
    action: mode === 'convert' ? 'convert_lead' : 'update',
    changedBy: 'AI owner ' + ownerId,
    beforeState: current,
    afterState: snapshot(row)
  }, c);

  if (mode === 'convert' && repos.outbox && typeof repos.outbox.enqueueEvent === 'function') {
    const ready = typeof repos.outbox.isOutboxTableReady === 'function'
      ? await repos.outbox.isOutboxTableReady(c)
      : true;
    if (ready) {
      const envelope = outboxService.buildOutboxEnvelope({
        aggregateType: 'lead',
        aggregateId: current.id,
        eventType: 'crm.lead.converted',
        businessUnitId: action.businessUnitId || null,
        payload: { customerId: row.id, customerCode: row.customer_code, leadStage: 'converted' }
      });
      await repos.outbox.enqueueEvent(envelope, c);
    }
  }

  return { customerId: row.id, customerCode: row.customer_code, isLead: row.is_lead,
    isActive: row.is_active ?? null, action: action.kind };
}

module.exports = { KINDS, normalizeInput, snapshot, build, prepare, verify, apply };

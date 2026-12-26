'use strict';

const ALLOWED = new Set([
  'crm.leads.create',
  'crm.customers.read',
  'crm.customers.create',
  'crm.customers.update',
  'crm.leads.update',
  'crm.leads.convert',
  'ops.staff.assign',
  'finance.dues.view',
  'finance.payment.record',
  'other'
]);
const DEPARTMENTS = { crm: 'CRM', ops: 'Operations', finance: 'Finance', other: 'General' };
const names = {
  'crm.leads.create': 'Add a lead using AI',
  'crm.customers.read': 'Find customer details using AI',
  'crm.customers.create': 'Create customer profile using AI',
  'crm.customers.update': 'Update customer details using AI',
  'crm.leads.update': 'Update lead details using AI',
  'crm.leads.convert': 'Convert lead to customer using AI',
  'ops.staff.assign': 'Assign cleaning jobs using AI',
  'finance.dues.view': 'Read customer dues using AI',
  'finance.payment.record': 'Record a customer payment using AI',
  other: 'Requested AI business capability'
};

const VALID_STATUSES = new Set([
  'identified',
  'under_review',
  'approved',
  'planned',
  'in_development',
  'testing',
  'deployed',
  'verified_resolved',
  'rejected'
]);
const VALID_PRIORITIES = new Set(['critical', 'high', 'medium', 'low']);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function normalize(value) {
  const v = String(value || '').trim().replace(/\s+/g, ' ');
  if (v.length < 12 || v.length > 500) throw Error('Describe the requested business action in 12-500 characters');
  return v;
}

function normalizeObjective(value) {
  const v = String(value || '').trim().replace(/\s+/g, ' ');
  if (!v) return null;
  if (v.length > 200) throw Error('Business objective must be at most 200 characters');
  return v;
}

async function recordOwnerGap(db, { ownerId, businessUnitId, capability, description, businessObjective, priority }) {
  if (!ALLOWED.has(capability)) throw Error('Unknown capability');
  const scenario = normalize(description);
  const objective = normalizeObjective(businessObjective) || scenario;
  const normalizedPriority = priority && VALID_PRIORITIES.has(String(priority).trim().toLowerCase())
    ? String(priority).trim().toLowerCase()
    : 'medium';

  return db.withTransaction(async (c) => {
    const owner = await c.query("SELECT id FROM public.admin_users WHERE id=$1 AND is_active AND role='superadmin' FOR UPDATE", [ownerId]);
    if (owner.rows.length !== 1) throw Error('Owner unavailable');
    const unit = await c.query('SELECT id FROM public.business_units WHERE id=$1', [businessUnitId]);
    if (unit.rows.length !== 1) throw Error('Business unit unavailable');
    const category = capability.split('.')[0];
    const name = capability === 'other' ? scenario.slice(0, 220) : names[capability];
    const department = DEPARTMENTS[category] || 'General';
    const found = await c.query(
      `SELECT id FROM public.business_capability_gaps
       WHERE business_unit_id=$1 AND status NOT IN ('verified_resolved','rejected')
         AND (($3 = 'other' AND (lower(business_title)=lower($2) OR business_title='Requested AI business capability')
              AND lower(regexp_replace(trim(example_scenario), '\\s+', ' ', 'g')) = lower($4))
           OR ($3 <> 'other' AND business_title=$2))
       ORDER BY created_at LIMIT 1 FOR UPDATE`,
      [businessUnitId, name, capability, scenario]
    );
    let gapId = found.rows[0]?.id;
    if (gapId) {
      await c.query('UPDATE public.business_capability_gaps SET occurrence_count=occurrence_count+1,updated_at=clock_timestamp() WHERE id=$1', [gapId]);
    } else {
      const created = await c.query(
        `INSERT INTO public.business_capability_gaps(business_title,department,business_objective,current_limitation,expected_outcome,example_scenario,priority,business_unit_id,occurrence_count)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8,1) RETURNING id`,
        [
          name,
          department,
          objective,
          'AI connector has no verified executable adapter for this business action',
          'Implement a validated, audited business workflow with owner-controlled permissions',
          scenario,
          normalizedPriority,
          businessUnitId
        ]
      );
      gapId = created.rows[0].id;
    }
    await c.query(
      "INSERT INTO public.business_gap_incidents(gap_id,business_unit_id,incident_summary,original_intent_summary,failure_classification,source_provider) VALUES($1,$2,$3,$4,'capability_missing','openai_chatgpt')",
      [gapId, businessUnitId, name, scenario]
    );
    return { recorded: true, requirementId: gapId, businessTitle: name };
  });
}

async function updateGapStatus(db, { ownerId, requirementId, status, priority }) {
  if (!UUID.test(ownerId || '') || !UUID.test(requirementId || '')) throw Error('Invalid identity');
  const nextStatus = status !== undefined ? String(status).trim().toLowerCase() : null;
  const nextPriority = priority !== undefined ? String(priority).trim().toLowerCase() : null;
  if (nextStatus && !VALID_STATUSES.has(nextStatus)) throw Error('Invalid status');
  if (nextPriority && !VALID_PRIORITIES.has(nextPriority)) throw Error('Invalid priority');
  if (!nextStatus && !nextPriority) throw Error('Status or priority required');

  return db.withTransaction(async (c) => {
    const owner = await c.query("SELECT id FROM public.admin_users WHERE id=$1 AND is_active AND role='superadmin' FOR UPDATE", [ownerId]);
    if (owner.rows.length !== 1) throw Error('Owner unavailable');
    const r = await c.query(
      `UPDATE public.business_capability_gaps
       SET status = COALESCE($2, status),
           priority = COALESCE($3, priority),
           updated_at = clock_timestamp()
       WHERE id = $1
       RETURNING id, business_title, department, business_objective, priority, status, occurrence_count, business_unit_id, updated_at`,
      [requirementId, nextStatus, nextPriority]
    );
    if (r.rows.length !== 1) throw Error('Feature request not found');
    return r.rows[0];
  });
}

async function listGapIncidents(db, requirementId) {
  if (!UUID.test(requirementId || '')) throw Error('Invalid requirement ID');
  const r = await db.query(
    `SELECT i.id, i.gap_id, i.operation_id, i.business_unit_id, b.name AS business_unit,
            i.incident_summary, i.original_intent_summary, i.failure_classification,
            i.source_provider, i.occurred_at, i.recorded_at
     FROM public.business_gap_incidents i
     LEFT JOIN public.business_units b ON b.id = i.business_unit_id
     WHERE i.gap_id = $1
     ORDER BY i.occurred_at DESC, i.id DESC
     LIMIT 100`,
    [requirementId]
  );
  return { incidents: r.rows };
}

module.exports = { recordOwnerGap, updateGapStatus, listGapIncidents, ALLOWED, VALID_STATUSES, VALID_PRIORITIES, normalize };

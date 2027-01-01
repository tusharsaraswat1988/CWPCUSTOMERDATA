'use strict';

/**
 * Canonical server-side Risk Classification Engine for CWP MCP & AI Governance.
 *
 * Risk is ALWAYS derived server-side from validated capability, entity,
 * field-level diff, side effects, and business context. Client-supplied risk
 * labels or conversational claims are NEVER trusted.
 *
 * Tiers:
 *   R0 — Read-only (no mutation)
 *   R1 — Low-risk operational mutation (conservative append-only notes allowlist)
 *   R2 — Identity & business-record changes (action-specific approval)
 *   R3 — Sensitive financial, lifecycle, communication & operational changes
 *   R4 — Prohibited MCP actions (always rejected at the MCP boundary)
 */

const RISK_TIERS = Object.freeze({
  R0: 'R0',
  R1: 'R1',
  R2: 'R2',
  R3: 'R3',
  R4: 'R4',
});

// Mapping from canonical risk tier to legacy ai_operation_requests.risk_level CHECK constraint
const DB_RISK_LEVEL = Object.freeze({
  R0: 'low',
  R1: 'low',
  R2: 'medium',
  R3: 'high',
  R4: 'critical',
});

const POLICY_VERSION = 'cwp-risk-policy-v1';

const READ_ONLY_CAPABILITIES = new Set([
  'crm.records.count',
  'crm.leads.count',
  'crm.customers.active.count',
  'crm.customers.search',
  'crm.customers.detail',
  'crm.leads.pipeline',
  'ops.bookings.count',
  'ops.bookings.active.count',
  'ops.jobs.count',
  'ops.jobs.today.count',
  'ops.jobs.today.summary',
  'ops.staff.count',
  // BI semantic scopes
  'bi.crm.read',
  'bi.ops.read',
  'bi.finance.read',
  'bi.workforce.read',
  'bi.contracts.read',
  'bi.comms.read',
  'bi.solar.read',
  'bi.payroll.read',
  'bi.evidence.read',
  'bi.catalog.read',
  'cwp_connected_profile',
]);

// R4 — Unconditionally prohibited capabilities / intents via MCP
const PROHIBITED_CAPABILITIES = new Set([
  'crm.customers.delete',
  'crm.customers.hard_delete',
  'crm.customers.purge',
  'crm.leads.delete',
  'crm.leads.hard_delete',
  'db.sql.execute',
  'db.query.raw',
  'db.admin',
  'db.schema.modify',
  'db.migrate',
  'security.credentials.extract',
  'security.credentials.replace',
  'security.passkey.replace',
  'security.controls.disable',
  'security.lockdown.disable',
  'security.policy.modify',
  'audit.logs.delete',
  'audit.events.delete',
  'system.shell.execute',
  'infra.deploy',
  'infra.config.modify',
]);

// Tool names or intent patterns that indicate prohibited R4 operations
const PROHIBITED_TOOL_PATTERNS = [
  /delete.*customer/i,
  /hard.?delete/i,
  /purge/i,
  /drop.?table/i,
  /truncate/i,
  /raw.?sql/i,
  /exec.?sql/i,
  /shell|bash|powershell|cmd/i,
  /extract.*(token|key|secret|credential|pin|hash)/i,
  /disable.*(security|lockdown|auth|passkey|policy)/i,
  /delete.*(audit|log|history)/i,
  /replace.*(credential|passkey)/i,
  /deploy|railway|infra/i,
];

// Sensitive fields that escalate crm.customers.update / crm.leads.update to R2 or R3
const IDENTITY_CONTACT_FIELDS = new Set([
  'name',
  'phone',
  'altPhone',
  'email',
  'leadSource',
  'leadStage',
  'interestedService',
]);

const SENSITIVE_LIFECYCLE_FIELDS = new Set([
  'isActive',
  'deletedAt',
  'mergedAt',
  'role',
  'businessUnitId',
]);

function isPlainObject(v) {
  return Boolean(v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype);
}

/**
 * Checks whether a proposed notes update is strictly append-only (never overwrites or clears existing notes).
 */
function isAppendOnlyNotesUpdate(action) {
  if (!action || !['crm.customers.update', 'crm.leads.update'].includes(action.kind)) return false;
  if (!isPlainObject(action.target) || !isPlainObject(action.before)) return false;
  if (action.before.isActive !== true) return false;

  const targetKeys = Object.keys(action.target).filter((k) => k !== 'customerId');
  if (targetKeys.length !== 1 || targetKeys[0] !== 'notes') return false;

  const nextNotes = action.target.notes;
  if (typeof nextNotes !== 'string') return false;
  if (nextNotes.trim().length === 0 || nextNotes.length > 5000) return false;

  const prevNotes = action.before.notes;
  if (prevNotes === null || prevNotes === undefined || prevNotes === '') {
    return true;
  }
  if (typeof prevNotes !== 'string') return false;
  // Must strictly start with previous notes + newline and add non-empty content
  if (!nextNotes.startsWith(prevNotes + '\n')) return false;
  return nextNotes.slice(prevNotes.length + 1).trim().length > 0;
}

/**
 * Classifies an MCP capability or validated action envelope into R0–R4.
 * Never reads client-supplied `risk`, `riskLevel`, `trusted`, or `approved` fields.
 *
 * @param {object} params
 * @param {string} params.capability - Canonical capability key or tool name
 * @param {object} [params.action] - Validated server-constructed action payload
 * @param {string} [params.toolName] - Raw MCP tool name if checked at gateway boundary
 * @returns {{
 *   tier: 'R0'|'R1'|'R2'|'R3'|'R4',
 *   dbRiskLevel: 'low'|'medium'|'high'|'critical',
 *   policyVersion: string,
 *   prohibited: boolean,
 *   requiresMutationAuth: boolean,
 *   trustedSessionEligible: boolean,
 *   requiresActionSpecificApproval: boolean,
 *   batchEligible: boolean,
 *   reversible: boolean,
 *   reason: string,
 *   materialSideEffects: string[]
 * }}
 */
function classifyAction({ capability, action = null, toolName = null } = {}) {
  const cap = typeof capability === 'string' ? capability.trim() : '';
  const tool = typeof toolName === 'string' ? toolName.trim() : '';

  // 1. Check R4 prohibited capabilities and tool patterns first (fail-closed)
  if (
    PROHIBITED_CAPABILITIES.has(cap) ||
    (tool && PROHIBITED_TOOL_PATTERNS.some((re) => re.test(tool))) ||
    (cap && PROHIBITED_TOOL_PATTERNS.some((re) => re.test(cap)))
  ) {
    return {
      tier: RISK_TIERS.R4,
      dbRiskLevel: DB_RISK_LEVEL.R4,
      policyVersion: POLICY_VERSION,
      prohibited: true,
      requiresMutationAuth: true,
      trustedSessionEligible: false,
      requiresActionSpecificApproval: true,
      batchEligible: false,
      reversible: false,
      reason: 'This operation is strictly prohibited over MCP and cannot be executed by AI agents.',
      materialSideEffects: ['Prohibited operation blocked at authorization boundary'],
    };
  }

  // 2. Check R0 read-only capabilities
  if (READ_ONLY_CAPABILITIES.has(cap) || cap.startsWith('bi.')) {
    return {
      tier: RISK_TIERS.R0,
      dbRiskLevel: DB_RISK_LEVEL.R0,
      policyVersion: POLICY_VERSION,
      prohibited: false,
      requiresMutationAuth: false,
      trustedSessionEligible: false,
      requiresActionSpecificApproval: false,
      batchEligible: false,
      reversible: true,
      reason: 'Read-only scoped query; no business record mutation.',
      materialSideEffects: [],
    };
  }

  // 3. R3 — Communications / Financial / Lifecycle / Archival / Config
  if (cap === 'comm.whatsapp.dispatch') {
    return {
      tier: RISK_TIERS.R3,
      dbRiskLevel: DB_RISK_LEVEL.R3,
      policyVersion: POLICY_VERSION,
      prohibited: false,
      requiresMutationAuth: true,
      trustedSessionEligible: false,
      requiresActionSpecificApproval: true,
      batchEligible: false,
      reversible: false,
      reason: 'External customer messaging requires fresh independent owner approval.',
      materialSideEffects: ['Queues outbound WhatsApp messages to customers (cannot be recalled once sent)'],
    };
  }

  if (
    cap.startsWith('finance.') ||
    cap.startsWith('billing.') ||
    cap.startsWith('payroll.') ||
    cap.startsWith('contract.') && cap.includes('cancel') ||
    cap.includes('.deactivate') ||
    cap.includes('.archive') ||
    cap.includes('.refund') ||
    cap.includes('.reverse') ||
    cap.includes('.terminate') ||
    cap.includes('.compensation')
  ) {
    return {
      tier: RISK_TIERS.R3,
      dbRiskLevel: DB_RISK_LEVEL.R3,
      policyVersion: POLICY_VERSION,
      prohibited: false,
      requiresMutationAuth: true,
      trustedSessionEligible: false,
      requiresActionSpecificApproval: true,
      batchEligible: false,
      reversible: false,
      reason: 'Sensitive financial, lifecycle, or operational change requires fresh independent owner authorization.',
      materialSideEffects: ['Impacts financial ledger, billing status, or customer operational lifecycle'],
    };
  }

  // 4. CRM updates — inspect exact validated field-level diff!
  if (cap === 'crm.customers.update' || cap === 'crm.leads.update') {
    const target = action && isPlainObject(action.target) ? action.target : null;
    if (!target) {
      return {
        tier: RISK_TIERS.R2,
        dbRiskLevel: DB_RISK_LEVEL.R2,
        policyVersion: POLICY_VERSION,
        prohibited: false,
        requiresMutationAuth: true,
        trustedSessionEligible: false,
        requiresActionSpecificApproval: true,
        batchEligible: true,
        reversible: true,
        reason: 'CRM update requires validated action envelope before risk downgrade.',
        materialSideEffects: ['Modifies an existing CRM record'],
      };
    }

    const keys = Object.keys(target).filter((k) => k !== 'customerId');

    // Lifecycle / sensitive field mixed in -> R3
    if (keys.some((k) => SENSITIVE_LIFECYCLE_FIELDS.has(k))) {
      return {
        tier: RISK_TIERS.R3,
        dbRiskLevel: DB_RISK_LEVEL.R3,
        policyVersion: POLICY_VERSION,
        prohibited: false,
        requiresMutationAuth: true,
        trustedSessionEligible: false,
        requiresActionSpecificApproval: true,
        batchEligible: false,
        reversible: false,
        reason: 'Lifecycle or business-unit field changes require fresh independent owner authorization.',
        materialSideEffects: ['Changes active/lifecycle or scoping attributes of the record'],
      };
    }

    // Strict R1: append-only notes on an active record, <= 500 chars total per trusted session policy
    if (isAppendOnlyNotesUpdate(action) && action.target.notes.length <= 500) {
      return {
        tier: RISK_TIERS.R1,
        dbRiskLevel: DB_RISK_LEVEL.R1,
        policyVersion: POLICY_VERSION,
        prohibited: false,
        requiresMutationAuth: true,
        trustedSessionEligible: true,
        requiresActionSpecificApproval: false,
        batchEligible: true,
        reversible: true,
        reason: 'Low-risk append-only general note on an active CRM record.',
        materialSideEffects: ['Appends a text note to the existing CRM record without overwriting prior notes'],
      };
    }

    // Identity / contact / overwrite-notes changes -> R2
    const hasIdentityChange = keys.some((k) => IDENTITY_CONTACT_FIELDS.has(k));
    const sideEffects = [];
    if (keys.includes('phone') || keys.includes('altPhone')) sideEffects.push('Changes customer contact phone number');
    if (keys.includes('name')) sideEffects.push('Changes customer display name and transliterated name');
    if (keys.includes('email')) sideEffects.push('Changes customer email address');
    if (keys.includes('notes')) sideEffects.push('Replaces or modifies existing notes');
    if (keys.includes('leadStage')) sideEffects.push('Updates lead pipeline stage');
    if (keys.includes('leadSource')) sideEffects.push('Updates lead attribution source (clears referrer metadata)');
    if (sideEffects.length === 0) sideEffects.push('Modifies CRM profile fields');

    return {
      tier: RISK_TIERS.R2,
      dbRiskLevel: DB_RISK_LEVEL.R2,
      policyVersion: POLICY_VERSION,
      prohibited: false,
      requiresMutationAuth: true,
      trustedSessionEligible: false,
      requiresActionSpecificApproval: true,
      batchEligible: !hasIdentityChange ? true : keys.every((k) => ['notes', 'interestedService', 'leadStage'].includes(k)),
      reversible: true,
      reason: hasIdentityChange
        ? 'Identity, contact, or pipeline changes require independent owner approval.'
        : 'Notes replacement or long note exceeds trusted-session allowlist and requires independent owner approval.',
      materialSideEffects: sideEffects,
    };
  }

  // 5. R2 — Record creation and lead conversion
  if (cap === 'crm.customers.create' || cap === 'crm.leads.create') {
    return {
      tier: RISK_TIERS.R2,
      dbRiskLevel: DB_RISK_LEVEL.R2,
      policyVersion: POLICY_VERSION,
      prohibited: false,
      requiresMutationAuth: true,
      trustedSessionEligible: false,
      requiresActionSpecificApproval: true,
      batchEligible: true,
      reversible: true,
      reason: 'Creating a new CRM record requires independent owner approval to prevent duplicates and identity errors.',
      materialSideEffects: [
        cap === 'crm.leads.create' ? 'Creates a new lead record in the CRM' : 'Creates a new customer record in the CRM',
      ],
    };
  }

  if (cap === 'crm.leads.convert') {
    return {
      tier: RISK_TIERS.R2,
      dbRiskLevel: DB_RISK_LEVEL.R2,
      policyVersion: POLICY_VERSION,
      prohibited: false,
      requiresMutationAuth: true,
      trustedSessionEligible: false,
      requiresActionSpecificApproval: true,
      batchEligible: false,
      reversible: false,
      reason: 'Converting a lead allocates a permanent customer code and requires independent owner approval.',
      materialSideEffects: ['Converts lead to customer and allocates a permanent customer code'],
    };
  }

  // 6. Unknown / unclassified capability -> fail-closed as R4 prohibited for execution
  return {
    tier: RISK_TIERS.R4,
    dbRiskLevel: DB_RISK_LEVEL.R4,
    policyVersion: POLICY_VERSION,
    prohibited: true,
    requiresMutationAuth: true,
    trustedSessionEligible: false,
    requiresActionSpecificApproval: true,
    batchEligible: false,
    reversible: false,
    reason: 'Unknown or unverified capability denied by default fail-closed policy.',
    materialSideEffects: ['Unclassified action blocked'],
  };
}

/**
 * Computes the effective risk tier for a batch of classified items.
 * Never returns a tier lower than the highest item risk.
 */
function classifyBatch(items) {
  if (!Array.isArray(items) || items.length === 0) {
    return { tier: RISK_TIERS.R4, dbRiskLevel: DB_RISK_LEVEL.R4, batchAllowed: false, reason: 'Empty batch' };
  }
  const order = { R0: 0, R1: 1, R2: 2, R3: 3, R4: 4 };
  let maxTier = RISK_TIERS.R0;
  for (const item of items) {
    const c = item?.classification || classifyAction(item || {});
    if (c.prohibited || c.tier === RISK_TIERS.R4) {
      return {
        tier: RISK_TIERS.R4,
        dbRiskLevel: DB_RISK_LEVEL.R4,
        batchAllowed: false,
        reason: 'Prohibited actions cannot be included in a batch.',
      };
    }
    if (!c.batchEligible) {
      return {
        tier: c.tier,
        dbRiskLevel: DB_RISK_LEVEL[c.tier],
        batchAllowed: false,
        reason: `Action ${item?.capability || ''} requires individual action-specific approval and cannot be batched.`,
      };
    }
    if (order[c.tier] > order[maxTier]) maxTier = c.tier;
  }
  return {
    tier: maxTier,
    dbRiskLevel: DB_RISK_LEVEL[maxTier],
    batchAllowed: true,
    reason: `Effective batch risk tier is ${maxTier} (highest individual item risk).`,
  };
}

function isProhibitedRequest(capability, toolName) {
  const cap = typeof capability === 'string' ? capability.trim() : '';
  const tool = typeof toolName === 'string' ? toolName.trim() : '';
  if (cap && PROHIBITED_CAPABILITIES.has(cap)) return true;
  if (tool && PROHIBITED_TOOL_PATTERNS.some((re) => re.test(tool))) return true;
  if (cap && PROHIBITED_TOOL_PATTERNS.some((re) => re.test(cap))) return true;
  return false;
}

module.exports = {
  RISK_TIERS,
  DB_RISK_LEVEL,
  POLICY_VERSION,
  READ_ONLY_CAPABILITIES,
  PROHIBITED_CAPABILITIES,
  isAppendOnlyNotesUpdate,
  classifyAction,
  classifyBatch,
  isProhibitedRequest,
};

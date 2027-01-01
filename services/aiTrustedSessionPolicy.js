'use strict';

const {
  isAppendOnlyNotesUpdate,
  isMinorCustomerNameCorrection,
  isRoutineLeadStageUpdate,
  classifyAction,
  RISK_TIERS,
} = require('./aiRiskClassifier');

const MAX_BATCH_SIZE = 10;

const PROFILES = Object.freeze({
  strict: Object.freeze({
    id: 'strict',
    label: 'Strict',
    ttlMinutes: 10,
    ttlSeconds: 600,
    maxOperations: 5,
    maxBatchSize: MAX_BATCH_SIZE,
  }),
  balanced: Object.freeze({
    id: 'balanced',
    label: 'Balanced',
    ttlMinutes: 30,
    ttlSeconds: 1800,
    maxOperations: 15,
    maxBatchSize: MAX_BATCH_SIZE,
  }),
});

/**
 * Resolves the canonical AI delegation profile from server environment configuration.
 * Owner-authorized default is `balanced` (30 min / 15 ops / batch 10).
 * Unknown values fail safe to `strict` so configuration typos never widen authority.
 */
function resolveDelegationProfile(env = process.env) {
  const raw = String(env.AI_DELEGATION_PROFILE || '').trim().toLowerCase();
  if (!raw) return PROFILES.balanced;
  if (raw === 'balanced') return PROFILES.balanced;
  if (raw === 'strict') return PROFILES.strict;
  return PROFILES.strict;
}

// Default active profile constants (owner-approved balanced baseline)
const DEFAULT_PROFILE = PROFILES.balanced;
const TTL_MINUTES = DEFAULT_PROFILE.ttlMinutes;
const TTL_SECONDS = DEFAULT_PROFILE.ttlSeconds;
const MAX_ACTIONS = DEFAULT_PROFILE.maxOperations;
const ALLOWED_CAPABILITIES = Object.freeze(['crm.customers.update', 'crm.leads.update']);

const ALLOWED_DELEGATED_ACTIONS = Object.freeze([
  Object.freeze({
    key: 'internal_notes',
    label: 'Internal CRM notes',
    description: 'Append-only notes on active customer and lead records (max 500 characters total; no deletion or overwrite).',
    capabilities: ['crm.customers.update', 'crm.leads.update'],
  }),
  Object.freeze({
    key: 'customer_name_spelling',
    label: 'Minor customer display-name corrections',
    description: 'Minor spelling, spacing, and capitalization fixes only (no identity replacement, billing/legal identity, contact, or ownership changes).',
    capabilities: ['crm.customers.update'],
  }),
  Object.freeze({
    key: 'routine_lead_stage',
    label: 'Approved routine lead updates',
    description: 'Ordinary pipeline progression only (new → contacted/qualified, contacted → qualified/quote_sent, qualified → quote_sent, quote_sent → negotiating). No conversion, loss, or archive.',
    capabilities: ['crm.leads.update'],
  }),
]);

const STATUS_CODES = Object.freeze({
  COMPLETED: 'trusted_execution_completed',
  APPROVAL_REQUIRED: 'approval_required',
  EXPIRED: 'trusted_session_expired',
  LIMIT_REACHED: 'trusted_session_limit_reached',
  REVOKED: 'trusted_session_revoked',
  ACTION_NOT_PERMITTED: 'action_not_permitted_in_trusted_session',
  DISABLED: 'trusted_sessions_disabled',
});

// Unified safe MCP contract statuses
const MCP_STATUS_CODES = Object.freeze({
  COMPLETED: 'completed',
  DELEGATION_REQUIRED: 'delegation_required',
  DELEGATION_EXPIRED: 'delegation_expired',
  DELEGATION_LIMIT_REACHED: 'delegation_limit_reached',
  APPROVAL_REQUIRED: 'approval_required',
  STEP_UP_REQUIRED: 'step_up_required',
  PENDING_OWNER_APPROVAL: 'pending_owner_approval',
  REJECTED: 'rejected',
  AUTHORIZATION_REVOKED: 'authorization_revoked',
  FAILED: 'failed',
});

/**
 * Strictly fail-closed allowlist check for Balanced/Strict AI delegation.
 * Only permits:
 *   1. Append-only notes on active customer/lead records (<= 500 chars total)
 *   2. Minor customer display-name spelling/spacing/capitalization fixes
 *   3. Approved routine lead pipeline stage transitions
 * Financial, security, contact, identity takeover, and unknown actions always return false.
 */
function eligible(action) {
  if (!action || !ALLOWED_CAPABILITIES.includes(action.kind)) return false;

  const isNotes = isAppendOnlyNotesUpdate(action) && typeof action.target?.notes === 'string' && action.target.notes.length <= 500;
  const isNameFix = isMinorCustomerNameCorrection(action);
  const isRoutineLead = isRoutineLeadStageUpdate(action);

  if (!isNotes && !isNameFix && !isRoutineLead) return false;

  const classification = classifyAction({ capability: action.kind, action });
  return classification.tier === RISK_TIERS.R1 && classification.trustedSessionEligible === true;
}

module.exports = {
  eligible,
  PROFILES,
  resolveDelegationProfile,
  TTL_MINUTES,
  TTL_SECONDS,
  MAX_ACTIONS,
  MAX_BATCH_SIZE,
  ALLOWED_CAPABILITIES,
  ALLOWED_DELEGATED_ACTIONS,
  STATUS_CODES,
  MCP_STATUS_CODES,
};

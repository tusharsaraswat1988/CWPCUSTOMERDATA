'use strict';
const { isAppendOnlyNotesUpdate, classifyAction, RISK_TIERS } = require('./aiRiskClassifier');

const TTL_MINUTES = 10;
const MAX_ACTIONS = 5;
const ALLOWED_CAPABILITIES = Object.freeze(['crm.customers.update', 'crm.leads.update']);

const STATUS_CODES = Object.freeze({
  COMPLETED: 'trusted_execution_completed',
  APPROVAL_REQUIRED: 'approval_required',
  EXPIRED: 'trusted_session_expired',
  LIMIT_REACHED: 'trusted_session_limit_reached',
  REVOKED: 'trusted_session_revoked',
  ACTION_NOT_PERMITTED: 'action_not_permitted_in_trusted_session',
  DISABLED: 'trusted_sessions_disabled',
});

// Conservative allowlist; no identity, contact, financial or lifecycle changes.
// Notes must be strictly append-only on an active record and <= 500 chars total.
function eligible(action) {
  if (!action || !ALLOWED_CAPABILITIES.includes(action.kind)) return false;
  if (!isAppendOnlyNotesUpdate(action)) return false;
  if (typeof action.target?.notes !== 'string' || action.target.notes.length > 500) return false;
  const classification = classifyAction({ capability: action.kind, action });
  return classification.tier === RISK_TIERS.R1 && classification.trustedSessionEligible === true;
}

module.exports = {
  eligible,
  TTL_MINUTES,
  MAX_ACTIONS,
  ALLOWED_CAPABILITIES,
  STATUS_CODES,
};

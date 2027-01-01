/**
 * =========================================================================
 * CWP DATA APP - SENSITIVE ACTION REGISTRY (Phase 5 / SPEC §5.5)
 * =========================================================================
 * Authoritative registry of step-up protected operations, TTL bounds
 * (max 300s), single-use policies, consequence summaries, and canonical
 * transaction-bound payload digest builders.
 * =========================================================================
 */
'use strict';

const crypto = require('node:crypto');

const MAX_STEP_UP_TTL_SECONDS = 300;
const MIN_STEP_UP_TTL_SECONDS = 60;

function str(v) {
  if (v === null || v === undefined) return '';
  return String(v).trim();
}

function numOrNull(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function boolOrNull(v) {
  if (v === null || v === undefined) return null;
  return Boolean(v);
}

function sortedStrArr(arr) {
  if (!Array.isArray(arr)) return [];
  return arr.map((x) => str(x)).filter(Boolean).sort();
}

function stableSortValue(val) {
  if (val === null || val === undefined) return null;
  if (Array.isArray(val)) return val.map(stableSortValue);
  if (typeof val === 'object') {
    const out = {};
    for (const k of Object.keys(val).sort()) {
      if (val[k] !== undefined) {
        out[k] = stableSortValue(val[k]);
      }
    }
    return out;
  }
  return val;
}

function definePolicy(entry) {
  const ttlSeconds = Math.min(
    MAX_STEP_UP_TTL_SECONDS,
    Math.max(MIN_STEP_UP_TTL_SECONDS, Number(entry.ttlSeconds) || MAX_STEP_UP_TTL_SECONDS)
  );
  const riskTier = entry.riskTier || (
    ['security.policy.modify', 'security.mfa.modify', 'security.recovery.regenerate', 'ai.write_access.activate', 'security.emergency_lockdown', 'admin.user.privilege_modify'].includes(entry.actionKey)
      ? 'R4'
      : 'R3'
  );
  const allowedMethods = Array.isArray(entry.allowedMethods) && entry.allowedMethods.length > 0
    ? Object.freeze([...entry.allowedMethods])
    : Object.freeze(riskTier === 'R4' ? ['passkey', 'totp'] : ['passkey', 'totp', 'password_reauth']);
  return Object.freeze({
    actionKey: entry.actionKey,
    title: entry.title,
    severity: entry.severity,
    riskTier,
    allowedMethods,
    singleUse: Boolean(entry.singleUse),
    ttlSeconds,
    consequences: entry.consequences,
    canonicalDigestFields: entry.canonicalDigestFields,
  });
}

const RAW_POLICIES = [
  definePolicy({
    actionKey: 'reports.bulk_export',
    title: 'Bulk Report CSV Export',
    severity: 'high',
    singleUse: false,
    ttlSeconds: 300,
    consequences: 'Exports bulk operational or financial records as a downloadable CSV file.',
    canonicalDigestFields(targetResourceId, payload = {}) {
      return {
        reportKey: targetResourceId || str(payload.reportKey || payload.report || payload.entity || 'export'),
        format: str(payload.format || 'csv').toLowerCase(),
        limit: numOrNull(payload.limit),
        filters: payload.filters || null,
      };
    },
  }),
  definePolicy({
    actionKey: 'crm.bulk_customer_access',
    title: 'Bulk Customer Data Access',
    severity: 'high',
    singleUse: false,
    ttlSeconds: 300,
    consequences: 'Retrieves a bulk customer list (>100 records) or customer export.',
    canonicalDigestFields(targetResourceId, payload = {}) {
      return {
        resource: targetResourceId || 'customers',
        format: str(payload.format || 'json').toLowerCase(),
        limit: numOrNull(payload.limit),
        businessUnitId: str(payload.businessUnitId || payload.business_unit_id),
        cityId: str(payload.cityId || payload.city_id),
      };
    },
  }),
  definePolicy({
    actionKey: 'finance.payment.reverse',
    title: 'Reverse Recorded Payment',
    severity: 'critical',
    singleUse: true,
    ttlSeconds: 300,
    consequences: 'Reverses a confirmed customer payment and posts compensating ledger entries.',
    canonicalDigestFields(targetResourceId, payload = {}) {
      return {
        paymentId: targetResourceId || str(payload.paymentId || payload.id),
        amount: numOrNull(payload.amount),
        reason: str(payload.reason),
      };
    },
  }),
  definePolicy({
    actionKey: 'finance.allocation.reverse',
    title: 'Reverse Payment Allocation',
    severity: 'high',
    singleUse: true,
    ttlSeconds: 300,
    consequences: 'Unlinks a payment allocation from an invoice/bill and restores receivable balance.',
    canonicalDigestFields(targetResourceId, payload = {}) {
      return {
        allocationId: targetResourceId || str(payload.allocationId || payload.id),
        reason: str(payload.reason),
      };
    },
  }),
  definePolicy({
    actionKey: 'finance.invoice.cancel',
    title: 'Cancel Billing Document / Invoice',
    severity: 'critical',
    singleUse: true,
    ttlSeconds: 300,
    consequences: 'Cancels an issued billing document or statutory invoice.',
    canonicalDigestFields(targetResourceId, payload = {}) {
      return {
        documentId: targetResourceId || str(payload.documentId || payload.id),
        reason: str(payload.reason),
      };
    },
  }),
  definePolicy({
    actionKey: 'finance.writeoff.approve',
    title: 'Approve Invoice / Document Write-Off',
    severity: 'critical',
    riskTier: 'R3',
    allowedMethods: ['passkey', 'totp'],
    singleUse: true,
    ttlSeconds: 300,
    consequences: 'Writes off an outstanding receivable balance (irreversible ledger adjustment; historical invoice preserved).',
    canonicalDigestFields(targetResourceId, payload = {}) {
      return {
        documentId: targetResourceId || str(payload.documentId || payload.invoiceId || payload.id),
        amount: numOrNull(payload.amount),
        reason: str(payload.reason),
      };
    },
  }),
  definePolicy({
    actionKey: 'finance.customer_credit.apply',
    title: 'Apply / Reapply / Reverse Customer Credit',
    severity: 'critical',
    riskTier: 'R3',
    allowedMethods: ['passkey', 'totp'],
    singleUse: true,
    ttlSeconds: 300,
    consequences: 'Modifies customer credit balance allocation against a receivable document.',
    canonicalDigestFields(targetResourceId, payload = {}) {
      return {
        creditId: targetResourceId || str(payload.creditId || payload.id),
        operation: str(payload.operation || 'apply').toLowerCase(),
        targetDocumentId: str(payload.targetDocumentId || ''),
        applicationEventId: str(payload.applicationEventId || ''),
        amount: numOrNull(payload.amount),
        reason: str(payload.reason),
      };
    },
  }),
  definePolicy({
    actionKey: 'finance.refund.execute',
    title: 'Execute / Reverse Customer Refund',
    severity: 'critical',
    riskTier: 'R3',
    allowedMethods: ['passkey', 'totp'],
    singleUse: true,
    ttlSeconds: 300,
    consequences: 'Executes or reverses an approved customer refund payout.',
    canonicalDigestFields(targetResourceId, payload = {}) {
      return {
        refundId: targetResourceId || str(payload.refundId || payload.id),
        operation: str(payload.operation || 'execute').toLowerCase(),
        refundMode: str(payload.refundMode || '').toLowerCase(),
        payoutReference: str(payload.payoutReference || payload.payoutFailureReference || ''),
        reason: str(payload.reason),
      };
    },
  }),
  definePolicy({
    actionKey: 'finance.credit_note.issue',
    title: 'Issue Credit Note',
    severity: 'critical',
    singleUse: true,
    ttlSeconds: 300,
    consequences: 'Issues a financial credit note reducing customer receivable balance.',
    canonicalDigestFields(targetResourceId, payload = {}) {
      return {
        documentId: targetResourceId || str(payload.documentId || payload.invoiceId || payload.id),
        amount: numOrNull(payload.amount ?? payload.totalAmount ?? payload.creditAmount),
        reason: str(payload.reason),
      };
    },
  }),
  definePolicy({
    actionKey: 'finance.receiving_account.modify',
    title: 'Modify Receiving Bank / UPI Account',
    severity: 'critical',
    singleUse: true,
    ttlSeconds: 300,
    consequences: 'Creates or modifies a payment receiving bank/UPI account.',
    canonicalDigestFields(targetResourceId, payload = {}) {
      return {
        accountId: targetResourceId || str(payload.accountId || payload.id),
        businessUnitId: str(payload.businessUnitId || payload.business_unit_id),
        accountType: str(payload.accountType || payload.account_type).toLowerCase(),
        accountIdentifier: str(payload.accountIdentifier || payload.account_identifier),
        upiId: str(payload.upiId || payload.upi_id),
        ifscCode: str(payload.ifscCode || payload.ifsc_code).toUpperCase(),
        isActive: boolOrNull(payload.isActive ?? payload.is_active),
      };
    },
  }),
  definePolicy({
    actionKey: 'payroll.run.finalize',
    title: 'Finalize / Approve / Settle Payroll Run',
    severity: 'critical',
    singleUse: true,
    ttlSeconds: 300,
    consequences: 'Finalizes, approves, reverses, or settles a workforce payroll run.',
    canonicalDigestFields(targetResourceId, payload = {}) {
      return {
        runId: targetResourceId || str(payload.runId || payload.id),
        action: str(payload.action || 'finalize').toLowerCase(),
        period: str(payload.period || payload.month || ''),
      };
    },
  }),
  definePolicy({
    actionKey: 'payroll.salary.modify',
    title: 'Modify Staff Salary / Compensation Rule',
    severity: 'critical',
    singleUse: true,
    ttlSeconds: 300,
    consequences: 'Updates staff salary, base pay, or compensation structure.',
    canonicalDigestFields(targetResourceId, payload = {}) {
      return {
        targetId: targetResourceId || str(payload.staffId || payload.ruleId || payload.id),
        amount: numOrNull(payload.salary ?? payload.baseSalary ?? payload.base_salary ?? payload.amount ?? payload.rate),
        ruleType: str(payload.ruleType || payload.rule_type || payload.component),
      };
    },
  }),
  definePolicy({
    actionKey: 'comm.bulk_campaign.send',
    title: 'Send Bulk Communication Campaign',
    severity: 'high',
    singleUse: true,
    ttlSeconds: 300,
    consequences: 'Dispatches bulk SMS/WhatsApp/Email notifications to multiple recipients.',
    canonicalDigestFields(targetResourceId, payload = {}) {
      const explicitCount = payload.recipientCount ?? payload.recipientPreviewCount;
      const listLen = Array.isArray(payload.recipients) ? payload.recipients.length : null;
      return {
        campaignRef: targetResourceId || str(payload.campaignId || payload.templateKey || payload.templateId || 'bulk'),
        channel: str(payload.channel).toLowerCase(),
        templateKey: str(payload.templateKey || payload.templateId),
        recipientCount: numOrNull(explicitCount !== undefined ? explicitCount : listLen),
      };
    },
  }),
  definePolicy({
    actionKey: 'admin.user.create',
    title: 'Create Administrator Account',
    severity: 'critical',
    singleUse: true,
    ttlSeconds: 300,
    consequences: 'Creates a new administrator account with portal access and role permissions.',
    canonicalDigestFields(targetResourceId, payload = {}) {
      return {
        username: str(payload.username || targetResourceId).toLowerCase(),
        role: str(payload.role).toLowerCase(),
        businessUnitIds: sortedStrArr(payload.businessUnitIds),
        cityIds: sortedStrArr(payload.cityIds),
        zoneIds: sortedStrArr(payload.zoneIds),
      };
    },
  }),
  definePolicy({
    actionKey: 'admin.user.privilege_modify',
    title: 'Modify Administrator Role or Scope',
    severity: 'critical',
    singleUse: true,
    ttlSeconds: 300,
    consequences: 'Modifies an administrator role, active status, MFA reset, or org scope.',
    canonicalDigestFields(targetResourceId, payload = {}) {
      return {
        targetAdminId: targetResourceId || str(payload.adminId || payload.id),
        role: str(payload.role).toLowerCase(),
        isActive: boolOrNull(payload.isActive ?? payload.is_active),
        businessUnitIds: sortedStrArr(payload.businessUnitIds),
        cityIds: sortedStrArr(payload.cityIds),
        zoneIds: sortedStrArr(payload.zoneIds),
        action: str(payload.action || 'update').toLowerCase(),
      };
    },
  }),
  definePolicy({
    actionKey: 'security.policy.modify',
    title: 'Modify Platform Security Policy',
    severity: 'critical',
    singleUse: true,
    ttlSeconds: 300,
    consequences: 'Changes platform-wide MFA enforcement or security policy settings.',
    canonicalDigestFields(targetResourceId, payload = {}) {
      return {
        policyKey: targetResourceId || str(payload.policyKey || payload.setting || 'mfa_enforcement'),
        mode: str(payload.mode ?? payload.value ?? '').toLowerCase(),
      };
    },
  }),
  definePolicy({
    actionKey: 'security.mfa.modify',
    title: 'Modify Admin MFA or Password',
    severity: 'critical',
    singleUse: true,
    ttlSeconds: 300,
    consequences: 'Enrolls, modifies, or revokes admin passkeys, TOTP authenticators, or password.',
    canonicalDigestFields(targetResourceId, payload = {}) {
      return {
        targetId: targetResourceId || str(payload.credentialId || payload.factorId || payload.id || 'self'),
        operation: str(payload.operation || payload.action || 'modify').toLowerCase(),
      };
    },
  }),
  definePolicy({
    actionKey: 'security.recovery.regenerate',
    title: 'Regenerate Single-Use Recovery Codes',
    severity: 'critical',
    singleUse: true,
    ttlSeconds: 300,
    consequences: 'Revokes all previous unused recovery codes and generates 10 new single-use codes.',
    canonicalDigestFields(targetResourceId, payload = {}) {
      return {
        adminId: targetResourceId || str(payload.adminId || 'self'),
        operation: 'regenerate_recovery_codes',
      };
    },
  }),
  definePolicy({
    actionKey: 'ai.write_access.activate',
    title: 'Activate AI Write Access / Credentials',
    severity: 'critical',
    singleUse: true,
    ttlSeconds: 300,
    consequences: 'Activates AI agent write capabilities or modifies AI access credentials.',
    canonicalDigestFields(targetResourceId, payload = {}) {
      return {
        targetId: targetResourceId || str(payload.connectionId || payload.capabilityKey || 'ai_write'),
        operation: str(payload.operation || payload.action || 'activate').toLowerCase(),
      };
    },
  }),
  definePolicy({
    actionKey: 'api.credentials.modify',
    title: 'Modify External API / Provider / Staff Credentials',
    severity: 'critical',
    singleUse: true,
    ttlSeconds: 300,
    consequences: 'Updates messaging provider keys, DLT sender identities, or resets staff PINs.',
    canonicalDigestFields(targetResourceId, payload = {}) {
      return {
        targetId: targetResourceId || str(payload.providerCode || payload.providerId || payload.identityId || payload.staffId || payload.id),
        entityType: str(payload.entityType || '').toLowerCase(),
        action: str(payload.action || 'modify').toLowerCase(),
      };
    },
  }),
  definePolicy({
    actionKey: 'ops.bulk_destructive',
    title: 'Destructive Delete / Archive Operation',
    severity: 'critical',
    singleUse: true,
    ttlSeconds: 300,
    consequences: 'Deletes or archives operational, CRM, vehicle, solar, route, or booking records.',
    canonicalDigestFields(targetResourceId, payload = {}) {
      return {
        targetId: targetResourceId || str(payload.entityId || payload.id),
        entityType: str(payload.entityType || '').toLowerCase(),
        operation: str(payload.operation || payload.action || 'delete').toLowerCase(),
        ids: sortedStrArr(payload.ids),
      };
    },
  }),
  definePolicy({
    actionKey: 'security.emergency_lockdown',
    title: 'Activate Platform Emergency Lockdown',
    severity: 'critical',
    singleUse: true,
    ttlSeconds: 300,
    consequences: 'Immediately locks out all admin sessions, trusted devices, and AI write access until owner recovery.',
    canonicalDigestFields(targetResourceId, payload = {}) {
      return {
        scope: targetResourceId || 'platform',
        reason: str(payload.reason || ''),
      };
    },
  }),
  definePolicy({
    actionKey: 'entitlement.exception.use',
    title: 'Use Expired Package Period Entitlement',
    severity: 'high',
    riskTier: 'R3',
    allowedMethods: ['passkey', 'totp', 'password_reauth'],
    singleUse: true,
    ttlSeconds: 300,
    consequences: 'Consumes or reserves one unused credit from an expired package period without reactivating the contract or generating a duplicate bill.',
    canonicalDigestFields(targetResourceId, payload = {}) {
      return {
        entitlementAccountId: targetResourceId || str(payload.entitlementAccountId),
        operation: str(payload.operation).toLowerCase(),
        assetId: str(payload.assetId),
        actualServiceDate: str(payload.actualServiceDate),
        staffId: str(payload.staffId),
        reason: str(payload.reason),
      };
    },
  }),
];

const ACTION_REGISTRY = new Map(RAW_POLICIES.map((p) => [p.actionKey, p]));

function getActionPolicy(actionKey) {
  const key = str(actionKey);
  if (!key) return null;
  return ACTION_REGISTRY.get(key) || null;
}

function listActionPolicies() {
  return RAW_POLICIES.map((p) => ({
    actionKey: p.actionKey,
    title: p.title,
    severity: p.severity,
    riskTier: p.riskTier,
    allowedMethods: [...p.allowedMethods],
    singleUse: p.singleUse,
    ttlSeconds: p.ttlSeconds,
    consequences: p.consequences,
  }));
}

function computePayloadDigest(actionKey, targetResourceId = '', payload = {}) {
  const policy = getActionPolicy(actionKey);
  if (!policy) {
    const err = new Error(`Unknown sensitive action key: '${actionKey}'`);
    err.statusCode = 400;
    err.code = 'UNKNOWN_SENSITIVE_ACTION';
    throw err;
  }
  const normalizedTarget = str(targetResourceId);
  const extracted = policy.canonicalDigestFields(normalizedTarget, payload || {});
  const canonical = stableSortValue({
    actionKey: policy.actionKey,
    targetResourceId: normalizedTarget,
    fields: extracted,
  });
  return crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

module.exports = {
  MAX_STEP_UP_TTL_SECONDS,
  MIN_STEP_UP_TTL_SECONDS,
  getActionPolicy,
  listActionPolicies,
  computePayloadDigest,
};

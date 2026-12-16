/**
 * Track B2B-1A — Module 1: Strict Fail-Closed Environment Validator & Secret Redactor
 * NEVER reads E:\CWP DATA APP\.env and NEVER falls back to DATABASE_URL.
 */
'use strict';

const REQUIRED_MODE = 'staging_read_only';
const EXPECTED_PROJECT_ID = 'tiny-band-64812059';
const EXPECTED_BRANCH_NAME = 'staging/track-b2';
const EXPECTED_PARENT_BRANCH_ID = 'br-icy-resonance-aoscu22e';

function redactSecrets(text, knownSecrets = []) {
  let out = String(text || '');
  // Redact postgres URLs with credentials
  out = out.replace(/postgres(?:ql)?:\/\/[^:\s]+:[^@\s]+@[^\s"'`]+/gi, 'postgresql://[REDACTED]@[REDACTED]');
  out = out.replace(/Bearer\s+[A-Za-z0-9._-]+/gi, 'Bearer [REDACTED]');
  for (const sec of knownSecrets) {
    if (sec && typeof sec === 'string' && sec.length >= 6) {
      out = out.split(sec).join('[REDACTED]');
    }
  }
  return out;
}

function validatePreflightEnv(env = process.env) {
  const errors = [];

  if (env.CWP_PREFLIGHT_MODE !== REQUIRED_MODE) {
    errors.push(`CWP_PREFLIGHT_MODE must equal '${REQUIRED_MODE}'`);
  }
  if (env.CWP_EXPECTED_NEON_PROJECT_ID !== EXPECTED_PROJECT_ID) {
    errors.push(`CWP_EXPECTED_NEON_PROJECT_ID must equal '${EXPECTED_PROJECT_ID}'`);
  }
  if (env.CWP_EXPECTED_STAGING_BRANCH_NAME !== EXPECTED_BRANCH_NAME) {
    errors.push(`CWP_EXPECTED_STAGING_BRANCH_NAME must equal '${EXPECTED_BRANCH_NAME}'`);
  }
  if (env.CWP_EXPECTED_PARENT_BRANCH_ID !== EXPECTED_PARENT_BRANCH_ID) {
    errors.push(`CWP_EXPECTED_PARENT_BRANCH_ID must equal '${EXPECTED_PARENT_BRANCH_ID}'`);
  }

  // Strictly require CWP_STAGING_DATABASE_URL — NEVER fall back to DATABASE_URL
  const stagingUrl = String(env.CWP_STAGING_DATABASE_URL || '').trim();
  if (!stagingUrl) {
    errors.push('CWP_STAGING_DATABASE_URL is required (DATABASE_URL fallback is strictly forbidden)');
  } else if (!/^postgres(ql)?:\/\//i.test(stagingUrl)) {
    errors.push('CWP_STAGING_DATABASE_URL must be a valid postgres:// or postgresql:// URI');
  } else if (env.DATABASE_URL && stagingUrl === String(env.DATABASE_URL).trim()) {
    errors.push('CWP_STAGING_DATABASE_URL must not match DATABASE_URL');
  }

  // Require independent branch verification mechanism
  const hasNeonApiKey = Boolean(String(env.NEON_API_KEY || '').trim());
  const verifiedBranchId = String(env.CWP_VERIFIED_STAGING_BRANCH_ID || '').trim();
  if (!hasNeonApiKey && !verifiedBranchId) {
    errors.push('Independent Neon branch verification required: set NEON_API_KEY or CWP_VERIFIED_STAGING_BRANCH_ID');
  }
  if (verifiedBranchId && verifiedBranchId === EXPECTED_PARENT_BRANCH_ID) {
    errors.push(`CWP_VERIFIED_STAGING_BRANCH_ID cannot be the production branch '${EXPECTED_PARENT_BRANCH_ID}'`);
  }

  if (errors.length > 0) {
    const err = new Error(`Preflight safety gate refused connection:\n- ${errors.join('\n- ')}`);
    err.code = 'PREFLIGHT_ENV_INVALID';
    err.details = errors;
    throw err;
  }

  let parsedHost = '';
  try {
    parsedHost = new URL(stagingUrl).hostname;
  } catch {
    parsedHost = '';
  }

  return {
    mode: env.CWP_PREFLIGHT_MODE,
    projectId: env.CWP_EXPECTED_NEON_PROJECT_ID,
    branchName: env.CWP_EXPECTED_STAGING_BRANCH_NAME,
    parentBranchId: env.CWP_EXPECTED_PARENT_BRANCH_ID,
    stagingDatabaseUrl: stagingUrl,
    stagingHost: parsedHost,
    neonApiKey: String(env.NEON_API_KEY || '').trim() || null,
    verifiedBranchId: verifiedBranchId || null,
    statementTimeoutMs: Number(env.CWP_PREFLIGHT_TIMEOUT_MS || 10000),
  };
}

module.exports = {
  REQUIRED_MODE,
  EXPECTED_PROJECT_ID,
  EXPECTED_BRANCH_NAME,
  EXPECTED_PARENT_BRANCH_ID,
  validatePreflightEnv,
  redactSecrets,
};

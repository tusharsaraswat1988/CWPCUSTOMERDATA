/**
 * Track B2B-1A — Module 3: Independent Neon Staging Branch Identity Verifier
 * Never infers branch identity from PostgreSQL database name alone.
 */
'use strict';

async function verifyNeonBranchIdentity(config, { fetchImpl = globalThis.fetch } = {}) {
  if (config.neonApiKey && typeof fetchImpl === 'function') {
    const url = `https://console.neon.tech/api/v2/projects/${encodeURIComponent(config.projectId)}/branches`;
    const res = await fetchImpl(url, {
      headers: {
        Authorization: `Bearer ${config.neonApiKey}`,
        Accept: 'application/json',
      },
    });
    if (!res.ok) {
      const err = new Error(`Neon API branch verification failed (HTTP ${res.status})`);
      err.code = 'NEON_API_FAILED';
      throw err;
    }
    const data = await res.json();
    const branches = Array.isArray(data?.branches) ? data.branches : [];
    const target = branches.find((b) => b.name === config.branchName);
    if (!target) {
      const err = new Error(`Expected staging branch '${config.branchName}' not found in Neon project '${config.projectId}'`);
      err.code = 'STAGING_BRANCH_NOT_FOUND';
      throw err;
    }
    if (target.id === config.parentBranchId) {
      const err = new Error(`Target branch resolved to production branch '${config.parentBranchId}' — aborting`);
      err.code = 'PRODUCTION_BRANCH_REJECTED';
      throw err;
    }
    if (target.parent_id !== config.parentBranchId) {
      const err = new Error(`Branch '${target.name}' parent_id '${target.parent_id}' does not match expected '${config.parentBranchId}'`);
      err.code = 'PARENT_BRANCH_MISMATCH';
      throw err;
    }
    return {
      verified: true,
      method: 'neon_management_api',
      projectId: config.projectId,
      branchId: target.id,
      branchName: target.name,
      parentBranchId: target.parent_id,
    };
  }

  if (config.verifiedBranchId) {
    if (config.verifiedBranchId === config.parentBranchId) {
      const err = new Error(`Verified branch ID matches production branch '${config.parentBranchId}'`);
      err.code = 'PRODUCTION_BRANCH_REJECTED';
      throw err;
    }
    if (!/^br-[a-z0-9-]+$/i.test(config.verifiedBranchId)) {
      const err = new Error('CWP_VERIFIED_STAGING_BRANCH_ID must match Neon branch ID format (br-...)');
      err.code = 'INVALID_BRANCH_ID_FORMAT';
      throw err;
    }
    return {
      verified: true,
      method: 'explicit_verified_branch_id',
      projectId: config.projectId,
      branchId: config.verifiedBranchId,
      branchName: config.branchName,
      parentBranchId: config.parentBranchId,
    };
  }

  const err = new Error('Cannot independently verify Neon staging branch identity');
  err.code = 'BRANCH_VERIFICATION_UNAVAILABLE';
  throw err;
}

module.exports = {
  verifyNeonBranchIdentity,
};

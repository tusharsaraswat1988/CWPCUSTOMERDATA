/**
 * Track B2B-1A — Module 8: Sanitized Preflight Report Generator
 */
'use strict';

const { redactSecrets } = require('./envValidator');

function generatePreflightReport({
  timestampIst,
  branchIdentity,
  dbIdentity,
  migrationHistory,
  dormant052,
  adapterCompatibility,
  secretsToRedact = [],
}) {
  const rawReport = {
    generatedAtIst: timestampIst,
    mode: 'staging_read_only',
    branchIdentity,
    dbIdentity,
    migrationHistory,
    dormant052,
    adapterCompatibility,
    blockers: [],
  };

  if (migrationHistory?.historicalDrift?.length > 0) {
    rawReport.blockers.push(
      `Historical checksum drift detected on versions: ${migrationHistory.historicalDrift.map((d) => d.version).join(', ')}`
    );
  }
  for (const [tbl, info] of Object.entries(dormant052 || {})) {
    if (info.exists && Array.isArray(info.missingColumns) && info.missingColumns.length > 0) {
      rawReport.blockers.push(
        `Dormant table ${tbl} exists but lacks 052 columns: ${info.missingColumns.join(', ')}`
      );
    }
  }

  return redactSecrets(JSON.stringify(rawReport, null, 2), secretsToRedact);
}

module.exports = {
  generatePreflightReport,
};

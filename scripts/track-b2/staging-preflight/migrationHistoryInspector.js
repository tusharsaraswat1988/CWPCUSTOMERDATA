/**
 * Track B2B-1A — Module 5: Read-Only Migration History & Drift Inspector
 * Never invokes migrations/migrate.js or modifies meta.schema_migrations.
 */
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

function computeLocalMigrationChecksums(migrationsDir) {
  const files = fs.readdirSync(migrationsDir).filter((f) => /^\d{3,}_.*\.sql$/i.test(f)).sort();
  return files.map((file) => {
    const version = file.split('_')[0];
    const sql = fs.readFileSync(path.join(migrationsDir, file), 'utf8');
    const rawSha256 = crypto.createHash('sha256').update(sql, 'utf8').digest('hex');
    const lfSha256 = crypto.createHash('sha256').update(sql.replace(/\r\n/g, '\n'), 'utf8').digest('hex');
    return { version, file, rawSha256, lfSha256 };
  });
}

async function inspectMigrationHistory(guard, { migrationsDir = path.resolve(__dirname, '../../../migrations') } = {}) {
  const local = computeLocalMigrationChecksums(migrationsDir);
  const res = await guard.query(
    `SELECT version, name, checksum, applied_at
     FROM meta.schema_migrations
     ORDER BY version ASC`
  );
  const appliedMap = new Map(res.rows.map((r) => [String(r.version), r]));

  const drift = [];
  const pending = [];
  for (const item of local) {
    const applied = appliedMap.get(item.version);
    if (!applied) {
      pending.push({ version: item.version, file: item.file, rawSha256: item.rawSha256 });
    } else if (applied.checksum !== item.rawSha256 && applied.checksum !== item.lfSha256) {
      drift.push({
        version: item.version,
        file: item.file,
        recordedChecksum: applied.checksum,
        localRawChecksum: item.rawSha256,
        localLfChecksum: item.lfSha256,
      });
    }
  }

  return {
    appliedCount: res.rows.length,
    localCount: local.length,
    historicalDrift: drift,
    pendingMigrations: pending,
  };
}

module.exports = {
  computeLocalMigrationChecksums,
  inspectMigrationHistory,
};

/**
 * Track B2B-1A — Module 2: Database Server Identity Verifier
 */
'use strict';

async function verifyDatabaseIdentity(guard) {
  const res = await guard.query(
    `SELECT current_database() AS database_name,
            current_user AS db_user,
            version() AS server_version,
            inet_server_addr()::text AS server_addr,
            pg_is_in_recovery() AS in_recovery`
  );
  const row = res.rows[0] || {};
  if (!row.database_name || !row.server_version) {
    const err = new Error('Failed to resolve PostgreSQL database/server identity');
    err.code = 'DB_IDENTITY_FAILED';
    throw err;
  }
  return {
    databaseName: row.database_name,
    dbUser: row.db_user,
    serverVersion: row.server_version,
    serverAddr: row.server_addr || 'masked',
    inRecovery: Boolean(row.in_recovery),
  };
}

module.exports = {
  verifyDatabaseIdentity,
};

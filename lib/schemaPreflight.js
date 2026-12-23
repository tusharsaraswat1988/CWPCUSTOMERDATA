/**
 * =========================================================================
 * CWP DATA APP - NON-DESTRUCTIVE SCHEMA COMPATIBILITY PREFLIGHT (Phase 1C)
 * Compares repository migrations, repository SQL references, and recorded
 * schema/migration snapshots without executing DDL or mutating data.
 * =========================================================================
 */

'use strict';

const fs = require('fs');
const path = require('path');
const { discoverMigrations, verifyAppliedMigrationChecksum } = require('../migrations/migrate');

function extractExpectedSchemaFromMigrations(migrationsDir = path.resolve(__dirname, '../migrations')) {
  const migrations = discoverMigrations(migrationsDir);
  const tables = new Map();
  const views = new Set();
  const sequences = new Set();
  const functions = new Set();

  for (const mig of migrations) {
    const sql = mig.sqlContent;

    // Match CREATE TABLE [IF NOT EXISTS] [public.]table_name ( ... )
    const createTableRe = /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"?public"?\.)?"?([a-z_][a-z0-9_]*)"?\s*\(([\s\S]*?)\)\s*;/gi;
    let m;
    while ((m = createTableRe.exec(sql)) !== null) {
      const tbl = m[1].toLowerCase();
      if (!tables.has(tbl)) tables.set(tbl, new Set());
      const colSet = tables.get(tbl);
      const body = m[2];
      let parenDepth = 0;
      for (const rawLine of body.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('--')) {
          continue;
        }
        const wasInsideExpr = parenDepth > 0;
        for (const ch of line) {
          if (ch === '(') parenDepth += 1;
          else if (ch === ')' && parenDepth > 0) parenDepth -= 1;
        }
        // Only top-level lines (parenDepth === 0 before the line) can declare table columns
        if (wasInsideExpr) continue;
        if (/^(PRIMARY\s+KEY|UNIQUE|FOREIGN\s+KEY|CONSTRAINT|CHECK|EXCLUDE|REFERENCES|ON\s+DELETE|ON\s+UPDATE|AND|OR|NOT|LIKE|GENERATED)\b/i.test(line)) continue;
        const colMatch = line.match(/^"?([a-z_][a-z0-9_]*)"?\s+[a-z"]/i);
        if (colMatch) {
          colSet.add(colMatch[1].toLowerCase());
        }
      }
    }

    // Match ALTER TABLE [IF EXISTS] [public.]table_name ... ; including RENAME TO, RENAME COLUMN, ADD/DROP COLUMN
    const alterStmtRe = /ALTER\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:"?public"?\.)?"?([a-z_][a-z0-9_]*)"?\s+([\s\S]*?);/gi;
    while ((m = alterStmtRe.exec(sql)) !== null) {
      let tbl = m[1].toLowerCase();
      const body = m[2];

      // 1. Handle RENAME TO new_table_name
      const renameTblMatch = body.match(/^\s*RENAME\s+TO\s+(?:"?public"?\.)?"?([a-z_][a-z0-9_]*)"?\s*$/i);
      if (renameTblMatch) {
        const nextTbl = renameTblMatch[1].toLowerCase();
        const existingCols = tables.get(tbl) || new Set();
        if (!tables.has(nextTbl)) {
          tables.set(nextTbl, new Set(existingCols));
        } else {
          for (const c of existingCols) tables.get(nextTbl).add(c);
        }
        tables.delete(tbl);
        tbl = nextTbl;
        continue;
      }

      // 2. Handle RENAME [COLUMN] old_col TO new_col
      const renameColMatch = body.match(/^\s*RENAME\s+(?:COLUMN\s+)?"?([a-z_][a-z0-9_]*)"?\s+TO\s+"?([a-z_][a-z0-9_]*)"?\s*$/i);
      if (renameColMatch) {
        const oldCol = renameColMatch[1].toLowerCase();
        const newCol = renameColMatch[2].toLowerCase();
        if (!tables.has(tbl)) tables.set(tbl, new Set());
        tables.get(tbl).delete(oldCol);
        tables.get(tbl).add(newCol);
        continue;
      }

      const addColRe = /\bADD\s+(?:COLUMN\s+)?(?:IF\s+NOT\s+EXISTS\s+)?"?([a-z_][a-z0-9_]*)"?\s+/gi;
      let am;
      while ((am = addColRe.exec(body)) !== null) {
        const col = am[1].toLowerCase();
        if (/^(constraint|unique|primary|foreign|check)$/i.test(col)) continue;
        if (!tables.has(tbl)) tables.set(tbl, new Set());
        tables.get(tbl).add(col);
      }
      const dropColRe = /\bDROP\s+COLUMN\s+(?:IF\s+EXISTS\s+)?"?([a-z_][a-z0-9_]*)"?/gi;
      while ((am = dropColRe.exec(body)) !== null) {
        const col = am[1].toLowerCase();
        if (tables.has(tbl)) {
          tables.get(tbl).delete(col);
        }
      }
    }

    // Match DROP TABLE [IF EXISTS] [public.]table_name
    const dropTableRe = /DROP\s+TABLE\s+(?:IF\s+EXISTS\s+)?(?:"?public"?\.)?"?([a-z_][a-z0-9_]*)"?/gi;
    while ((m = dropTableRe.exec(sql)) !== null) {
      tables.delete(m[1].toLowerCase());
    }

    // Match DROP VIEW [IF EXISTS] [public.]view_name
    const dropViewRe = /DROP\s+VIEW\s+(?:IF\s+EXISTS\s+)?(?:"?public"?\.)?"?([a-z_][a-z0-9_]*)"?/gi;
    while ((m = dropViewRe.exec(sql)) !== null) {
      views.delete(m[1].toLowerCase());
    }

    // Match CREATE [OR REPLACE] VIEW [public.]view_name
    const viewRe = /CREATE\s+(?:OR\s+REPLACE\s+)?VIEW\s+(?:"?public"?\.)?"?([a-z_][a-z0-9_]*)"?\s+AS/gi;
    while ((m = viewRe.exec(sql)) !== null) {
      views.add(m[1].toLowerCase());
    }

    // Match CREATE SEQUENCE [IF NOT EXISTS] [public.]seq_name
    const seqRe = /CREATE\s+SEQUENCE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:"?public"?\.)?"?([a-z_][a-z0-9_]*)"?/gi;
    while ((m = seqRe.exec(sql)) !== null) {
      sequences.add(m[1].toLowerCase());
    }

    // Match CREATE [OR REPLACE] FUNCTION [public.]fn_name(
    const fnRe = /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+(?:"?public"?\.)?"?([a-z_][a-z0-9_]*)"?\s*\(/gi;
    while ((m = fnRe.exec(sql)) !== null) {
      functions.add(m[1].toLowerCase());
    }
  }

  return { migrations, tables, views, sequences, functions };
}

function extractRepoTableReferences(reposDir = path.resolve(__dirname, '../db/repositories')) {
  const referenced = new Set();
  if (!fs.existsSync(reposDir)) return referenced;
  const files = fs.readdirSync(reposDir).filter((f) => f.endsWith('.js'));
  const tableRe = /\bpublic\.([a-z_][a-z0-9_]*)\b/gi;

  for (const f of files) {
    const content = fs.readFileSync(path.join(reposDir, f), 'utf8');
    let m;
    while ((m = tableRe.exec(content)) !== null) {
      referenced.add(m[1].toLowerCase());
    }
  }
  return referenced;
}

async function readSnapshotFromClient(client) {
  const migRes = await client.query('SELECT version, name, checksum FROM meta.schema_migrations ORDER BY version ASC');
  const colRes = await client.query(
    `SELECT table_name, column_name
     FROM information_schema.columns
     WHERE table_schema = 'public'
     ORDER BY table_name, ordinal_position`
  );
  const tables = {};
  for (const row of colRes.rows) {
    const t = String(row.table_name).toLowerCase();
    if (!tables[t]) tables[t] = [];
    tables[t].push(String(row.column_name).toLowerCase());
  }
  return {
    appliedMigrations: migRes.rows || [],
    tables
  };
}

async function runSchemaPreflight({
  migrationsDir = path.resolve(__dirname, '../migrations'),
  reposDir = path.resolve(__dirname, '../db/repositories'),
  snapshot = null,
  client = null
} = {}) {
  const { migrations, tables: expectedTables, views: expectedViews, sequences: expectedSequences, functions: expectedFunctions } = extractExpectedSchemaFromMigrations(migrationsDir);
  const repoTables = extractRepoTableReferences(reposDir);

  const repoReferencedTablesMissingInMigrations = [];
  for (const t of repoTables) {
    if (!expectedTables.has(t) && !expectedViews.has(t) && !expectedSequences.has(t) && !expectedFunctions.has(t)) {
      repoReferencedTablesMissingInMigrations.push(t);
    }
  }
  repoReferencedTablesMissingInMigrations.sort();

  let activeSnapshot = snapshot;
  let evidenceStatus = 'static_repo_only';
  if (!activeSnapshot && client) {
    activeSnapshot = await readSnapshotFromClient(client);
    evidenceStatus = 'live_or_mock_client';
  } else if (activeSnapshot) {
    evidenceStatus = activeSnapshot.evidenceStatus || 'provided_snapshot';
  }

  const unappliedRepoMigrations = [];
  const missingInRepoMigrations = [];
  const checksumMismatches = [];
  const crlfOnlyWarnings = [];
  const missingTables = [];
  const missingColumns = [];
  const unexpectedTables = [];

  if (activeSnapshot) {
    const appliedList = Array.isArray(activeSnapshot.appliedMigrations) ? activeSnapshot.appliedMigrations : [];
    const appliedByVersion = new Map(appliedList.map((r) => [String(r.version), r]));
    const repoByVersion = new Map(migrations.map((m) => [m.version, m]));

    for (const mig of migrations) {
      const rec = appliedByVersion.get(mig.version);
      if (!rec) {
        unappliedRepoMigrations.push({ version: mig.version, file: mig.file });
      } else {
        try {
          const check = verifyAppliedMigrationChecksum(mig, rec, { allowHistoricalDrift: false });
          if (check.status === 'normalized_match') {
            crlfOnlyWarnings.push({ version: mig.version, file: mig.file, message: check.warning });
          }
        } catch (err) {
          checksumMismatches.push({
            version: mig.version,
            file: mig.file,
            recorded: rec.checksum,
            localRaw: mig.rawChecksum,
            localNorm: mig.normalizedChecksum,
            error: err.message
          });
        }
      }
    }

    for (const rec of appliedList) {
      if (!repoByVersion.has(String(rec.version))) {
        missingInRepoMigrations.push({ version: String(rec.version), name: rec.name || null });
      }
    }

    if (activeSnapshot.tables && typeof activeSnapshot.tables === 'object') {
      const actualTableNames = new Set(Object.keys(activeSnapshot.tables).map((k) => k.toLowerCase()));
      for (const [expTable, expCols] of expectedTables.entries()) {
        if (!actualTableNames.has(expTable)) {
          missingTables.push(expTable);
        } else {
          const actualCols = new Set((activeSnapshot.tables[expTable] || []).map((c) => String(c).toLowerCase()));
          for (const col of expCols) {
            if (!actualCols.has(col)) {
              missingColumns.push({ table: expTable, column: col });
            }
          }
        }
      }
      for (const actTable of actualTableNames) {
        if (!expectedTables.has(actTable) && !expectedViews.has(actTable)) {
          unexpectedTables.push(actTable);
        }
      }
      missingTables.sort();
      unexpectedTables.sort();
    }
  }

  const hasErrors =
    checksumMismatches.length > 0 ||
    missingTables.length > 0 ||
    missingColumns.length > 0 ||
    unappliedRepoMigrations.length > 0 ||
    repoReferencedTablesMissingInMigrations.length > 0;

  return {
    ok: !hasErrors,
    status: hasErrors ? 'DRIFT_OR_MISMATCH_DETECTED' : 'COMPATIBLE',
    evidenceStatus,
    migrationCount: migrations.length,
    expectedTablesCount: expectedTables.size,
    expectedViewsCount: expectedViews.size,
    repoReferencedTablesCount: repoTables.size,
    repoReferencedTablesMissingInMigrations,
    unappliedRepoMigrations,
    missingInRepoMigrations,
    checksumMismatches,
    crlfOnlyWarnings,
    missingTables,
    missingColumns,
    unexpectedTables
  };
}

module.exports = {
  extractExpectedSchemaFromMigrations,
  extractRepoTableReferences,
  readSnapshotFromClient,
  runSchemaPreflight
};

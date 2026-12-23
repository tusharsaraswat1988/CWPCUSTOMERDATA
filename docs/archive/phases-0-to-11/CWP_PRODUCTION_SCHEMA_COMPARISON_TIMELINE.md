# CWP — Production Schema Comparison Timeline (`AUTH-PROD-SCHEMA-READ`)

**Timezone:** `Asia/Kolkata` (`+05:30`)  
**Date:** `2026-12-16`  
**Authorization:** `AUTH-PROD-SCHEMA-READ` (Strictly Read-Only)

| Timestamp (`+05:30`) | Step / Activity | Target / Query / File Inspected | Findings & Outcome |
|---|---|---|---|
| `02:04:06` | Session start & authorization review | User request `AUTH-PROD-SCHEMA-READ` | Confirmed read-only boundary, `feat/phase-1b-financial-integrity`, commit `2fc70e3436100ebd8aa1b8e156500d586635a23c` |
| `02:04:12` | Git baseline verification | `git status --short`, `git branch --show-current`, `git rev-parse HEAD` | Confirmed branch `feat/phase-1b-financial-integrity`, HEAD `2fc70e3436100ebd8aa1b8e156500d586635a23c` |
| `02:04:16` | Migration & env key inventory | `migrations/*.sql`, `.env`, `.env.prod.env` (keys only) | Found `17` SQL files (`001`, `033`–`048`); read `lib/schemaPreflight.js` and `migrations/migrate.js` |
| `02:04:20` | Prior audit baseline review | `CWP_PHASE_1C_SCHEMA_COMPATIBILITY_PREFLIGHT_REPORT.md`, `CWP_AUTH_PROD_READ_SCHEMA_DRIFT_REPORT.md` | Identified prior `2026-12-15` findings (`48` prod migrations, `31` missing, `001`/`033` drift, `036`/`037`/`048` CRLF) |
| `02:04:32` | Sanitized DB target check | Artifact scratch `check_env.js` (parsed hostname/db only) | Verified `.env` points to dev (`/cwp_customer_db`) and `.env.prod.env` points to prod (`ep-gentle-flower-aoym4u09-pooler.c-2.ap-southeast-1.aws.neon.tech/neondb`) |
| `02:04:38` | Neon CLI project check (attempt 1) | `neon projects list` | **Error/Correction:** Interactive org prompt hung; cancelled `task-20` and switched to `--org-id org-late-glitter-16212658 --output json` |
| `02:05:10` | Neon project metadata | `neon projects list --org-id org-late-glitter-16212658 --output json` | Confirmed `CWP DATA PRODUCTION` (`tiny-band-64812059`), PG `18`, `allowed_ips: []`, `block_public_connections: false` |
| `02:05:20` | Neon branch metadata & prod script (attempt 1) | `neon branches list --project-id tiny-band-64812059 --output json` + `inspect_prod.js` | Confirmed `production` (`br-icy-resonance-aoscu22e`, `protected: false`). **Error:** `inspect_prod.js` failed `Cannot find module 'pg'` outside workspace |
| `02:05:31` | Read-only prod catalog & aggregate capture | `inspect_prod.js` (resolved workspace `node_modules/pg`) inside `BEGIN TRANSACTION READ ONLY` + `ROLLBACK` | **Success:** `tx_read_only = 'on'`; captured `48` migrations, `95` tables/views (`public` 85, `meta` 1, `neon_auth` 9), constraints, indexes, triggers (`8`), sequences (`6`), enums (`0`), RLS (`0`), and non-PII aggregates (`prod_snapshot.json`) |
| `02:05:48` | Snapshot vs. repo reconciliation | Artifact scratch `analyze_snapshot.js` | Verified `12` exact matches, `3` CRLF-only (`036`, `037`, `048`), `2` content drift (`001`, `033`), `31` prod-only (`002`–`032`) |
| `02:06:02` | Deep column & code reference scan | Artifact scratch `deep_compare.js` + `Select-String` across `db/`, `services/`, `server.js`, `lib/`, `migrations/` | Mapped `40` prod-only tables, extra columns (`scheduled_time`, `source_row_index`), and active/dead code references to `subscriptions` |
| `02:06:08` | Parser false-positive verification | `001_brd_schema.sql` (`REFERENCES` lines), `047_reconcile_inactive_dcc_operational_state.sql` | Confirmed `schemaPreflight.js` `references` column finding is a regex false-positive; confirmed `047` queries `subscriptions` unguarded |
| `02:06:17` | Multi-column `ALTER TABLE` check | `042_phase1a_financial_foundation.sql` | Confirmed `paid_amount`, `due_amount`, `historical_classification`, `is_billable` are in `042` (missed by `schemaPreflight.js` single-column regex) |
| `02:06:21` | Repository index export check | `db/repositories/index.js` | Confirmed `repos.subscriptions` is removed while `dccService.js`/`adminService.js` still call it |
| `02:07:00` | Deliverables written | `docs/architecture/CWP_PRODUCTION_SCHEMA_*.md` (4 files) | Completed all 4 architecture deliverables with zero production writes and zero PII/secret exposure |

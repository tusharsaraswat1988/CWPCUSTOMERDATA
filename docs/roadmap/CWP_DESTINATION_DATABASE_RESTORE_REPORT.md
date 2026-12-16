# CWP Destination Database Restore Report (Phase D)

**Document ID:** `CWP_DESTINATION_DATABASE_RESTORE_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16 16:16 +05:30`  
**Status:** **`PASS`**

---

## 1. Restore Execution Summary

| Field | Value |
|---|---|
| **Restore Start (UTC)** | `2026-12-16T10:44:47.0444344Z` |
| **Destination Identity** | `ep-round-glitter-bias6ik4.c-5.ap-southeast-1.aws.neon.tech` / `neondb` (`PostgreSQL 18.7`) |
| **Tooling** | `C:\Program Files\PostgreSQL\18\bin\pg_restore.exe` (`--no-owner --no-privileges --verbose`) |
| **Archive Restored** | `cwp_prod_snapshot_20261216.dump` (`729` TOC entries) |
| **`pg_restore` Exit Code** | **`0`** (`0` errors, `0` skipped objects) |
| **Duration** | `1m 26s` |
| **Migrations Run During Clone** | **None** (`049`–`056` NOT executed; destination represents exact source snapshot) |

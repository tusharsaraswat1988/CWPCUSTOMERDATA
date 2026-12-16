# CWP Source Database Backup Report (Phase C)

**Document ID:** `CWP_SOURCE_DATABASE_BACKUP_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16 16:14 +05:30`  
**Status:** **`PASS`**

---

## 1. Snapshot & Archive Verification

| Field | Value |
|---|---|
| **Snapshot Start (UTC)** | `2026-12-16T10:44:09.5677073Z` |
| **Source Identity** | `ep-gentle-flower-aoym4u09.c-2.ap-southeast-1.aws.neon.tech` / `neondb` (`PostgreSQL 18.7`) |
| **Tooling** | `C:\Program Files\PostgreSQL\18\bin\pg_dump.exe` (`--format=custom --no-owner --no-privileges`) |
| **Archive Location** | `<appDataDir>\brain\398e01c9-05fc-4f90-9797-d1e27b147e38\scratch\backups\cwp_prod_snapshot_20261216.dump` *(outside Git repo)* |
| **Archive Size** | `674,213` bytes |
| **`pg_dump` Exit Code** | `0` |
| **`pg_restore --list` Validation** | Exit Code `0` (`729` TOC entries verified) |
| **Export Errors / Warnings** | `0` errors |

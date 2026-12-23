# CWP Phase 11.3 Backup & Recovery Strategy

**Document ID:** `CWP_PHASE_11_3_BACKUP_AND_RECOVERY_STRATEGY`  
**Date (`Asia/Kolkata`):** `2026-12-16`  
**Database Hold Note:** Neon/PostgreSQL access is ON HOLD. Backup and restore have **NOT** been tested.

---

## 1. Separated Recovery Layers

| Layer | Rollback / Recovery Mechanism | Current Readiness |
|---|---|---|
| **Application Code (`server.js`, `services/*`)** | Git revert / Railway deployment rollback to previous commit | **Ready (Procedure Defined)** |
| **Static Assets (`public/admin-react/`, `public/staff-react/`, `public/admin-v2/`)** | Rebuild previous commit (`npm run build:admin`, `npm run build:staff`); Vanilla `/admin` & `/staff` remain intact for immediate fallback | **Ready** |
| **Railway Service Rollback** | Roll back active Railway deployment to prior healthy build | **Procedure Defined** (Railway access not verified) |
| **Database Backup & Restore (Neon PITR)** | Neon branch/PITR snapshot prior to DDL window | **BLOCKED (ON HOLD)** — Neon account & project access unavailable |
| **Schema Rollback (`049`–`056`)** | Restore pre-DDL Neon PITR branch snapshot (additive migrations `049`–`056` are forward-only) | **BLOCKED (ON HOLD)** |
| **Data Recovery (`backfill_49_bookings_vns_hq.sql`, `-₹300` fixes)** | Pre-DML Neon snapshot + `pg_dump` export before execution | **BLOCKED (ON HOLD)** |

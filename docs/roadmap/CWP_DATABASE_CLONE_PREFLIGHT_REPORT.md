# CWP Database Clone — Phase A Preflight Report

**Document ID:** `CWP_DATABASE_CLONE_PREFLIGHT_REPORT`  
**Date (`Asia/Kolkata`):** `2026-12-16 16:13 +05:30`  
**Status:** **`PASS`**

---

## 1. Source vs Destination Verification

| Property | SOURCE (Live CWP Production) | DESTINATION (New Blank Neon) |
|---|---|---|
| **Host** | `ep-gentle-flower-aoym4u09-pooler.c-2.ap-southeast-1.aws.neon.tech` | `ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech` |
| **Database** | `neondb` | `neondb` |
| **PostgreSQL Version** | `PostgreSQL 18.7` (`aarch64-unknown-linux-gnu`) | `PostgreSQL 18.7` (`aarch64-unknown-linux-gnu`) |
| **Encoding / Collation / Ctype** | `UTF8` / `C.UTF-8` / `C.UTF-8` | `UTF8` / `C.UTF-8` / `C.UTF-8` |
| **Database Size** | `17 MB` (`17,883,136` bytes) | `7608 kB` (`7,790,592` bytes) |
| **Extensions** | `pgcrypto (1.4)`, `plpgsql (1.0)` | `plpgsql (1.0)` |
| **Schemas** | `meta`, `neon_auth`, `public` | `public` |
| **User Base Tables** | `94` | `0` (**Genuinely Blank**) |
| **Client TLS Mode** | `sslmode=require&channel_binding=require` (via Neon pooler) | `sslmode=require&channel_binding=require` (via Neon pooler) |

---

## 2. Gate Checks

- **Source Identity Verified:** `meta.schema_migrations`, `public.addon_service_applicability`, `public.addons`, `public.admin_security_events`, `neon_auth.*` confirm this is the live CWP production database.
- **Destination Blank Verified:** `0` user tables across `public` schema (`tableCount: 0`). Safe to proceed to Phase B inventory and Phase C backup.
- **Local PostgreSQL Native Tools:** `C:\Program Files\PostgreSQL\18\bin\pg_dump.exe` and `pg_restore.exe` (matching PostgreSQL 18.7) verified present.

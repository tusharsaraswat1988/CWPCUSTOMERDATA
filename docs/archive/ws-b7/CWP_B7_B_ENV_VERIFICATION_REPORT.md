# CWP — B7-B Task 2: Static DB-DEV Configuration Verification Report

**Date:** 2026-12-22  
**Method:** Offline Node.js URL & guard inspection against `.env` (Zero database connections opened; zero credentials printed)  
**Verdict:** **ENV REMEDIATION PASS**

---

## 1. Host & Database Verification Results

| `.env` Variable | Expected Pool Mode | Verified Hostname | Database | Retired Host Absent | Status |
|---|---|---|---|---|---|
| `DATABASE_URL` | Pooled (`-pooler.`) | `ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech` | `neondb` | Yes | **PASS** |
| `DATABASE_URL_UNPOOLED` | Unpooled (no `-pooler`) | `ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech` | `neondb` | Yes | **PASS** |
| `DB_DEV_DATABASE_URL` | Pooled (`-pooler.`) | `ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech` | `neondb` | Yes | **PASS** |
| `DB_DEV_DATABASE_URL_UNPOOLED` | Unpooled (no `-pooler`) | `ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech` | `neondb` | Yes | **PASS** |
| `TEST_DATABASE_URL` | Pooled (`-pooler.`) | `ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech` | `neondb` | Yes | **PASS** |

---

## 2. Guard & Resolver Static Checks

Executed statically in-memory (no `pg.Client` or `pg.Pool` connection opened):

| Guard / Resolver | Input | Result |
|---|---|---|
| `lib/testDbGuard.js` → `assertSafeTestDatabaseUrl` | `DB_DEV_DATABASE_URL_UNPOOLED` | **PASS** (`host=ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech`, `db=neondb`) |
| `lib/testDbGuard.js` → `resolveVerifiedTestDatabaseUrl` | `TEST_DATABASE_URL` + `DB_DEV_DATABASE_URL_UNPOOLED` | **PASS** (`host=ep-weathered-frost-bi6gwflo-pooler.c-5.ap-southeast-1.aws.neon.tech`, `db=neondb`) |
| `db/connectionResolver.js` → `resolveDatabaseConfig` | `DATABASE_URL` + `DATABASE_URL_UNPOOLED` | **PASS** (`isConfigured=true`, `isNeon=true`, `db=neondb`) |
| `lib/startupSafety.js` → `classifyDatabaseTarget` | Resolved `dbConfig` + `.env` | **PASS** (`classification=DEVELOPMENT`, `isProductionDb=false`, `sanitizedHost=ep-wea***.c-5.ap-southeast-1.aws.neon.tech`) |

---

## 3. Explicit Non-Mutation Confirmation

- **Production database:** Untouched.
- **`.env.prod*` files:** Never accessed, read, or modified.
- **All databases (including DB-DEV):** Untouched; zero database connections opened.
- **Railway & Google Sheets:** Untouched.
- **DDL / DML:** None executed.

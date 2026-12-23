# CWP Final Railway Cutover Report

**Document ID:** `CWP_FINAL_RAILWAY_CUTOVER_REPORT`  
**Cutover Completed At (`Asia/Kolkata`):** `2026-12-16 18:35 +05:30` (`2026-12-16T13:03:12Z`)  
**Railway Workspace / Project:** `BIDWAR's Projects` / `CWP DETAILERS PROD` (`b235e7c0-a6bf-4940-9196-fbade39540c4`)  
**Environment / Service / Domain:** `production` (`4d991359-9924-4529-a523-bd8de7e6bdb4`) / `Cwpdetailers` (`52075d79-293f-49f5-8a3c-ac5fcccd8136`) / `https://cwpdetailers.in`  
**Status:** **`CUTOVER_EXECUTED_AND_HEALTHY`**

---

## 1. Pre-Cutover Railway & Database Timeline

1. **Prior Active Production Deployment (`9109acbc-c28b-4b69-8487-dd91ae790871`):**
   - Deployed at `2026-12-16T11:45:02.528Z` from `main` commit `3067286`.
   - Already switched Railway `DATABASE_URL` from Original Production Neon (`ep-gentle-flower-aoym4u09`) to **New Neon (`ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech` / `neondb`)**.
2. **Pre-Cutover Incremental Database Synchronization:**
   - Transferred the `5` missing `PRODUCTION_ONLY` rows (`staff_locations` `3`, `staff_stoppages` `1`, `staff_tracking_events` `1`) from `ep-gentle-flower-aoym4u09` into `ep-round-glitter-bias6ik4`.
   - Preserved all post-`11:45:02Z` live writes on `ep-round-glitter-bias6ik4` (including `STF01` checkout + Cloudinary photo `yn2geizbwat2op3qlxey.jpg`), Case A (`0f1fa1c3`), Case B (`1b38c473`), and `STF01`/`STF02`/`STF04` device locks.
   - Executed owner-approved `VNS-HQ` backfill (`49` bookings, `null_bu = 0`) and dependency-safe `NEW_NEON_ONLY_UAT` cleanup inside one atomic transaction (`8` triggers verified re-enabled).

---

## 2. Environment Variable & Credential Configuration

| Variable / Secret Group | Configuration Status | Verification Notes |
|---|---|---|
| `DATABASE_URL` / `DATABASE_URL_UNPOOLED` | **New Neon (`ep-round-glitter-bias6ik4`)** | Confirmed via Railway startup log `DB Host: ep-rou***.c-5.ap-southeast-1.aws.neon.tech` and `Database: neondb (NEON_POOLED \| PRODUCTION)` |
| `ALLOWED_ORIGINS` | **Set to `https://cwpdetailers.in`** | Applied via Railway `set-variables`; wildcard `*` disabled in production |
| `ADMIN_PASSWORD` | **Configured** | Confirmed via startup log `[OK] Admin Password: Configured` & live admin login `200` |
| `CLOUDINARY_*` | **Connected** | Confirmed via startup log `[OK] Cloudinary Status: Connected` & `/health` `cloudinary: true` |
| `GOOGLE_MAPS_API_KEY` / `VAPID_*` | **Configured on `production`** | Retained existing production credentials per owner cutover authorization (A3); credential rotation queued post-stabilization |

*(No secrets or connection strings are exposed in logs or reports.)*

---

## 3. Git & Railway Deployment Progression

| Deployment ID | Git Commit (`main`) | Created (UTC) | Status | Outcome / Purpose |
|---|---|---|---|---|
| `aa467bbd-f932-4f1b-9de2-a07c9d4185e9` | `e54822c` | `12:50:39Z` | `REMOVED` | Crashed at startup on Linux LF vs Windows CRLF checksum formatting on migration `049`; zero DB mutation occurred |
| `21c533aa-8870-40d0-8112-3f6b1b2b1115` | `4040927` | `12:52:15Z` | `SUCCESS` (previous) | Added bidirectional CRLF/LF checksum matching; passed `001`–`057` boot checks (`can roll back`) |
| **`ca290b64-a4cf-4315-8b13-018a922d11d5`** | **`2cab795`** | **`13:02:53Z`** | **`SUCCESS` (LIVE)** | Added forward-only migration `058_widen_audit_logs_action.sql` (`VARCHAR(20)` -> `VARCHAR(100)`) + `auditLogsRepo.js` `.slice(0, 100)` after live smoke testing caught legacy schema truncation on `BOOKING_CREATED_AND_ASSIGNED` |

---

## 4. Verified Startup & Migration Logs (`ca290b64-a4cf-4315-8b13-018a922d11d5`)

- Region: `asia-southeast1-eqsg3a`, Replica `sin (a99167c1)`
- `[Migration Lock] Advisory lock (742190, 1001) acquired.` -> `[Connected Database]: neondb`
- `001` & `033` historical checksum exceptions accepted (`32887c02ef07`, `5098e6593840`)
- `034`–`057` verified with normalized checksums; `058_widen_audit_logs_action.sql` applied
- `[Sequences]: All public database sequences synchronized successfully.`
- `ALL MIGRATIONS COMPLETED SUCCESSFULLY`
- `[Bootstrap] Auto-migration skipped (DISABLED_BY_DEFAULT).`
- `[Scheduler] DCC startup catch-up complete (expired=0, reconciledStops=0, purgedJobs=0, generated=8)`
- `Railway get-status`: `Cwpdetailers [SUCCESS]`, `No pending (staged/applying) work.`

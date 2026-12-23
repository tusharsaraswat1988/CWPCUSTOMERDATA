# CWP Credential Rotation and Security Plan

**Document ID:** `CWP_CREDENTIAL_ROTATION_AND_SECURITY_PLAN`  
**Date (`Asia/Kolkata`):** `2026-12-16 17:58 +05:30`  
**Execution Status:** **PREPARED / NOT EXECUTED** (Credential rotation prohibited until explicit owner cutover authorization)  

---

## 1. Credential & Secret Consumer Inventory (Zero Secrets Exposed)

| Credential Purpose | Environment | Consumer(s) | Rotation Dependency | Verification Method | Rollback Method |
|---|---|---|---|---|---|
| **Production Target DB `neondb_owner` (`DATABASE_URL` / `DATABASE_URL_UNPOOLED`)** | Neon Production Target & Railway Production | `db/connectionResolver.js`, `db/index.js` (`pg.Pool`), `migrations/migrate.js`, `server.js` | Rotate in Neon Console **before** updating Railway `DATABASE_URL` | `GET /health` returns `databaseHealthy: true` + `SELECT 1` via new connection | Keep previous Neon password/URL active during 24–48h rollback window or revert Railway `DATABASE_URL` |
| **Original Production Neon `neondb_owner`** | Original Production Neon (`ep-gentle-flower-aoym4u09`) | Legacy Railway Production (until cutover), read-only verification scripts | **Do NOT revoke/rotate until 24–48h post-cutover stability** | Read-only `BEGIN READ ONLY` connectivity check | N/A (retained as rollback target during cutover window) |
| **Dev Neon `neondb_owner`** | New Neon Dev (`ep-round-glitter-bias6ik4`) | Local `.env` (`E:\CWP DATA APP\cwp customer data app\.env`) | Independent of production; rotate when rotating shared dev/prod credentials | `node -e` `db.healthCheck()` | Update local `.env` with previous or newly generated Neon password |
| **`ADMIN_PASSWORD`** | Railway Production & Local `.env` | `services/authService.js`, `services/adminSecurityService.js` | Update in Railway Variables; invalidates active admin password-based login | `POST /api/v1/auth/admin/login` (or `/api/auth/login`) returns `200` + sets `cwp_adm_sess` | Restore previous `ADMIN_PASSWORD` in Railway Variables |
| **`CLOUDINARY_API_KEY` / `CLOUDINARY_API_SECRET`** | Railway Production | `server.js` / `services/mediaSecurityService.js` | Update Railway Variables if rotated in Cloudinary Console | Upload test image in staging/prod smoke test | Restore previous key/secret in Cloudinary & Railway |
| **`GOOGLE_MAPS_API_KEY`** | Railway Production | Admin Fleet Tracking (`server.js` config) | Restrict HTTP referrer to `https://cwpdata.up.railway.app/*` (or custom domain) | Load Admin Fleet map without console key error; fallback is Leaflet/OSM | Restore previous restricted key |
| **`VAPID_PUBLIC_KEY` / `VAPID_PRIVATE_KEY`** | Railway Production (optional) | `services/adminPushService.js` | Rotating invalidates existing browser push subscriptions | Re-subscribe in Admin PWA and send test push | Restore previous VAPID pair |
| **CI/CD Secrets (GitHub Actions)** | GitHub Repository | None (`.github/` directory does not exist in repo) | N/A | Verified `.github/` absent | N/A |
| **Local Legacy Files (`.env`, `.env.prod.txt`)** | Local Workstation (`E:\CWP DATA APP\`) | Local developer only (gitignored) | Archive/shred `.env.prod.txt` only **after** cutover & rotation complete | Confirm `git status` shows ignored; no secrets in repo | N/A |

---

## 2. Six-Step Controlled Rotation Sequence (Execute Only at Cutover)

1. **Create Replacement Credentials:**
   - Generate new strong `neondb_owner` password in Neon Console for the clean production target database.
   - Generate new strong `ADMIN_PASSWORD` (and any optional Cloudinary/Maps keys if scheduled).
2. **Update Approved Consumers:**
   - Update Railway Production service variables (`DATABASE_URL`, `ADMIN_PASSWORD`, `ALLOWED_ORIGINS=https://cwpdata.up.railway.app`, `NODE_ENV=production`).
   - Update local `.env` if needed for authorized post-cutover verification.
3. **Verify New Connections:**
   - Confirm `db/index.js` (`pg.Pool`, `ssl: { rejectUnauthorized: true }`) connects cleanly to the new Neon pooler host.
   - Confirm `/api/v1/finance/reconcile` and `/api/v1/command-centre/overview` return `HTTP 200` with `persistenceMode: "postgresql"`.
4. **Revoke Old Credentials Only After Successful Validation:**
   - Only after 24–48 hours of verified production stability, rotate/revoke the old `ep-gentle-flower-aoym4u09` password and retire `.env.prod.txt`.
5. **Verify Application Health:**
   - Confirm `GET /health` returns `200`, `databaseHealthy: true`, `provider: "neon_postgresql"`.
   - Confirm Admin login, Staff PIN login (`scrypt:` hashes), and CSRF (`cwp_csrf`) operate normally.
6. **Record Completion Without Recording Secret Values:**
   - Log timestamp, rotated variable names, and verification status in the cutover log — **never** log passwords, tokens, API keys, or full connection strings.

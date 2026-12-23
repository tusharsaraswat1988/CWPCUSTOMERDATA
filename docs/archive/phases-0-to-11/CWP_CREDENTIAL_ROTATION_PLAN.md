# CWP Credential Rotation Plan

**Document ID:** `CWP_CREDENTIAL_ROTATION_PLAN`  
**Date (`Asia/Kolkata`):** `2026-12-16 17:48 +05:30`  
**Execution Status:** **BLOCKED** (Intentionally deferred until owner authorizes final cutover)

---

## 1. Credential & Environment Consumer Inventory (Zero Secrets Printed)

| Asset / Consumer | Location | Variables / Secrets Held | Rotation Action Required |
|---|---|---|---|
| **Original Production Neon (`ep-gentle-flower-aoym4u09`)** | Neon Console (`CWP DATA PRODUCTION`) | `neondb_owner` role password | Rotate password in Neon Console *after* cutover & rollback window closes |
| **New Neon Destination (`ep-round-glitter-bias6ik4`)** | Neon Console (New Project) | `neondb_owner` role password | Rotate password in Neon Console **before** Railway `DATABASE_URL` cutover |
| **Local Workspace `.env`** | `E:\CWP DATA APP\cwp customer data app\.env` (gitignored) | `DATABASE_URL` (new Neon), `NODE_ENV`, `PORT`, `DB_PROVIDER`, `DISABLE_LIVE_SHEETS` | Update `DATABASE_URL` with rotated dev/prod password when authorized |
| **Parent Legacy `.env` & `.env.prod.txt`** | `E:\CWP DATA APP\.env`, `E:\CWP DATA APP\.env.prod.txt` | Old `ep-wild-wave-b3b9l7xf` & old prod `ep-gentle-flower-aoym4u09` URLs, `ADMIN_PASSWORD`, `CLOUDINARY_*`, `GOOGLE_MAPS_API_KEY` | Archive/remove `.env.prod.txt` after cutover & rotation |
| **Railway Production Service** | Railway Service Variables | `DATABASE_URL`, `ADMIN_PASSWORD`, `ALLOWED_ORIGINS`, `CLOUDINARY_*`, `GOOGLE_MAPS_API_KEY`, `NODE_ENV=production` | Update `DATABASE_URL` to rotated new Neon URL at cutover |
| **Application DB Consumers** | `db/connectionResolver.js`, `db/index.js`, `migrations/migrate.js`, `server.js` | Consumes `process.env.DATABASE_URL` (auto-derives `-pooler` vs direct) | Zero code changes needed |
| **Session & Auth Tokens Dependent on DB** | `public.auth_sessions`, `public.admin_users.password_hash`, `public.staff_auth.pin_hash` | `cwp_adm_sess`, `cwp_stf_sess`, `cwp_csrf` | Rotating `ADMIN_PASSWORD` or `DATABASE_URL` invalidates in-memory/cookie sessions cleanly; `scrypt:` hashes in DB remain valid |

---

## 2. Rotation Sequence & Rollback Plan

1. **Pre-Rotation:** Confirm maintenance window and take fresh Neon snapshot of `ep-round-glitter-bias6ik4`.
2. **Rotate New Neon Password:** Reset `neondb_owner` password in Neon Console for `ep-round-glitter-bias6ik4`.
3. **Update Railway `DATABASE_URL`:** Paste rotated `postgresql://neondb_owner:<NEW>@ep-round-glitter-bias6ik4-pooler.c-5.ap-southeast-1.aws.neon.tech/neondb?sslmode=require&channel_binding=require` in Railway Variables.
4. **Verify `/health`:** Confirm `databaseHealthy: true`, `provider: "neon_postgresql"`.
5. **Post-Cutover (After 24–48h Stability):** Rotate `neondb_owner` password on old `ep-gentle-flower-aoym4u09` and `ADMIN_PASSWORD`, and delete local `.env.prod.txt`.
6. **Rollback:** If cutover fails, revert Railway `DATABASE_URL` to the previous `ep-gentle-flower-aoym4u09` URL (kept active during the 24–48h rollback window) and redeploy.

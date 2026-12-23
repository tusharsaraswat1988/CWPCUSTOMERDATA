# CWP Phase B9 — WS-B9.4: Reproducible Build Report

**Date (`Asia/Kolkata`):** 2026-12-22  
**Lockfile:** `package-lock.json` present (`npm ci` compatible).

---

## 1. Toolchain & Key Dependency Versions (`package.json`)

| Component | Version |
|---|---|
| Node.js | `v26.10.0` (engine `>=18.0.0`) |
| npm | `11.19.1` |
| `react` / `react-dom` | `^19.3.1` |
| `vite` / `@vitejs/plugin-react` | `^6.4.6` / `^4.7.0` |
| `tailwindcss` / `@tailwindcss/vite` | `^4.3.5` |
| `@tanstack/react-query` | `^5.108.7` |
| `wouter` | `^3.13.0` |
| `pg` | `^8.23.1` |
| `cloudinary` / `web-push` | `^2.11.0` / `^4.0.0` |

---

## 2. Clean Build & Verification Commands

```bash
npm ci
npm run build:admin      # vite build --config vite.config.js -> public/admin-react/
npm run build:staff      # vite build --config vite.staff.config.js -> public/staff-react/
npm run typecheck:staff  # tsc -p staff-react/jsconfig.json --noEmit
```

- **WS-B9.4 Build Result:** `build:admin` (`2.58s`), `build:staff` (PASS), `typecheck:staff` (`0` errors).
- **Secret Scan of Build Artifacts:** Zero matches for `ep-weathered-frost`, `ep-round-glitter`, `DATABASE_URL`, `ADMIN_SESSION_SECRET`, `CLOUDINARY_API_SECRET`, or `sk_live` across `public/admin-react/assets/*.js` and `public/staff-react/assets/*.js`.

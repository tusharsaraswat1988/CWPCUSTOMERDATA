# CWP Phase B9 — WS-B9.3: Release Candidate Baseline

**Timestamp (`Asia/Kolkata`):** 2026-12-22 12:50 IST  
**Purpose:** Workstream A — Reproducible source-code and build baseline (no release tag or push created).

---

## 1. Git & Environment Baseline

| Item | Observed Value |
|---|---|
| **Branch** | `main` |
| **HEAD Commit** | `76642ab09de7e00f1d3516ee5f5edf8043e15b2c` (`76642ab fix(b8.1): preserve Task 3B.1 auth fixes and align seed_dev_db D-17 roles & scopes`) |
| **Recent Local Commits** | `76642ab`, `1d54015`, `d160ff3`, `7ae2f1b`, `9ff46eb` |
| **Working Tree** | `155` modified/untracked/deleted entries (includes WS-B8.2/B8.4 code changes, rebuilt `public/admin-react/*` and `public/staff-react/*` assets, Phase B8/B9 reports, and new test suites) — **all preserved** |
| **Node.js / npm** | `v26.10.0` / `npm 11.19.1` |
| **Lockfile** | `package-lock.json` present (`True`) |
| **Build Config** | `vite.config.js` (Admin -> `public/admin-react/`), `vite.staff.config.js` (Staff -> `public/staff-react/`), `staff-react/jsconfig.json` |

---

## 2. Reproducible Build Verification

- `npm run build:admin`: **PASS** (`8.29s`, 129 modules, 0 errors)
- `npm run build:staff`: **PASS** (`2.29s`, 106 modules, 0 errors)
- `npm run typecheck:staff`: **PASS** (`0` TypeScript errors)

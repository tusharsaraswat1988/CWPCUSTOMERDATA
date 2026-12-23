# CWP Phase B9 — WS-B9.4: Release Acceptance Checklist

**Date (`Asia/Kolkata`):** 2026-12-22

| Gate | Status | Evidence |
|---|---|---|
| Working-tree changes inventoried & preserved (`165` entries) | **PASS** | `CWP_B9_4_GIT_WORKTREE_RELEASE_INVENTORY.md` |
| `npm run build:admin`, `build:staff`, `typecheck:staff` pass | **PASS** | `2.58s`, `1.81s`, `0` errors |
| Build artifacts free of server secrets | **PASS** | Zero matches in `public/*-react/assets/*.js` |
| WS-B9.3 `16/16` sequential regression suites pass | **PASS** | `CWP_B9_3_REGRESSION_LOCK_REPORT.md` |
| Approved policies (`D-08`, `D-09`, `D-17`, `D-18`) verified | **PASS** | `CWP_B9_2_FINAL_REPORT.md` |
| Unresolved policies (`D-12`, `D-13`, `D-01`/`D-02`/`D-19`/`D-20`, `D-10`) fail-closed | **PASS** | `CWP_B9_3_FAIL_CLOSED_POLICY_ACCEPTANCE.md` |
| Immutable Git release commit & tag created | **PENDING OWNER** | Uncommitted working tree must be committed by owner before tagging |
| Blocking owner policy decisions (`D-12`, `D-13`, Solar, `D-10`) | **PENDING OWNER** | `CWP_B9_4_OPEN_DEPENDENCIES.md` |
| App-to-DB co-location in `ap-southeast-1` | **PENDING INFRA** | `CWP_B9_4_DEPLOYMENT_ARCHITECTURE_READINESS.md` |

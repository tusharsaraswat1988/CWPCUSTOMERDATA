# CWP Phase 9 — Staff PWA Coexistence & Rollback Plan

## 1. Controlled Coexistence
- **Vanilla Staff PWA (`/staff`):** Remains 100% intact (`Index.html`, `public/js/staff-portal.js`, `public/js/staff-attendance.js`, `/sw.js`, `/manifest.json`).
- **React Staff PWA (`/staff/react`):** Served independently by `server.js` with its own manifest (`/staff/react/manifest.json`), scoped SW (`/staff/react/sw.js`), and IndexedDB database (`cwp_staff_react_offline_v1`).
- **Zero Conflicting Service Workers:** `sw.js` bypasses `/staff/react/` and `/staff-react/`; `staff-react/public/sw.js` bypasses `/staff`, `/sw.js`, `/admin*`, and `/api*`.
- **Bidirectional Switch:** `ProfilePage.jsx` provides a `Switch to Classic Staff App` link (`/staff`), sharing the `cwp_stf_sess` HttpOnly cookie.

## 2. Instant Rollback
1. Remove `isReactStaffRoute`, `/staff/react/manifest.json`, and `/staff/react/sw.js` handlers in `server.js`.
2. Users automatically continue using `/staff` (`Index.html`) with zero database or authentication impact.

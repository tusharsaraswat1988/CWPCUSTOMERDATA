# CWP Phase 9 — React Staff PWA Architecture

**Stack:** React 19, Vite 6 (`vite.staff.config.js`), Tailwind CSS v4, Wouter (`/staff/react`), TanStack React Query v5, IndexedDB (`cwp_staff_react_offline_v1`)  
**Source Root:** `staff-react/` -> **Build Output:** `public/staff-react/`

## 1. Isolation & Coexistence
- **Admin Isolation:** `staff-react/` imports zero Admin modules or routes.
- **Scoped Service Worker:** `/staff/react/sw.js` (`Service-Worker-Allowed: /staff/react`, cache `cwp-staff-react-v1.0.0`). Vanilla `/sw.js` explicitly bypasses `/staff/react/*` and `/staff-react/*`.
- **Dedicated Manifest:** `/staff/react/manifest.json` (`start_url: "/staff/react"`, `scope: "/staff/react"`, `#0E141B` Midnight Navy theme).

## 2. Module Layout
```text
staff-react/
├── index.html
├── public/
│   ├── manifest.json
│   └── sw.js
└── src/
    ├── main.jsx                  # Registers /staff/react/sw.js
    ├── App.jsx                   # QueryClient, Toast, StaffAuth, SyncProvider, Wouter
    ├── styles/tokens.css         # #0E141B, #05EAF5, #F5F7FB + touch-target tokens
    ├── lib/
    │   ├── apiClient.js          # cwp_stf_sess cookie + cwp_stf_csrf X-CSRF-Token
    │   ├── offlineStore.js       # IndexedDB authorizedRoster + durable syncQueue
    │   ├── staffAuthContext.jsx  # Cookie-verified auth, inactive/401 recovery
    │   └── syncEngine.jsx        # Online/offline dispatch, batch syncCompletions
    ├── hooks/useStaffRoster.js   # Server roster + scrubbed offline cache fallback
    ├── components/ui.jsx         # Mobile-first Button, Card, Dialog, Input, Select, StatusBadge
    ├── shell/
    │   ├── StaffLoginGate.jsx    # PIN auth gate
    │   └── StaffShell.jsx        # Top status bar, offline banner, 4-tab bottom nav
    └── modules/
        ├── TodayPage.jsx         # Identity, attendance status, progress, next stop, sync card
        ├── JobsPage.jsx          # Daily Route (DCC) + Service Jobs + Proof + Exceptions
        ├── AttendancePage.jsx    # Check-In/Out with photo + GPS + offline queueing
        └── ProfilePage.jsx       # Capabilities, Sync Queue Inspector, History, Switch to Classic
```

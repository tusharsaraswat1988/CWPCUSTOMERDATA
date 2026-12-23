# CWP Phase 8 — Frontend Architecture

**Stack:** React 19 (`19.3.1`), Vite (`6.4.6`), Tailwind CSS v4 (`@tailwindcss/vite`), Wouter (`3.x`), TanStack React Query (`5.x`)  
**Source Root:** `admin-react/`  
**Build Output:** `public/admin-react/` (served by `server.js` at `/admin/react` and `/admin-react/assets/*`)

---

## 1. Directory Structure

```text
admin-react/
├── index.html
└── src/
    ├── main.jsx
    ├── App.jsx                   # QueryClientProvider, ToastProvider, AuthProvider, Wouter Router
    ├── styles/
    │   └── tokens.css            # Tailwind v4 + M3 & CWP brand tokens
    ├── lib/
    │   ├── apiClient.js          # Centralized /api & /api/v1/* transport, CSRF, 401/403 lockout
    │   └── authContext.jsx       # HttpOnly cookie session + D-17 role/permissions hydration
    ├── components/ui/            # Reusable M3 design system components
    │   ├── Button.jsx
    │   ├── Card.jsx
    │   ├── DataTable.jsx
    │   ├── Dialog.jsx            # Native <dialog> modal & drawer
    │   ├── ErrorBoundary.jsx
    │   ├── Input.jsx
    │   ├── StatusBadge.jsx
    │   ├── Tabs.jsx
    │   └── Toast.jsx
    ├── shell/
    │   ├── AdminShell.jsx        # Responsive dark navy sidebar, header, search, SSE indicator
    │   ├── LoginGate.jsx         # Accessible sign-in + CAPTCHA challenge support
    │   ├── VanillaBridgePage.jsx # Controlled coexistence bridge for unmigrated modules
    │   └── routeRegistry.js      # Lazy route definitions + D-17 permission metadata
    └── modules/                  # Lazy-loaded business modules
        ├── DashboardPage.jsx
        ├── CustomersPage.jsx
        ├── LeadsPage.jsx
        ├── CataloguePage.jsx
        └── PricingPackagesPage.jsx
```

---

## 2. Key Architectural Guarantees

1. **Zero Backend Rewrite:** All calls target existing `POST /api` actions and `/api/v1/*` endpoints.
2. **Code Splitting:** Every React business module is loaded via `React.lazy()` and emitted as an independent Vite chunk.
3. **Shared Security Model:** Uses HttpOnly `cwp_adm_sess` cookie and `X-CSRF-Token` (`cwp_csrf`), never storing tokens in `localStorage` or `sessionStorage`.
4. **D-17 Permission-Aware Navigation:** `AuthProvider` hydrates `permissions[]` from `GET /api/v1/auth/session` and gates both sidebar visibility and route rendering (`AccessDenied` fallback), while backend RBAC remains authoritative.
5. **No Duplicated Business Logic:** Pricing quotes in `PricingPackagesPage` delegate directly to `POST /api/v1/catalogue/pricing/quote`.

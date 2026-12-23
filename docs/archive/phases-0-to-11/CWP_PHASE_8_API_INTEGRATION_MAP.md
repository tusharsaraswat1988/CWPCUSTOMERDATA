# CWP Phase 8 — API Integration Map

## 1. Authentication & Session
- `POST /api` (`action: 'verifyAdminSession'`): Checks `cwp_adm_sess` HttpOnly cookie, returns `valid`, `user`, `csrfToken`.
- `POST /api` (`action: 'verifyAdminPassword'`): Authenticates admin, sets `cwp_adm_sess` + `cwp_csrf`, handles CAPTCHA challenge.
- `POST /api` (`action: 'getAdminCaptcha'`): Fetches CAPTCHA challenge on rate-limit/lockout.
- `POST /api` (`action: 'logoutAdmin'`): Clears server session.
- `GET /api/v1/auth/session`: Hydrates `D-17` `role`, `isSuperadmin`, `permissions[]`, and `scope`.

## 2. Migrated React Module APIs
| React Module | Endpoints / Actions Consumed |
|---|---|
| `AdminShell` | `GET /api/admin-realtime-stream` (SSE), `POST /api` (`getAllCustomers`, `getLeads`) |
| `DashboardPage` | `POST /api` (`getDashboardSummary`, `getAllCustomers`, `getLeads`, `getStaffList`) |
| `CustomersPage` | `POST /api` (`getAllCustomers`, `getStaffList`, `getAllRoutes`, `getPackages`, `saveCustomer`, `updateCustomer`, `deleteCustomer`, `getCustomerProfile`, `getCustomerServiceJobs`, `saveSolarInstallation`, `deleteSolarInstallation`, `saveCustomerLocation`, `deleteCustomerLocation`) |
| `LeadsPage` | `POST /api` (`getLeads`, `saveLead`, `updateLead`, `updateLeadStage`, `addLeadNote`, `convertLead`) |
| `CataloguePage` | `POST /api` (`getServices`, `saveService`, `deleteService`, `getAddons`, `saveAddon`, `deleteAddon`) |
| `PricingPackagesPage` | `POST /api` (`getPackages`, `savePackage`), `POST /api/v1/catalogue/pricing/quote` |

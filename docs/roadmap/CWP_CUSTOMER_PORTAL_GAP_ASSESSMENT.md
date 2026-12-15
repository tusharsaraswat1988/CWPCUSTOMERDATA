# CWP Customer Portal Gap Assessment

**Document ID:** `CWP_CUSTOMER_PORTAL_GAP_ASSESSMENT`  
**Date:** 2026-12-16 (Asia/Kolkata `+05:30`)  
**Authority:** [`CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md`](file:///d:/cwp%20customer%20data%20app/CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md) v1.2 (Sections 2.2, 4.2, 5, 7, 9, 12.6, 19.1, 20)  
**Scope:** Strictly investigative assessment of existing customer-facing capabilities; zero Customer Portal implementation performed.

---

## 1. Executive Summary

- **Current Reality:** CWP currently has **no authenticated Customer Portal**. Root `/` and `/home` (`server.js:10676-10692`) serve a static Vanilla HTML/JS marketing website (`public/home.html`, `public/js/home.js`, `public/css/home.css`) plus `/careers` (`public/careers.html`, `public/js/careers.js`).
- **Lead Capture Only:** The "Book Doorstep Service" modal (`public/home.html:715-752`, `public/js/home.js:1229-1277`) captures a public lead via `POST /api/leads` and opens a `https://wa.me/917054007733?...` deep link. It does **not** authenticate a customer, look up assets, check slots, create a booking, or display invoices/balances.
- **Unreachable Backend Self-Scope Stubs:** Although `services/orgScopeService.js:186-189` defines role `customer` (`portal.self.read`, `portal.self.request`), `routes/v1/contractsRouter.js:44-58` exposes `GET /api/v1/contracts/my`, and `routes/v1/financeRouter.js:57-74` exposes `GET /api/v1/finance/my`, **`server.js:10551-10578` restricts `/api/v1/*` authentication strictly to `actor: 'admin_or_staff'` (`resolveAdminSession, resolveStaffSession`)**. There is **zero customer login, OTP, cookie, or session mechanism** anywhere in `server.js` or `services/securityPolicyService.js`.
- **Source of Truth Alignment:** `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` §15 does **not** define a dedicated Customer Portal phase (it prioritizes Admin and Staff apps first, while `CWP_IMPLEMENTATION_ROADMAP.md` reserved an optional Phase 10 `CUST-P10` slot). Building a Customer Portal therefore requires **explicit owner authorization and product scoping** (`CUST-P10`).

---

## 2. Feature-by-Feature Gap Assessment

Classification Legend: `Existing and functional` | `Existing but incomplete` | `Existing but unsafe` | `Missing` | `Requires business decision`

| Feature Area | Classification | Verified Current State & Code Evidence | Gaps & Risks |
|---|---|---|---|
| **1. Customer Login / Authentication** | **Missing** *(and Requires Business Decision)* | `server.js:10555-10570` & `services/securityPolicyService.js` only resolve `admin` and `staff` sessions. Zero customer OTP, password, or magic-link endpoints or `customer_sessions` table exist. | Need decision on auth method (mobile OTP via SMS/WhatsApp once Workstream A is ready vs PIN/password) and session cookie design (`cwp_cust_sess` + CSRF). |
| **2. Customer Dashboard** | **Missing** | `/` and `/home` (`server.js:10679-10691`, `public/home.html`) render public marketing content only. No `/portal` or `/customer` route exists in `server.js`. | No customer home screen showing active plans, upcoming cleans/visits, or dues. |
| **3. Customer Profile & Asset Management** | **Missing** | Customers, vehicles, solar installations, and service locations are managed solely by Admin (`CustomersPage.jsx`, `v2-customers.js`, `POST /api` actions `getCustomerProfile`, `saveCustomerLocation`, `saveVehicle`, `saveSolarInstallation`). | No customer self-view or edit/request flow for addresses, vehicles, or solar panel counts (note: panel count edits must remain audit-protected/admin-verified per SOT §4.3). |
| **4. Customer Booking Functionality** | **Existing but incomplete** *(Lead capture masquerading as booking)* | `public/home.html:715-752` & `public/js/home.js:1229-1277` display "Book Doorstep Service", post to `POST /api/leads`, and redirect to WhatsApp. Pending `UX-P1D-COPY` (`public/home.html:720`) notes wording overpromises instant booking. | No real slot availability check, asset selection, package/quote calculation, or canonical booking creation (`unifiedBookingService.js` is in-memory and Admin-only). |
| **5. Service / Package Visibility** | **Existing but incomplete** | `public/js/home.js:120-136` fetches `GET /api/public/homepage-config` (`homepageConfigService.js`) to display indicative Varanasi Car Care & Solar rates and offers. | Not city-isolated (`Varanasi` vs `Noida` SOT §2.2), not driven by versioned `catalogueService` / `pricingService` (`052` unexecuted), and does not show customer-specific eligible packages. |
| **6. Contract & Entitlement Visibility** | **Missing** *(Backend stub unreachable)* | `routes/v1/contractsRouter.js:44-58` (`GET /api/v1/contracts/my`) & `:76` (`GET /api/v1/contracts/:id`) check `portal.self.read` on **in-memory** `contractService`, **but** `server.js:10557` blocks non-admin/non-staff actors before reaching `/api/v1/*`. | No customer auth, no PostgreSQL persistence (`052`/`054`), and no UI for remaining wash/solar credits, DCC cycle status, or expiry dates. |
| **7. Booking & Work History** | **Missing** | `GET /api/v1/bookings/*` (`routes/v1/bookingsRouter.js`) has no `/my` customer self-scope route; `getCustomerServiceJobs` & `getCustomerProfile` in `server.js` are `actor: 'admin'` only (`securityPolicyService.js:135,159`). | Customers cannot view completed DCC cleans, proof photos, or special-job history in-app. |
| **8. Invoice & Payment History** | **Missing** *(Backend stub unreachable)* | `routes/v1/financeRouter.js:57-74` (`GET /api/v1/finance/my`) checks `portal.self.read` on **in-memory** `receivablesService`, unreachable because `server.js:10557` rejects customers. | No GST invoice download/view (`055` unexecuted) or payment receipt history in UI; `public/js/home.js:1142` currently claims official GST invoices are provided (pending `UX-P1D-COPY`). |
| **9. Outstanding Balance** | **Missing** *(Backend stub unreachable)* | `GET /api/v1/finance/my` computes receivables summary from in-memory store; `bookings.due_amount` exists in PostgreSQL (`paymentsRepo.js`), exposed only to Admin. | Customers cannot view live outstanding dues or ageing. |
| **10. Payment Recording / Confirmation Workflow** | **Missing** *(and Requires Business Decision)* | SOT §9.1 confirms **no payment gateway yet** (manual confirmation by Admin; Workstream C planned in Phase 15). `recordPayment` (`securityPolicyService.js:312`) is `admin_or_staff` only. | Requires decision whether customers can submit manual UPI UTR/reference claims (`pending_verification`) before Workstream C, or view-only until Phase 15 payment gateway. |
| **11. Customer Cancellation / Rescheduling** | **Missing** *(and Requires Business Decision)* | Cancellation/reschedule actions (`cancelBooking`, `cancelSpecialJob`, `POST /api/v1/bookings/:id/cancel`) are Admin/Staff-only. `public/js/home.js:1136-1137` describes WhatsApp-based pause/cancel policy. | Requires business rules (`D-06`, `D-13`: cutoff windows, mobilization fees, self-reschedule limits vs request-only). |
| **12. Customer Communication Preferences** | **Missing** *(Future Workstream A)* | `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` §19.1.4 plans `communication_preferences` (`en`/`hi`, WhatsApp/SMS/email opt-in/opt-out) in Phase 12. | Not implemented in core Phases 1–11; depends on Phase 12/13 (`D-14, D-25`). |
| **13. Existing Customer APIs** | **Existing but incomplete** | Public unauthenticated endpoints: `GET /api/public/homepage-config`, `POST /api/leads`, `POST /api/careers/apply`. Self-scope stubs: `GET /api/v1/contracts/my`, `GET /api/v1/finance/my` (unreachable due to `admin_or_staff` gate + in-memory stores). | Missing `/api/v1/portal/auth/*`, `/api/v1/crm/me`, `/api/v1/bookings/my`, `/api/v1/catalogue/public` (city-scoped). |
| **14. Customer-Specific AuthZ & Ownership Enforcement** | **Existing but incomplete** | `orgScopeService.js:186-189` defines `customer` permissions (`portal.self.read`, `portal.self.request`) and scopes queries by `scope.customerId` in `contractsRouter` / `financeRouter`. | Missing `customerId` ownership enforcement in `bookingsRouter`, `catalogueRouter` (`/entitlements/customer/:customerId` currently checks `crm.customers.read`), and `server.js:10557` lacks customer session resolution (`IDOR` surface if partially wired without strict `scope.customerId` filters). |
| **15. Existing Customer UI & Technical Condition** | **Existing and functional** *(strictly as public marketing site)* | `public/home.html` (777 lines), `public/js/home.js` (1,295 lines), `public/css/home.css`, `public/careers.html` (689 lines), `public/js/careers.js`. Clean M3-styled static pages with zero legacy `app.js` coupling. | Well-suited as SEO marketing pages, **not** an authenticated stateful app; minor copy drift (`UX-PUB-01`) pending `UX-P1D-COPY`. |

---

## 3. Architectural Recommendation

**Recommendation: Option 1 + Option 3 Hybrid — RETAIN `public/home.html` & `public/careers.html` as public SEO marketing pages, and DO NOT migrate `home.html` to React; only build a NEW React Customer Portal (`/portal`) AFTER Phases 2–8 PG persistence stabilizes and owner explicitly authorizes `CUST-P10`.**

### Evidence & Reasons

1. **Public Marketing Pages Should Be Retained & Incrementally Improved (Not Rewritten in React):**
   - `public/home.html` + `public/js/home.js` + `public/careers.html` are lightweight, SEO-optimized (`seoConfig.js`, `/robots.txt`, `/sitemap.xml`), already decoupled from legacy `app.js`/`style.css`, and serve unauthenticated acquisition cleanly. Rewriting static marketing/SEO pages into a client-rendered React SPA would hurt initial load/crawlability with zero operational benefit.
   - Incremental improvements needed on `public/home.html`/`home.js`: (a) apply `UX-PUB-01` copy fix upon `UX-P1D-COPY` approval, and (b) eventually source city-specific indicative rates from PostgreSQL-backed `catalogueService` (`D-16`/Phase 3 PG wiring).
2. **A Customer Portal Must Be Built Fresh in React (When Authorized) — Not Hacked Into `home.html`:**
   - Authenticated customer workflows (OTP login, multi-asset dashboard, booking/reschedule, live entitlement ledger, GST invoice PDFs, payment history, and later Workstream C payment links) require stateful session/CSRF handling, TanStack Query caching, strict `scope.customerId` IDOR isolation, and city-scoped visibility (Noida vs Varanasi).
   - Building this inside `public/home.html` (Vanilla DOM manipulation) would recreate the maintenance issues Admin V2 had before React.
3. **Why Not Start Customer Portal Now:**
   - `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md` §15 prioritizes Admin (`Phase 10`) and Legacy Retirement (`Phase 11`) ahead of optional customer self-service, and explicitly warns against unapproved scope expansion (`§22`).
   - Phases 3–6 backend engines (`/api/v1/catalogue`, `/bookings`, `/contracts`, `/finance`) are currently **in-memory** (`052`–`055` unexecuted), and Workstream A SMS/WhatsApp OTP (`Phase 12/13`) is a future phase — meaning an OTP-based Customer Portal has unresolved auth-channel and persistence dependencies (`D-21`, `D-22`, `CUST-P10`).

---

## 4. Prerequisites Before Any Customer Portal Work Starts

1. Explicit owner scope authorization (`CUST-P10`) defining Phase 1 vs Phase 2 Customer Portal features (read-only vs booking/cancel/payment-claim).
2. PostgreSQL persistence (`050`–`055` + repos) live for CRM, Catalogue, Bookings, Contracts, and Finance.
3. Dedicated Customer Auth specification (OTP delivery channel dependency vs PIN/password, `cwp_cust_sess` HttpOnly cookie + CSRF, rate limiting, and `server.js` `resolveAuthContext` extension).
4. Resolution of business rules `D-06` (customer skip/reschedule), `D-13` (cancellation fees/refunds), and `D-14` (notifications/reminders).

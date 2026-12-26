# CWP Customer Data — Re-Architecture & Rework Source of Truth

**Document type:** Living Product Requirements + Architecture Baseline + Re-Architecture Control Document  
**Status:** Approved business requirements and target direction; future integrations planned (not currently implemented); implementation baseline pending local code audit  
**Version:** 1.2  
**Date:** 15 December 2026  
**Repository:** https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA  
**Project:** CWP Customer Data / CWP MINOR App  
**Business:** CWP Detailers & Motors / Klean Solar  
**Primary operating context:** Varanasi, India; multi-city architecture must remain possible.

---

## 0. Document authority, purpose and change control

This document consolidates the business requirements, decisions, technical direction, known architecture context, audit observations, risks and planned rework discussed so far. It is intended to be the **single working source of truth** during discovery, gap analysis, architecture design, phased implementation, verification and eventual legacy retirement.

It must be used to prevent requirements, edge cases, business rules and technical constraints from being lost during handoffs between ChatGPT, Antigravity (AG), developers and future work sessions.

### Change history

| Version | Date | Change |
|---|---|---|
| 1.0 | 15 December 2026 | Initial consolidated business and architecture source of truth. |
| 1.1 | 15 December 2026 | Added future communication platform, owner-only Smart Operations Assistant and payment gateway workstreams; recorded provider preferences: WhatsApp BSP, Resend email, SMS undecided, gateway comparison required. |
| 1.2 | 15 December 2026 | Expanded Section 19 (Workstreams A, B, C) with full requirements, target architecture, dependencies, suggested data models, APIs/events, security, provider options, testing/acceptance criteria, operational risks and explicit future decisions; reserved core extension points in Section 12.9; added Phases 12–15 (FUTURE PLANNED WORK) to Section 15; expanded Section 20 (D-29..D-34), Section 21 glossary and Section 22 operating instructions. |

## 0.1 Authority

1. Treat decisions explicitly marked **CONFIRMED** as approved business requirements.
2. Treat recommendations marked **PROPOSED** as design recommendations, not approved business policy unless accepted.
3. Treat observations marked **AUDIT LEAD / VERIFY** as hypotheses or findings from a targeted initial review. Reproduce them against the current local repository before changing code.
4. Treat unresolved items in the decision register as open questions. Do not silently invent policy.
5. This document is a living baseline until a final approved architecture and implementation plan supersede it.
6. If the repository's current behaviour conflicts with this document, do not automatically change either side. Record the conflict, its impact, evidence and recommended resolution in the gap report.
7. Do not omit a requirement because it is not currently implemented.

### 0.2 Change control

Any proposed change to a confirmed business rule must include:
- Existing rule and proposed replacement.
- Reason and business impact.
- Affected domains, tables, APIs, UI workflows, reports and tests.
- Migration and historical-data implications.
- Backward compatibility and rollback strategy.
- Explicit approval before implementation.

Maintain a decision log and update this document's version and change history whenever an approved requirement changes.

### 0.3 Project working rules

- Correct repository only: `tusharsaraswat1988/CWPCUSTOMERDATA`.
- First perform read-only local code and database-schema inspection.
- Do not edit code during the initial audit.
- Do not run DDL/DML, migrations, seed scripts, destructive scripts or data backfills during discovery.
- Do not deploy to Railway or any production environment during audit/design.
- Do not alter Google Sheets or other live operational sources during audit.
- Do not assume that a previous audit, PRD, test count or implementation report still reflects the current branch.
- Preserve production data and existing business history.
- Prefer incremental, reversible phases with explicit acceptance criteria.
- No broad rewrite or legacy deletion before dependency mapping and replacement verification.
- No payment gateway implementation is required at this stage. Payments are manually recorded and verified by the business.
- Keep the existing Node.js backend and Neon PostgreSQL foundation. A new React Admin and React Staff frontend is the approved target direction.
- Avoid microservices unless a demonstrated need justifies them. Prefer a well-structured modular monolith.

---

# 1. Executive summary

CWP needs a reliable, easy-to-operate, multi-service business operating system covering customer acquisition, customer/assets, service catalogue, packages, quotations, bookings, recurring work, staff, attendance, operational execution, invoicing, payments, entitlements, reporting and alerts.

The current application has accumulated multiple screens, legacy workflows, separate service lifecycles and overlapping logic. The rework must address the underlying domain model and operational workflows—not merely redesign the UI.

The target product should provide:
- A simple, guided Admin experience for owners, managers and operations staff.
- A mobile-first Staff experience focused initially on attendance and assigned work.
- One authoritative backend and database.
- Clear separation between a commercial purchase, a booking, a scheduled work occurrence, an assignment and a completed service.
- Correct service-specific pricing and entitlement models.
- Reliable recurring DCC scheduling, exception handling and carry-forward.
- Strong authorization, auditability, data integrity and test coverage.
- A phased transition away from legacy screens only after equivalent workflows are verified.

## 1.1 Target architecture at a glance

| Layer | Target |
|---|---|
| Admin frontend | New React application; role-based, responsive, simplified workflows |
| Staff frontend | New React mobile-first application/PWA; attendance and assignments first |
| Backend | Existing Node.js backend retained and refactored as a modular monolith |
| Database | Existing Neon PostgreSQL remains authoritative |
| API | Canonical, documented, versioned domain APIs; consistent validation and authorization |
| Authentication | Central identity/session model with role, city, zone and resource-level access |
| Design system | Shared design tokens and reusable components; Material Design 3 direction |
| Hosting | Existing hosting arrangement retained until a separately approved deployment plan |
| Integrations | Existing operational sources/integrations mapped before replacement; no assumptions; future communication, smart assistant and payment gateway integrations planned behind central adapters (not implemented in core phases) |
| Legacy | Coexist temporarily; retire only after dependency and parity verification |

## 1.2 Product principles

1. **One source of truth:** a customer, asset, booking, entitlement, staff member and payment must not have competing authoritative records.
2. **Business-first workflows:** the UI should reflect how CWP actually sells and delivers services.
3. **Service-specific rules:** DCC, car wash, detailing and solar have different commercial and execution models.
4. **History is immutable:** corrections are recorded as events/reversals; completed work, payments and contract snapshots must not be erased.
5. **No hidden state changes:** every price, status, assignment, cancellation and financial adjustment must be explainable.
6. **Configuration over hardcoding:** prices, slabs, cycles, operating hours, holidays, staff policies and city rules must be configurable.
7. **Simple UI, strong domain model:** simplify the operator's task without flattening important business concepts.
8. **Fail safely:** duplicate requests, concurrent booking, retries and partial failures must not create duplicate or inconsistent records.
9. **Least privilege:** staff see only permitted jobs and data; administrators receive only the capabilities required by their role.
10. **Auditability:** important changes record actor, timestamp, reason, before/after state and correlation/reference IDs.

---

# 2. Business context and service catalogue

CWP operates multiple service lines:

1. Daily Car Cleaning (DCC).
2. One-time car washing.
3. Car wash subscriptions / visit-credit packages.
4. Detailing and workshop-related services.
5. Solar panel cleaning.
6. Solar half-yearly plans and Annual Maintenance Contracts (AMC).

The system must support multiple cities, zones, service areas, customer types and future expansion without exposing one city's services or content to another city's customers or staff.

## 2.1 Existing business context (reference, not immutable pricing)

Previously discussed operating information includes:
- Business HQ in Varanasi.
- Services include doorstep car wash, daily car cleaning, detailing/workshop services and solar panel cleaning.
- Noida pilot was intended to begin with Daily Car Cleaning only, at an indicative ₹1,000 monthly price, with a pilot target of at least 300 cars.
- Varanasi DCC pricing and package prices have changed over time. The latest previously discussed DCC rates effective 1 December 2026 were:
  - One-time wash: ₹600 (5-seater), ₹700 (5+ seater).
  - Wash subscription (4 washes, 6-month validity): ₹1,800 (5-seater), ₹2,100 (5+ seater).
  - DCC, 5-seater: daily exterior ₹1,200; with one additional wash ₹1,500; with two additional washes ₹2,000.
  - DCC, 5+ seater: daily exterior ₹1,200; with one additional wash ₹1,600; with two additional washes ₹2,200.
- These figures are historical business context only. They must not be hardcoded as final production prices. All current prices must be read from configured, versioned policies.

## 2.2 Multi-city support

The architecture must support:
- City-specific service availability.
- City-specific service catalogue and pricing.
- Zone/area-specific operating hours, closures and serviceability.
- City-specific staff, roles, schedules and operational capacity.
- City-specific branding/content where required.
- City-specific customer/staff application visibility.
- Data isolation and authorization across cities.
- City-specific taxes or other commercial settings only where legally and operationally applicable.

A Noida customer or staff member must not see Varanasi-only services or content if those services are not enabled in Noida. Do not solve this only by hiding frontend menu items; enforce it in backend authorization and data queries.

---

# 3. Core domain model — non-negotiable distinctions

The architecture must distinguish the following concepts. Do not merge them into one overloaded `booking` or `job` record.

| Concept | Meaning |
|---|---|
| Lead | Potential customer before conversion |
| Customer | Person/business account that purchases services |
| Asset | Vehicle, solar site/installation or other serviceable asset |
| Service | Sellable/deliverable service definition |
| Package | Commercial bundle of one or more service entitlements |
| Quote | Price proposal based on a specific policy and customer/asset context |
| Order / Purchase | Accepted commercial transaction or purchase of a package/service |
| Contract | Time-bound commercial agreement, particularly solar AMC |
| Entitlement | Right to receive a defined service quantity/frequency before expiry |
| Booking | Customer-facing request/order for service or visit |
| Work occurrence | One expected/due instance of work, e.g. today's DCC clean or one AMC visit |
| Assignment | Allocation of an occurrence/job to one or more staff members |
| Job execution | Start, progress, evidence and completion of assigned work |
| Invoice | Financial document requesting/recording an amount due |
| Payment | Money received through a payment method/account |
| Payment allocation | Application of received money against an invoice/order/customer balance |
| Attendance | Staff presence/punch records, independent of job completion |
| Payroll/settlement | Compensation calculation and payment to staff |
| Operational closure | A date/time or area in which service is unavailable |
| Audit event | Immutable record of a meaningful action or state transition |

**Critical rule:** Package ≠ booking ≠ scheduled work occurrence ≠ assignment ≠ completed work ≠ invoice ≠ payment.

A single package may create multiple entitlements. An entitlement may create many scheduled occurrences. An occurrence may be reassigned. A booking may be changed or cancelled without erasing completed work, payments or historical assignments.

---

# 4. CRM: leads, customers and assets

## 4.1 Leads

Required capabilities:
- Create, view, search, filter and edit leads.
- Record contact details, source, service interest, location, notes, follow-up date and owner/assignee.
- Track lead status and follow-up history.
- Convert a lead to a customer without duplicating the person/business record.
- Conversion should preserve lead source, notes, interactions and attribution.
- Prevent accidental duplicate customer creation.
- Support conversion into a customer with one or more assets and optionally a quote/booking.
- Record who converted the lead and when.
- Support lead loss reasons and reactivation where appropriate.

Lead statuses and transitions must be explicitly defined and validated on the backend. Do not rely on frontend-only status controls.

## 4.2 Customers

Required capabilities:
- Create, view, edit, search and deactivate/archive customers.
- Support individual and business customers where needed.
- One customer can own multiple assets. **CONFIRMED.**
- One customer can have multiple active packages/services simultaneously. **CONFIRMED.**
- Store contact details, billing details, service addresses, preferred communication details and notes.
- Support multiple contact persons for business accounts if required.
- Maintain customer activity, quotes, bookings, contracts, invoices, payments and service history.
- Prevent deletion where financial or service history exists; use archive/deactivate.
- Customer merge/duplicate resolution should be controlled and audited.

## 4.3 Assets

An asset is the thing being serviced. Examples:
- Vehicle: registration number, make, model, variant, vehicle segment (5-seater / 5+ seater or future configurable segments), colour and other useful attributes.
- Solar site: site name, address/geolocation, installed panel count, panel type/capacity and site access details.
- Other asset types may be added without redesigning the customer model.

Requirements:
- One customer may own many assets.
- Assets can have multiple service histories and contracts.
- Asset ownership/association changes must preserve history.
- Booking and pricing must reference the relevant asset/site.
- For solar, actual installed panel count is the billable quantity unless a documented exception/negotiated fixed contract applies.
- Asset data should be editable with audit history. Historical quotes/contracts must preserve the panel count used at the time.

## 4.4 Guided CRM workflow

Recommended operator flow:
1. Search for an existing customer by phone/name/asset.
2. If found, open customer profile.
3. If not found, create a customer with only essential fields.
4. Add/select the asset.
5. Choose service/package.
6. Generate quote and review pricing.
7. Confirm purchase/booking.
8. Generate invoice according to the selected billing policy.

Avoid forcing the operator to fill every optional field before saving a customer or lead.

---

# 5. Service catalogue, packages, add-ons and commercial policies

## 5.1 Service catalogue

Admin must manage:
- Service name, code, category and description.
- City/zone availability.
- Applicable asset types and vehicle segments.
- Pricing policy association and version.
- Tax/HSN/SAC configuration.
- Service duration and operational requirements.
- Media/assets and customer-facing descriptions.
- Active/inactive status and effective dates.
- Service-specific fulfilment model.

Known service categories in current repository context include `dcc`, `car_wash`, `solar`, `detailing`. Verify current database enums/check constraints before changing them.

## 5.2 Package model

A package may include multiple services. Each package item must independently configure:
- Service.
- Quantity.
- Frequency/cadence.
- Entitlement type.
- Validity/expiry rules.
- Number of visits or units.
- Add-ons included.
- Pricing/discount allocation where needed.

**CONFIRMED:** Each included service has its own frequency and quantity. Do not infer one package-level frequency for every item.

**CONFIRMED:** Validity and service frequency are independent. Example: a six-month package can include four total visits; another six-month package can include monthly visits.

Package examples:
- Four car washes valid for six months.
- DCC with daily cleaning plus a defined number of additional washes.
- Solar package with a defined panel count and visit entitlement.
- Multi-service bundle where each service has its own cadence.

Editing a package must not silently mutate active customer purchases, existing entitlements, historical invoices or completed work. Package definition changes should create a new version or effective-dated revision. Existing purchases should retain their purchase snapshot.

Do not hard-delete packages already referenced by purchases, bookings, entitlements or invoices. Retire/archive them.

## 5.3 Entitlements

Entitlement records must track:
- Customer and asset.
- Source purchase/package/contract.
- Service and quantity.
- Total, reserved, consumed and remaining units.
- Start date and expiry date.
- Frequency/cadence where applicable.
- Status: pending, active, exhausted, expired, suspended, cancelled (exact enum to be designed).
- Consumption history linked to completed work.
- Reversal/correction history.

Never calculate remaining service only by subtracting a mutable counter without a transactionally maintained ledger or equivalent auditable mechanism.

## 5.4 Add-ons

**CONFIRMED business requirements:**
- Add-ons may be attached to an individual booking and/or an entire package.
- An add-on has its own price or is free/complementary.
- An add-on has its own quantity and frequency.
- Example: a four-wash package includes two or three waxing add-ons, to be used during eligible washes.
- Add-on usage must be tracked.

**CONFIRMED consumption policy: `per_visit`.**
- Reserve entitlement when an eligible visit is scheduled/assigned if reservation is used by the design.
- Consume only when the add-on is actually performed and confirmed on that visit.
- If the visit is cancelled or add-on is not performed, do not consume it.
- If a completed visit is corrected or reversed, record a compensating entitlement event; do not erase the original event.
- Staff UI should explicitly show which add-ons are due and require a clear performed/not-performed confirmation.
- Prevent double consumption from retries or repeated completion actions.
- Support free/complementary add-ons with zero customer charge but full operational consumption tracking.

## 5.5 Discounts, coupons and promotions

Required capabilities:
- Fixed and percentage discounts.
- Coupon codes with validity dates, usage limits, customer eligibility and service/package restrictions.
- City/zone/service/customer-segment restrictions.
- Per-customer and global redemption limits.
- Stacking rules and priority.
- Admin-authorized manual discounts with reason and actor.
- Discount allocation across invoice lines for tax/accounting correctness.
- Preserve discount details in quote, purchase and invoice snapshots.
- Prevent frontend-only validation or unauthorized discount changes.

The exact coupon policy and stacking rules remain to be finalized in the decision register.

---

# 6. Solar Pricing Policy Engine — confirmed detailed requirements

Solar requires a dedicated pricing policy model, not a single static service price.

## 6.1 Supported solar plans

1. **One-time cleaning:** one service visit.
2. **Half-yearly plan:** contract/plan covering a configurable number of visits within six months.
3. **Annual AMC:** configurable contract for twelve months, with flexible pricing and visit schedule.

## 6.2 Confirmed solar decisions

| Decision | CONFIRMED |
|---|---|
| Panel pricing | Slab-based |
| Panel count | Actual installed panel count |
| Minimum billing | Applicable to all plans; configurable by policy |
| Half-yearly visits | Custom/configurable number |
| AMC pricing | Flexible |
| AMC calculation methods | Annual panel-based, per-visit, negotiated fixed price |
| One-time pricing | Panel-count based with minimum billing |
| Half-yearly/annual billing | Support contract and visit entitlements |
| Quote/contract snapshot | Required |

## 6.3 Slab pricing

The system must support panel-count slabs, for example (illustrative only; no rates are approved):

| Panel count | Illustrative rate |
|---:|---:|
| 1–50 | ₹15/panel |
| 51–100 | ₹12/panel |
| 101–250 | ₹10/panel |
| 251–500 | ₹8/panel |
| 501+ | Custom |

Actual slab boundaries, rates, effective dates and minimum amounts are admin-configurable.

**Important unresolved calculation choice:** Two different slab calculation methods are possible:
- **Single applicable rate:** identify the slab containing the total panel count and apply that slab's rate to every panel.
- **Progressive rate:** apply each slab's rate only to the units falling within that slab.

The last recommendation was single applicable rate as the default, with progressive calculation as an optional policy setting. This is **PROPOSED, not yet confirmed**. AG must not hardcode either method until this is resolved.

## 6.4 Minimum billing

Minimum billing applies to all solar plans. It must be configurable separately for each pricing policy/plan and may vary by city/zone/customer category if approved.

General calculation pattern:

`final_charge = max(calculated_charge, applicable_minimum_charge)`

For multi-visit contracts, the policy must specify whether the minimum applies:
- Per visit,
- Per contract,
- Per site,
- Or to another defined billing unit.

This granularity is **OPEN** and must be explicitly resolved. Do not accidentally apply the minimum once to the entire contract when the business intended it per visit, or vice versa.

## 6.5 One-time solar quote

Required inputs:
- Customer.
- Solar site/asset.
- Actual panel count.
- Service area/city.
- Applicable policy and effective date.
- Applicable panel-count slab.
- Rate.
- Minimum billing.
- Discount/coupon/manual adjustment if authorized.
- Tax configuration.
- Final amount and quote validity.

Quote should show a human-readable breakdown:
- Panel count.
- Selected slab.
- Rate per panel.
- Subtotal.
- Minimum billing adjustment (if applicable).
- Discount.
- Taxable amount/tax.
- Final payable amount.

## 6.6 Half-yearly solar plan

Required:
- Six-month validity.
- Configurable number of visits.
- Visit schedule/frequency.
- Panel count snapshot.
- Slab and price snapshot.
- Minimum billing policy.
- Discount and taxes.
- Advance invoice support.
- Remaining visits and expiry visibility.
- Reschedule/cancellation and visit outcome history.

## 6.7 Annual AMC

Support all three pricing methods:

1. **Annual panel-count method:** panel count × annual per-panel rate, subject to policy minimum.
2. **Per-visit method:** panel count × per-panel visit rate × number of contract visits, subject to the defined minimum application rule.
3. **Negotiated fixed AMC:** agreed fixed contract amount, with a documented override reason and approval.

Support both annual contract value and visit-level operational execution. Pricing method and billing method are separate concepts. A contract can be priced annually but invoiced in configured instalments only if the business later approves that policy. The current selected default is advance invoicing.

The contract snapshot must preserve:
- Panel count.
- Pricing method.
- Slab/rate or fixed amount.
- Visit count and planned schedule.
- Minimum billing rule.
- Discount and taxes.
- Contract dates.
- Customer acceptance/approval.
- Any negotiated exception and approving user.

## 6.8 Solar data model (logical proposal)

Potential tables/entities; exact naming must be aligned with the current schema:
- `solar_pricing_policies`
- `solar_pricing_policy_versions`
- `solar_pricing_tiers`
- `solar_quotes`
- `solar_quote_lines` / `solar_quote_snapshots`
- `solar_contracts`
- `solar_contract_visits`
- `solar_site_assets` or generalized `assets`
- `solar_visit_entitlements`
- `solar_pricing_adjustments`

Do not create these tables before the local schema audit and approved migration plan. Existing `services`, `packages`, `package_items`, `bookings`, `booking_consumables` or SEE schema may already cover part of the domain.

---

# 7. Booking, scheduling and work lifecycle

## 7.1 Booking creation

Booking workflow should be simple:
1. Select/search customer.
2. Select asset/site.
3. Select service/package/contract.
4. Review entitlement and price.
5. Choose requested date/time or schedule policy.
6. Confirm booking.
7. Invoice according to billing policy.
8. Add to unassigned queue or applicable recurring schedule.

**CONFIRMED:** Booking creation must not require compulsory staff assignment. New work can enter an unassigned queue. DCC assignments are handled through recurring schedule/operations.

## 7.2 Booking changes and cancellations

Admin must be able to:
- Reschedule.
- Change service or package where policy permits.
- Change asset or service location with validation.
- Change staff assignment without erasing prior assignment.
- Cancel booking/job with reason.
- Handle changes to already-assigned work.
- Handle partial package/entitlement usage.
- Handle financial consequences and refunds/credits where applicable.

**CONFIRMED:** Cancel/modify assigned jobs while preserving:
- Original booking ID.
- Assignment history.
- Completed work history.
- Payment and invoice history.
- Cancellation/modification reason.
- Actor and timestamps.

Cancellation must not delete completed occurrences or reverse payments silently. Financial consequences should be explicit, with an auditable adjustment/refund/credit process.

## 7.3 Work occurrence lifecycle

A booking or recurring service may create one or more work occurrences. An occurrence should have a distinct lifecycle, for example:
- planned
- due
- unassigned
- assigned
- accepted (if required)
- in_progress
- completed
- customer_unavailable
- customer_skipped
- company_missed
- rescheduled
- cancelled
- excluded_by_closure

Final state machine and transition permissions must be documented. Do not let arbitrary frontend updates bypass allowed transitions.

## 7.4 DCC recurring work

**CONFIRMED:**
- DCC is normally sold as monthly daily cleaning.
- Customer's DCC monthly cycle is anchored to the first booking/start date.
- Cycle type is **anniversary**, not calendar month and not a generic fixed 30-day period.
- Weekly off is configurable.
- Holidays/closures can be planned in advance or entered later.
- Different cleaners may serve the same customer during a month; retain substitution and assignment history.
- Monthly expected vs completed reporting is required.
- Automatic recurring work generation applies to DCC daily cleaning only.
- Car washes included in DCC or other packages do not become daily recurring work.
- Company-missed work is carried forward.

### 7.4.1 Anniversary cycle

The monthly service cycle runs from the customer's start/booking anniversary to the day before the next anniversary. Implement robust calendar arithmetic for 29th/30th/31st start dates and month-end handling. Do not implement this as a naive `start_date + 30 days` calculation.

The exact month-end anniversary convention (e.g. 31 January to 28 February/29 February, then 31 March) should be explicitly specified and tested.

### 7.4.2 Expected occurrences

Expected DCC occurrences must be generated from:
- Customer subscription start date.
- Cycle boundaries.
- Configured service days/weekly off.
- Customer-level schedule.
- City/zone operational calendar.
- Planned closures/holidays.
- Contract active/suspended/cancelled status.

The expected count must be explainable. A report should show how many days were expected and why any date was excluded or moved.

### 7.4.3 Holiday/closure policy

**CONFIRMED: per-closure choice.**

For each closure, Admin can choose whether affected occurrences are:
- Excluded from expected service, or
- Rescheduled/carry-forwarded to a future date.

A closure record should capture:
- Date or date range.
- Reason (holiday, road block, weather, site access, staff non-availability, city/zone restriction, etc.).
- Scope: city, zone, service, customer/site or staff as supported.
- Decision: exclude or reschedule.
- Affected occurrences.
- Actor and timestamp.
- Resolution and rescheduled date where applicable.

Avoid making one global assumption for all closures.

### 7.4.4 Company-missed work

**CONFIRMED: carry forward.**

If CWP fails to deliver a due DCC service:
- Mark the occurrence as company_missed with reason.
- Retain the original due date and expected occurrence.
- Carry the obligation forward into a future work queue/date.
- Do not count it as completed.
- Do not silently add it to the next month's expected count without clear reporting.
- Prevent repeated carry-forward from creating duplicate obligations.
- Record the eventual completion against the original occurrence/obligation.
- Show outstanding carry-forward balance and ageing.

Business policy still needs to define whether carry-forward has a maximum age/expiry or requires managerial resolution. Until decided, do not auto-expire it.

### 7.4.5 Customer-side outcomes

Monthly DCC reporting must separate at least:
- completed
- customer_unavailable
- customer_skipped
- company_missed
- excluded_by_closure
- rescheduled/pending

Example requested by the business: 26 expected, 21 completed, 3 customer unavailable, 1 customer skipped, 1 company missed.

These categories must not be collapsed into one generic “not done” status.

### 7.4.6 Staff substitution

A DCC occurrence may be assigned to different cleaners over time. Preserve:
- Original assignment.
- Reassignment/substitution reason.
- New assignee.
- Effective time.
- Actor.
- Work performed by each staff member.
- Completion evidence and attribution.

## 7.5 Other services and visit credits

Car wash subscriptions and package visits are entitlement-based, not automatically daily recurring DCC jobs.

Example:
- Four washes valid for six months.
- Customer requests or schedules a visit.
- A work occurrence is created for that visit.
- Completion consumes one wash entitlement.
- Unused entitlement remains until consumed or expired under policy.

Do not generate daily work occurrences for a four-wash package.

## 7.6 Booking concurrency and slot engine

Existing system context included:
- Default maximum of 8 concurrent bookings per one-hour window.
- Earlier 60-minute slots; business requested variable durations in 15-minute increments.
- Prior defects included hardcoded 08:00–18:00 hours, hardcoded Sunday closure and IST/UTC date shift causing Sunday to become Saturday.

Target requirements:
- Operating hours configurable by city/zone/service/day.
- Operational closures configurable by date and scope.
- Slot step configurable, default 15 minutes.
- Service duration configurable in multiples of 15 minutes where applicable.
- Capacity configurable by time window, service, zone and resource.
- Correct timezone-aware date/time handling (Asia/Kolkata for current Indian operations; architecture should support city timezones).
- No hardcoded Sunday closure or fixed business hours.
- Atomic concurrency protection against overbooking.
- Clear conflict responses and alternative slot suggestions.
- Idempotent booking creation and rescheduling.

Potential domain entities:
- `operating_hours`
- `operational_closures`
- `slot_capacity_policies`
- `service_duration_policies`
- `booking_slots` or derived availability
- assignment/resource capacity tables as required.

---

# 8. Workforce and staff management

## 8.1 Staff records

Admin capabilities:
- Create, view, edit, deactivate staff.
- Staff types, roles and job capabilities.
- City/zone assignment.
- Joining date and employment status.
- Contact and emergency contact.
- Documents upload and document expiry where applicable.
- Bank account details with restricted access.
- PIN/authentication setup and reset.
- Staff notes and history.
- Assignment eligibility and skill/capability mapping.

Staff creation should not be an unnecessarily complex wizard. Collect essential fields first; allow other details later. Sensitive banking and identity data must be masked and permission-protected.

## 8.2 Staff roles and capabilities

Authorization should be capability-based, not only based on menu visibility. A staff member should only access:
- Own profile.
- Own attendance.
- Jobs assigned to them or explicitly shared.
- Minimum customer/asset data required to perform those jobs.
- Job completion actions permitted by their role.

Supervisors may see permitted team/zone data. Admin access must be scoped by city/zone/business unit where relevant.

## 8.3 Staff app

**CONFIRMED:** Initial Staff app scope is limited to:
- Attendance.
- Assigned work/jobs.

Do not expose salary settlement/payroll to staff in the first release unless separately approved.

Staff app should be mobile-first and support:
- Login and secure session.
- Today screen with next actionable job.
- Assigned jobs list.
- Job details and customer/site directions/contact information as authorized.
- Start work.
- Complete work.
- Outcome marking where permitted.
- Required evidence/photo or checklist where service policy requires it.
- Attendance punch-in and punch-out.
- Punch status and sync status.
- Clear offline/network error handling.
- Profile and permitted personal information.

Staff must not be able to access another staff member's jobs by changing an ID in a request (IDOR protection).

## 8.4 Attendance

Attendance is independent of job completion.

Requirements:
- Punch-in and punch-out.
- Timestamp and timezone.
- GPS/location evidence where legally and operationally appropriate.
- Photo evidence if policy requires it.
- Admin corrections with reason and audit trail.
- Month-wise attendance view.
- Attendance history from date of joining.
- Weekly offs.
- Paid and unpaid leave.
- Holidays/closures where relevant.
- Training days.
- Missing punch handling.
- Late/early/absent rules configurable by policy.
- Duplicate punch and retry protection.
- Staff and admin views with appropriate access.

Do not assume a daily attendance row alone is sufficient to represent all employment-calendar states. The model may need attendance events plus daily attendance summaries and policy/calendar records.

## 8.5 Training days

**CONFIRMED: configurable.**

Training days must have configurable paid/unpaid treatment, with policy effective dates and approval/audit. Exact default pay treatment is open.

## 8.6 Compensation and payroll

**CONFIRMED compensation models to support:**
- Fixed monthly salary.
- Per completed job.
- Per cleaned car.
- Fixed salary + incentives.
- Deductions.
- Advances.

**CONFIRMED attendance/payroll policy context:**
- Based on joining date.
- Training days.
- Weekly offs.
- Paid leaves.
- Unpaid leaves.
- Allowances.
- Fuel by kilometre, with fixed allowance also supported.

The system should distinguish:
- Compensation policy.
- Earned amount/accrual.
- Staff advance.
- Deduction.
- Allowance/reimbursement.
- Payroll period.
- Settlement/payment.
- Reversal/correction.

Staff app does not show settlement in the initial scope.

### 8.6.1 Fuel

**CONFIRMED: both kilometre-based and fixed fuel allowance.**

Support:
- Approved kilometres × configurable rate per km.
- Fixed amount per day/shift/period.
- Policy eligibility, effective dates, claim or system-calculated basis.
- Evidence/approval where required.
- Prevention of duplicate claims.
- Audit history.

The exact source and approval process for kilometres (GPS, manual claim, supervisor approval or hybrid) remains open.

## 8.7 Staff assignment and tracking

- Assignment should be separate from booking creation.
- Staff availability, capability, city/zone and schedule should be considered.
- Reassignment must preserve history.
- Supervisors should be able to monitor team work.
- Location tracking, if retained, must have clear purpose, permission, retention and access rules.
- Staff should not see unrelated customer or business financial information.

---

# 9. Finance: invoices, payments, balances and settlements

## 9.1 Payment gateway

**CONFIRMED current direction: no payment gateway implementation for now.**

The business manually confirms payment received through:
- Cash.
- UPI.
- Netbanking.
- Bank transfer.
- Other explicitly configured manual methods if needed.

Record:
- Amount.
- Payment date/time.
- Method.
- Receiving account.
- Reference/transaction ID where available.
- Customer.
- Related invoice/order/booking.
- Recorded by.
- Verification status.
- Notes/evidence where appropriate.

Do not infer successful payment from a customer saying they paid. Admin must record/verify it.

> **Future planned capability:** Online payment gateway integration (links, UPI/cards/netbanking, signed webhooks, automated allocation, refunds, settlement reconciliation) is planned as **Workstream C** in Section 19.3 and Phase 15, after core manual financial workflows are stable and verified.

## 9.2 Invoices

**CONFIRMED default invoicing choice: advance invoicing.**

Earlier discussion accepted architecture support for:
- Advance invoice.
- Post-completion invoice.
- Periodic invoice depending on service/customer arrangement.

The latest selection is advance as the selected default workflow. Keep other invoice timing options configurable only if they remain within approved scope; do not remove them without approval.

Invoice lifecycle must distinguish:
- draft
- issued
- partially_paid
- paid
- overdue
- void/cancelled
- credited/refunded (exact state model to be designed)

Invoice requirements:
- Unique invoice number.
- Customer and billing address.
- Service/package/contract and asset/site references.
- Line items, quantities and rates.
- Discounts.
- HSN/SAC.
- GST rate and tax breakdown.
- Issue/due dates.
- Advance/periodic/completion basis.
- Payment allocation and outstanding amount.
- Credit note/refund relationships.
- Immutable issued invoice snapshot; corrections through credit/debit note or approved adjustment, not silent mutation.

## 9.3 GST and tax

**CONFIRMED:** GST is centrally managed with HSN/SAC codes according to applicable GST law.

Requirements:
- Tax configuration at service/catalogue/policy level.
- HSN/SAC.
- Tax rate and effective date.
- Place-of-supply and intra/inter-state treatment where applicable.
- CGST/SGST/IGST split as applicable.
- Tax calculation in backend, not frontend.
- Invoice snapshot preserves tax basis.
- Admin cannot casually alter tax on an issued invoice.
- Validate rules with qualified tax/accounting advice before production use.

Current known HSN/SAC reference from business context: 998533. This is not a blanket tax determination; verify applicability by service and current law.

## 9.4 Payments and allocation

A payment is separate from an invoice. Support:
- One payment allocated to one or multiple invoices.
- Multiple payments against one invoice.
- Partial payment.
- Unallocated customer credit.
- Overpayment.
- Refund pending/refunded.
- Reversal/correction.
- Payment verification.
- Receiving account and settlement reconciliation.

Preserve the original payment event. Correct mistakes using reversal/adjustment entries, not deletion.

## 9.5 Customer balances and reminders

- Outstanding balance card/dashboard.
- Invoice-level and customer-level balances.
- Ageing buckets.
- Payment history and allocations.
- Reminder history and due dates.
- Manual reminders initially; automated messaging only after channel and consent policy are approved.
- Alerts for overdue invoices and unpaid advance balances.
- Avoid duplicate reminders and record communication attempts.

## 9.6 Staff payroll settlement

Staff payroll and customer finance are separate domains. Payroll settlement must not be mixed with customer payment tables. Maintain staff compensation accruals, advances, deductions, reimbursements and settlements with auditability.

---

# 10. Operations command centre and reporting

The Admin home should prioritize decisions and action, not just navigation.

Recommended command-centre sections:
- Today's DCC expected work.
- Today's other service bookings.
- Unassigned work.
- Overdue/carry-forward work.
- Work in progress.
- Completed work.
- Customer unavailable/skipped exceptions.
- Staff attendance and availability.
- Closures and schedule conflicts.
- Upcoming solar AMC visits.
- Expiring packages/contracts/entitlements.
- Unpaid/overdue invoices.
- Alerts requiring manager action.

## 10.1 Required reports

### DCC
- Expected vs completed by customer and cycle.
- Outcome breakdown.
- Carry-forward balance and ageing.
- Customer unavailable/skipped counts.
- Company missed work.
- Cleaner-wise completed work.
- Substitution/assignment history.
- Zone/city performance.

### Bookings/services
- Booking status and service type.
- Unassigned queue.
- Reschedules and cancellations.
- Completion rates.
- Entitlement usage and expiry.
- Service/zone capacity.

### Solar
- Site and panel count.
- Quote and contract value.
- Pricing method and slab.
- Visit plan vs completed visits.
- Upcoming/overdue AMC visits.
- Contract expiry and renewal.
- Minimum billing adjustments and negotiated exceptions.

### Workforce
- Attendance from joining date.
- Monthly attendance summary.
- Leave/training/weekly-off breakdown.
- Jobs completed.
- Incentive basis.
- Fuel allowance and claims.
- Payroll period and settlement status (Admin only).

### Finance
- Invoices issued.
- Paid/part-paid/outstanding.
- Customer ageing.
- Payment method and receiving account.
- Unallocated credit.
- Refunds/reversals.
- GST/tax summaries as approved by finance.

Reports must use consistent definitions and timezone/date boundaries. “Completed” should mean verified completion, not simply a status label typed by a user.

---

# 11. UI/UX and design system

## 11.1 Overall direction

- Professional SaaS quality.
- Material Design 3 / Material You direction.
- Responsive Admin UI.
- Mobile-first Staff UI.
- Clear hierarchy and restrained visual density.
- Consistent spacing, typography, form controls, tables, modals, status treatments and navigation.
- Accessibility: keyboard navigation, focus states, contrast, labels and touch targets.
- Avoid overly dark, low-contrast panels and excessive decorative gradients.
- Do not use giant forms for routine tasks.
- Reduce duplicate buttons and redundant screens.
- Use progressive disclosure: essential actions first, advanced settings when needed.

## 11.2 Admin information architecture (proposed)

Six main areas:

1. **Command Centre** — today's work, alerts, exceptions and operational health.
2. **Customers & Assets** — leads, customers, vehicles, solar sites and documents.
3. **Sales & Catalogue** — services, packages, pricing policies, add-ons, coupons, quotes and renewals.
4. **Bookings & Operations** — bookings, calendar, DCC schedule, assignment, work execution and closures.
5. **Workforce** — staff, roles, attendance, leaves, training, compensation, fuel and tracking.
6. **Finance** — invoices, payments, allocations, balances, refunds and settlements.

The exact menu hierarchy should be validated with actual user workflows. Avoid keeping many overlapping navigation entries that expose implementation details.

## 11.3 Guided workflows

Recommended:
- Lead → customer conversion → asset → quote → booking/purchase.
- Customer → asset → service/package → quote preview → confirm → advance invoice.
- DCC subscription → anniversary cycle → expected schedule → assign cleaners.
- Solar site → panel count → pricing policy/slab → quote → contract → visits.
- Staff → role/capability → joining date → attendance → assigned jobs.
- Job → assignment → start → completion evidence → entitlement consumption.

## 11.4 Design system assets

Existing project context includes:
- Admin V2 isolated under `public/admin-v2/`.
- Scoped CSS tokens prefixed `--cwp-v2-*`.
- Playground/design-system work across tokens, buttons, inputs, selection/dropdowns, tables and data grids.
- Staff redesign files `staff-redesign.css` and `staff-redesign.js`.
- User's design system reference repository: https://github.com/tusharsaraswat1988/designskillguidetushar

Audit these assets before replacing them. Reuse useful design tokens and components where technically sound. Do not assume the current Admin V2 is disposable.

---

# 12. Technical architecture

## 12.1 Backend

**Approved direction:** retain Node.js backend and refactor it into a modular monolith.

Expected domain modules:
- auth/identity/access
- cities/zones/serviceability
- CRM/leads/customers/assets
- catalogue/services/packages/add-ons
- pricing/quotes/coupons
- entitlements/purchases/contracts
- bookings/scheduling/operational calendar
- work occurrences/assignments/execution
- DCC recurring engine
- solar AMC/visits
- workforce/staff/roles
- attendance/leaves/training
- compensation/payroll/fuel
- invoices/taxes/payments/allocations
- notifications/audit/reporting

Use explicit module ownership and service/repository boundaries. Avoid cross-module direct SQL scattered across route handlers.

## 12.2 Frontend

**CONFIRMED target direction:**
- New React Admin frontend.
- New React Staff frontend.
- Existing Node backend retained/refactored.
- Neon PostgreSQL remains authoritative.
- Legacy screens retired only after replacement verification.
- Production data preserved.

Do not start a blind frontend rewrite. First map all current workflows, APIs, permissions, dependencies and data structures. Build new frontends against documented APIs and test contracts.

React version, build tooling, routing, state/query library and component library must be selected based on the repository's actual deployment/build setup and documented in the architecture decision record. Do not assume the current Admin V2 stack is the final React stack.

## 12.3 API design

Current context indicates a native Node HTTP server and central `POST /api` action dispatcher. Audit its actual current implementation.

Target API standards:
- Domain-oriented routes/actions.
- Consistent request/response envelopes.
- Schema validation on every mutation.
- Authentication and authorization middleware.
- Resource-level access checks.
- Idempotency for create/payment/complete/consume operations.
- Pagination, sorting and filtering.
- Consistent error codes and messages.
- Correlation/request IDs.
- Audit event emission.
- API contract tests.
- No business rules implemented only in the frontend.

Do not create duplicate API implementations for legacy and new frontends. Both frontends should call the same canonical backend domain services during transition.

## 12.4 Database

Neon PostgreSQL remains the source of truth.

Target principles:
- Foreign keys and appropriate unique/check constraints.
- Transactions around multi-record business operations.
- Explicit indexes for operational queries.
- Effective-dated/versioned pricing and policy data.
- Immutable purchase, quote, contract and invoice snapshots.
- Append-only ledgers for entitlements and financial events where appropriate.
- Soft retirement/archive for referenced catalogue records.
- Explicit city/zone scope.
- Consistent timezone storage and conversion.
- Avoid denormalized duplicated state unless maintained transactionally and documented.

Do not design a new schema in isolation from the current production schema. First produce a complete schema inventory and data lineage map.

## 12.5 Transactions and concurrency

Use database transactions for:
- Booking creation and capacity reservation.
- Booking reschedule and slot changes.
- Package purchase and entitlement creation.
- Work completion and entitlement consumption.
- Add-on consumption.
- Payment recording and allocation.
- Invoice issuance.
- Staff assignment changes where multiple records must stay consistent.
- Carry-forward creation/resolution.

Use unique constraints/idempotency keys to prevent duplicate work from retries. Lock or atomically update capacity and entitlement records to prevent races.

## 12.6 Authentication and authorization

Audit:
- Admin authentication/session.
- Staff authentication/session.
- Session expiry/revocation.
- Password/PIN hashing and reset.
- Role and capability checks.
- City/zone/business-unit scope.
- Resource ownership.
- IDOR protections.
- CSRF/CORS/session-cookie configuration as applicable.
- Rate limiting and brute-force controls.
- Sensitive field masking and access logging.

A hidden menu item is not authorization. Every protected backend action must enforce permissions and scope.

## 12.7 File/media handling

Current context references `POST /api/see/media/upload`, `DELETE /api/see/media/:id`, Cloudinary upload with local fallback. Verify actual implementation and security.

Requirements:
- Allowed MIME types and file signatures.
- File size limits.
- Randomized storage keys.
- Malware/content validation where appropriate.
- Authorization for upload, view and delete.
- Private document storage for staff/bank/identity records.
- Signed/short-lived URLs for sensitive files.
- Safe deletion/retention policies.
- Audit trail.
- Do not expose private file URLs publicly.

## 12.8 Notifications and realtime

Audit current realtime/event mechanisms. Requirements:
- Consistent domain events for lead conversion, booking changes, assignment, work completion, payment, invoice, attendance and closure.
- Reliable delivery or retry mechanism where required.
- Avoid duplicate notifications.
- User preferences and consent.
- In-app alerts first; WhatsApp/SMS/email only with approved provider, credentials, consent and operational policy.
- Notification failure must not corrupt the underlying transaction.

## 12.9 Reserved future integration extension points (FUTURE PLANNED WORK — DO NOT IMPLEMENT NOW)

During core Phases 1–11, reserve clean architectural seams so Workstreams A, B and C (Section 19) can be attached later without rewriting core domains. **Do not create speculative vendor tables, install provider SDKs, or activate external integrations during core phases.**

Reserve the following extension points in the core design:

1. **Canonical Domain Event & Outbox Seam:**
   - Core mutations (`lead.converted`, `booking.created`, `booking.rescheduled`, `booking.cancelled`, `work_occurrence.assigned`, `work_occurrence.completed`, `work_occurrence.company_missed`, `dcc.cycle_renewed`, `solar_visit.due`, `invoice.issued`, `invoice.overdue`, `payment.recorded`, `refund.initiated`, `attendance.exception`, `closure.created`, `entitlement.expiring`) should emit structured domain event payloads containing `event_id`, `event_type`, `occurred_at`, `city_id`, `actor_id`, `correlation_id`, `idempotency_key`, and canonical entity references (`customer_id`, `staff_id`, `asset_id`, `booking_id`, `occurrence_id`, `contract_id`, `invoice_id`, `payment_id`).
   - Core services should be structured around post-commit event emission or transactional outbox persistence so that adding an async notification dispatcher later requires zero changes to core business rules.
2. **Central Identity, Role & Channel-Binding Seam:**
   - Keep `users` / `staff` / `customers` identities canonical with normalized E.164 phone numbers and email addresses.
   - Ensure backend authorization checks (`actor`, `role`, `capabilities`, `city_scope`, `resource_scope`) live inside domain services rather than HTTP-only middleware, so future conversational channels (Workstream B) reuse identical authorization enforcement without duplicating business rules.
3. **Invoice, Payment & Allocation Ledger Seam:**
   - Separate `invoices` from `payments` and `payment_allocations`, and retain `payment_source` / `channel` (`manual` vs future `gateway`), `external_reference`, `verification_status`, and `receiving_account` concepts in the core finance model so Workstream C plugs directly into the existing ledger rather than creating a parallel ledger.
4. **Module & Adapter Boundary Reservation:**
   - Reserve three logical module namespaces in the modular monolith for future phases:
     - `communications` (central notification orchestrator + WhatsApp/Email/SMS provider adapters)
     - `ops-assistant` (conversational channel adapter + identity linker + intent/confirmation orchestrator calling canonical domain APIs)
     - `payment-gateway` (provider-independent gateway adapter + webhook verifier + settlement reconciler)
   - Prohibit CRM, Booking, DCC, Solar, Workforce and Finance modules from importing external messaging or payment vendor libraries directly.
5. **Configuration, Feature-Flag & Secret Boundary:**
   - Reserve central environment-scoped configuration and feature flags (`notifications.enabled`, `assistant.enabled`, `gateway.enabled`, all defaulting to `false` / disabled in core phases) and keep vendor secrets isolated outside source code and client bundles.

---

# 13. Current repository context and targeted audit leads

Correct repository: `https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA`.

Previous targeted read-only review identified the following areas. These are **audit leads, not a completed comprehensive audit**. AG must reproduce each against the current local branch and provide file/line evidence.

## 13.1 Existing architecture observed

- Node.js native HTTP server.
- Neon PostgreSQL and `pg`.
- Repository/service separation in several domains.
- Central API action dispatcher and Admin V2 API client.
- Admin V2 under `public/admin-v2/`; project guidance previously stated `/admin` serves Admin V2.
- Separate staff portal.
- SEE (Service & Entitlement Engine) schema and catalogue work.
- DCC scheduling/operations.
- Financial foundation work.
- Node tests and Playwright tests.
- Legacy frontend and backend compatibility code coexist.

## 13.2 Files/areas previously inspected or referenced

Verify current paths and content:
- `server.js`
- `public/admin-v2/index.html`
- `public/admin-v2/js/v2-app.js`
- `public/admin-v2/js/v2-shell.js`
- `public/admin-v2/js/v2-api.js`
- `v2-leads.js`
- `v2-customers.js`
- `v2-bookings.js`
- `v2-assign-jobs.js`
- `v2-see-services.js`
- `v2-see-packages.js`
- `v2-staff.js`
- `v2-payments.js`
- `v2-staff-attendance.js`
- `v2-auth.js`
- `services/bookingService.js`
- `services/dccService.js`
- `services/staffPortalService.js`
- `services/staffAttendanceService.js`
- `services/paymentService.js`
- `db/repositories/bookingsRepo.js`
- `db/repositories/catalogRepo.js`
- `db/repositories/staffRepo.js`
- `db/repositories/staffAttendanceRepo.js`
- `db/repositories/paymentsRepo.js`
- `migrations/`
- `docs/audits/` and architecture/product docs.

## 13.3 Specific audit leads

1. **Legacy/Admin V2 coexistence:** `/admin` may serve Admin V2, but legacy routes, utilities, jobs, scripts and database assumptions may remain active. Inventory all dependencies before retirement.
2. **API dispatcher:** central `POST /api` action dispatcher may have inconsistent validation, authorization and response contracts. Map every action to caller, service, repository and table.
3. **DCC vs ordinary booking:** DCC is a separate recurring execution model. Check for category/frequency inference leaks into non-DCC services.
4. **Package frequency bug:** migration `048_fix_non_dcc_package_frequency.sql` documents a prior defect where package items defaulted to `daily` for non-DCC services and booking creation inherited `items[0].frequency` without checking `hasDcc`. Verify fix completeness and regression tests.
5. **Package edits:** `catalogRepo.js` was observed to delete/recreate package items on save and potentially update active booking consumables/totals. Verify whether this corrupts historical purchases or active entitlements. Prefer versioning and purchase snapshots.
6. **Package deletion:** hard deletion was observed in a prior code path. Verify FK behaviour and replace with retirement for referenced packages.
7. **Solar pricing:** `calculateSolarQuote` and solar tiers/minimum floor were observed. Compare against this document's one-time/half-yearly/AMC policy requirements, panel-count slab pricing and minimum-billing scope.
8. **Migration runner:** `migrations/migrate.js` was observed to reject duplicate numeric migration prefixes. A duplicate prefix can block a fresh install. Verify current migration filenames, checksums, ordering, transaction behaviour, safety guards and fresh-install replay. Do not rename or execute migrations during audit.
9. **Staff detail tabs:** a prior review suggested Performance and Leave tabs may route to Overview rather than their own renderer. Verify.
10. **Attendance admin UX:** browser `prompt()` usage was observed/suspected for some operations. Verify and identify replacements.
11. **Attendance model:** daily attendance logs/punches exist, but may not represent the full employment calendar, leave, training and payroll policy. Verify schema and reporting.
12. **Financial foundation:** manual payment recording/allocation and payment status support were implemented in Phase 1A context. Verify current code and data model; do not confuse this with a complete invoice/tax/credit-note system.
13. **Realtime events:** prior audit leads included inconsistent lead-conversion realtime events. Verify current event coverage.
14. **Authorization:** prior audit leads included a possible staff/session authorization issue and missing handler/action mismatches. Re-test all protected actions; do not assume old findings remain.
15. **Operational hours:** prior scheduling defects included hardcoded operating hours/Sunday closure and timezone conversion errors. Verify current implementation and tests.
16. **List APIs:** prior audit leads included hardcoded limits and missing `totalCount`. Verify pagination and large-data behaviour.
17. **Job queries:** prior audit lead suggested an inner join may drop jobs without a location. Verify expected behaviour and query correctness.
18. **Cancellation:** prior audit lead suggested `cancelSpecialJob` audit argument mismatch. Verify handler, service and repository signatures.
19. **Unauthenticated mutations:** prior audit lead mentioned a `backfillHindi` action. Verify route exposure, authentication and intended operational use.
20. **Customer active toggle:** prior audit lead mentioned a protected action with a missing handler. Verify current API/UI wiring.

## 13.4 Previous implementation context to verify

The project history referenced:
- SEE schema migration `025_create_see_engine_schema.sql`.
- SEE tables/entities including cities, zones, vehicle segments, services, service versions, packages, add-ons and media assets.
- Staff job ownership/IDOR remediation (`authorizeJobAccess`).
- Single-transaction job + entitlement boundaries.
- Append-only entitlement ledger and immutable purchase snapshots.
- Solar verification.
- Admin V2 Services and Add-ons catalogue.
- Media upload architecture with Cloudinary and local fallback.
- Financial Phase 1A files such as `042_phase1a_financial_foundation.sql`, `paymentsRepo.js`, `paymentService.js`, `v2-payments.js`, tests and API wiring.
- Phase 1A closure report claimed four integrity checks passed and Phase 1B awaited separate authorization.
- Earlier project reports referenced 916/916 tests passing, but this count is historical and must be rerun on the current branch.

These are not proof of current production correctness. Verify commit history, actual migrations, test results and database state.

---

# 14. Required discovery and gap-analysis deliverables from AG

AG must first understand this document, then inspect the local repository and produce an evidence-based gap report. Do not implement during this task.

## 14.1 Step 1 — Acknowledge and understand the source of truth

AG should:
- Read this entire document.
- Summarize the business domains and critical distinctions.
- Extract confirmed decisions, proposed recommendations and unresolved questions.
- Identify contradictions or ambiguous rules.
- Confirm repository path and current branch/commit before inspection.
- Not modify any file.

## 14.2 Step 2 — Local repository reconnaissance

Inspect:
- Git status, branch, commit hash and remotes.
- Complete directory/file structure.
- `AGENTS.md`, README and project instructions.
- package manifests, scripts, runtime and build configuration.
- server entry points and route registration.
- all frontend entry points, route/menu configuration and API clients.
- all API actions/routes and their callers.
- services, repositories and database access patterns.
- every migration and migration runner.
- current schema (from migration files and read-only schema introspection only if safe credentials/environment are explicitly available).
- background jobs, cron tasks, schedulers and event/realtime systems.
- authentication, authorization, role/capability model.
- file upload/storage and external integrations.
- tests, fixtures and CI workflows.
- architecture, product and audit documents.
- deployment configuration without deploying or changing it.

Never print secrets, credentials, tokens, private customer data or full environment values. Report only variable names and whether required configuration is present.

## 14.3 Step 3 — Build traceability maps

Produce these maps:

1. **Frontend screen → action → API → service → repository → table**.
2. **API action/route inventory** with method, auth, permission, validation, rate limit, caller and side effects.
3. **Database schema inventory** with table purpose, columns, PK/FK, constraints, indexes, triggers, ownership and lifecycle.
4. **Domain ownership map** identifying duplicated or competing sources of truth.
5. **State-transition map** for lead, customer, package, booking, work occurrence, assignment, entitlement, invoice, payment, attendance and staff.
6. **Legacy dependency map** showing which routes, scripts, tables, functions, jobs and integrations are still used.
7. **City/zone data-isolation map**.
8. **External integrations and scheduled jobs map**.
9. **Test coverage map** by domain and critical workflow.

## 14.4 Step 4 — Gap report

For every requirement in this document, classify:
- Implemented and verified.
- Partially implemented.
- Present but unsafe/inconsistent.
- Missing.
- Duplicated/legacy-conflicted.
- Not verifiable from available code/schema.
- Requires business decision.

Each finding must include:
- Requirement ID/reference.
- Current behaviour.
- Evidence: exact file path, function/action and line range where possible.
- Database tables/columns/constraints involved.
- API endpoints/actions involved.
- UI screens involved.
- Reproduction steps or test evidence.
- Business impact and risk severity.
- Recommended remediation.
- Dependencies and migration/data risks.
- Suggested implementation phase.
- Acceptance test required.

Do not report generic statements such as “backend needs refactoring” without evidence.

## 14.5 Step 5 — Architecture and implementation plan

Produce:
- Target domain architecture.
- Proposed canonical database model and ER diagram.
- API contract proposal.
- Frontend application architecture.
- Authentication/authorization matrix.
- State machines and business rule catalogue.
- Data migration and compatibility plan.
- Legacy retirement plan.
- Test strategy.
- Observability, audit and operational support plan.
- Phase-by-phase backlog with dependencies, effort/risk estimates and exit criteria.

## 14.6 Step 6 — Verification and safety

Initial AG task is strictly read-only:
- No code edits.
- No schema edits.
- No DDL/DML.
- No migrations.
- No seed/backfill scripts.
- No data deletion.
- No production or Railway deployment.
- No Google Sheets changes.
- No credential rotation.
- No external side effects.

If a verification step would mutate data, stop and propose a safe test-environment alternative.

---

# 15. Proposed phased implementation roadmap

This is the recommended sequence, subject to the actual gap audit. Phases must be separately authorized. Passing one phase does not authorize the next.

## Phase 0 — Discovery, audit and architecture freeze
- Local repository forensic audit.
- Current database/schema inventory.
- Current API and workflow maps.
- Security and data-integrity review.
- Gap matrix against this document.
- Confirm unresolved business rules.
- Final target architecture and phase plan.
- No code/data changes.

**Exit:** Evidence-based baseline accepted; all critical unknowns and risks visible.

## Phase 1 — Foundation and safety
- Canonical domain boundaries.
- API validation/error conventions.
- Authentication and authorization hardening.
- Audit events and correlation IDs.
- Idempotency and transaction patterns.
- Migration runner/fresh-install integrity.
- Automated test baseline and CI quality gates.
- Data backup/restore and rollback plan.
- Reserve clean domain event/outbox and adapter boundaries per Section 12.9 (without implementing future integrations).

**Exit:** Critical security and integrity tests pass; no production deployment without explicit approval.

## Phase 2 — CRM and asset foundation
- Leads.
- Customers.
- Vehicles and solar sites/assets.
- Multi-asset/multi-service customer support.
- Lead conversion and duplicate handling.
- Customer activity history.
- City/zone scoping.

**Exit:** End-to-end lead-to-customer-to-asset workflow works without duplicates or loss of history.

## Phase 3 — Catalogue, pricing and entitlements
- Service catalogue and versioning.
- Package and package-item versioning.
- Pricing policy engine.
- Solar pricing policies, slabs and minimum billing.
- Coupons/discounts.
- Add-ons and entitlement ledger.
- Quote and purchase snapshots.

**Exit:** All commercial calculations are server-authoritative, explainable, versioned and regression-tested.

## Phase 4 — Booking and operational calendar
- Booking create/edit/cancel/reschedule.
- Dynamic operating hours.
- Closures and holiday decisions.
- Slot duration/capacity and concurrency.
- Unassigned queue.
- Work occurrence model.
- Assignment and reassignment history.

**Exit:** Booking lifecycle is reliable; concurrency and reschedule/cancel tests pass.

## Phase 5 — DCC recurring engine
- Anniversary cycles and month-end rules.
- Expected occurrence generation.
- Weekly offs and closures.
- Exclude/reschedule choice.
- Company-missed carry-forward.
- Customer unavailable/skipped outcomes.
- Substitutions and monthly reports.
- Idempotent recurrence generation.

**Exit:** Expected vs completed counts reconcile; no duplicate/missing occurrences in test scenarios.

## Phase 6 — Solar contract and visit operations
- One-time quotes.
- Half-yearly plans with custom visit counts.
- Annual AMC methods.
- Solar contract snapshots.
- Planned visit generation and rescheduling.
- Panel count and pricing history.
- AMC reminders/renewals.

**Exit:** Solar quote-to-contract-to-visit-to-completion flow is fully verified.

## Phase 7 — Workforce and Staff app
- Staff records and capabilities.
- Attendance/punches.
- Joining-date-based calendar.
- Weekly offs, leaves and configurable training.
- Staff assignments and completion.
- Mobile-first React Staff app.
- GPS/evidence policy if approved.
- Staff privacy and IDOR testing.

**Exit:** Staff can securely view own jobs, punch attendance and complete assigned work.

## Phase 8 — Finance and customer billing
- Advance invoice default.
- Other invoice timing options if retained.
- GST/HSN/SAC configuration.
- Manual payment recording.
- Payment allocation and unallocated credits.
- Outstanding balances and reminders.
- Refunds, reversals and credit notes.
- Customer finance reports.

**Exit:** Invoice and payment ledgers reconcile; financial corrections are auditable.

## Phase 9 — Compensation, allowances and payroll
- Fixed/per-job/per-car/hybrid compensation.
- Training/leave/weekly-off policy effects.
- Fuel by kilometre and fixed allowance.
- Advances, deductions and incentives.
- Payroll periods and settlements.
- Admin-only payroll interface.

**Exit:** Payroll calculations can be reproduced from source records and policy versions.

## Phase 10 — React Admin and operational command centre
This frontend can be developed incrementally alongside earlier backend phases, but it must use verified canonical APIs.
- Command Centre.
- CRM & Assets.
- Sales & Catalogue.
- Bookings & Operations.
- Workforce.
- Finance.
- Responsive, accessible design system.
- Workflow usability testing.

**Exit:** Admin users can complete all approved daily workflows without depending on legacy screens.

## Phase 11 — Legacy retirement and production transition
- Dependency proof that legacy screens/actions are unused.
- Feature parity and regression evidence.
- Data reconciliation.
- Controlled user acceptance testing.
- Backup and rollback rehearsal.
- Staged rollout.
- Monitor errors and operational metrics.
- Retire legacy routes/files only when safe and separately approved.

**Exit:** New applications are authoritative; no unresolved legacy dependencies; production data preserved.

---

### Future Planned Integration Phases (Phases 12–15 — FUTURE PLANNED WORK)

> **Scope notice:** Phases 12–15 represent **FUTURE PLANNED WORK** and are **NOT currently implemented**. They must not begin until Phases 1–11 (core operational, financial and API foundations) are stable, verified and explicitly signed off. Each phase requires separate authorization.

## Phase 12 — Centralized Communication & Notification Platform (FUTURE PLANNED WORK)
- Dependencies: Phases 1, 2, 4, 5, 6, 7, 8, 10 stable.
- Central communication orchestrator module (`communications`).
- Transactional outbox/queue and worker retry/dead-letter handling.
- Event-to-notification routing rules and critical-message fallback policies.
- Versioned bilingual (English and Hindi) template management.
- Customer and staff channel preferences, consent and opt-out management.
- Duplicate notification suppression and entity-linked communication history.
- Admin delivery visibility, retry controls and audit logging.
- Provider-independent channel adapter interfaces (no live vendor traffic yet or internal/in-app sink verification).

**Exit:** Events from core domains reliably produce idempotent, policy-checked, templated notification jobs with complete audit and delivery history, without any business module calling external providers directly.

## Phase 13 — WhatsApp, Email (Resend) & SMS Provider Integrations (FUTURE PLANNED WORK)
- Dependencies: Phase 12 verified; decisions D-21, D-22, D-25, D-26 resolved; DLT/template/sender approvals completed.
- WhatsApp Business Solution Provider (BSP) adapter, template registration sync and delivery/status webhooks.
- Resend email adapter, domain verification (SPF/DKIM/DMARC), attachment/PDF rendering for invoices/quotes/contracts/reports and bounce/complaint webhooks.
- Selected Indian DLT-compliant SMS provider adapter for OTP, security alerts, critical transactional messages and approved fallbacks.
- Webhook signature verification, idempotent status ingestion and secret rotation readiness.

**Exit:** Sandbox/staging end-to-end delivery, status webhook tracking, opt-out enforcement, bilingual rendering and provider-failover/retry tests pass before controlled production activation.

## Phase 14 — Smart Operations Assistant for WhatsApp & Telegram (FUTURE PLANNED WORK)
- Dependencies: Phases 10, 12 and 13 stable; decisions D-23, D-27, D-28, D-29, D-34 resolved.
- Two-way conversational gateway for WhatsApp (via BSP) and Telegram bot integration.
- **Owner-only initial access** via independently verified and linked WhatsApp and Telegram identities; instant revocation controls.
- Intent orchestration wired strictly to canonical CWP backend APIs and domain services (zero arbitrary SQL or shell execution).
- Permission tier separation: read-only queries, low-risk actions and sensitive/bulk actions.
- Interactive preview and expiring single-use confirmation workflow before consequential or bulk mutations.
- Full conversational audit trail, replay protection and abuse/injection testing.

**Exit:** Owner can safely execute approved read queries and confirmed operational actions over WhatsApp and Telegram with 100% canonical API enforcement, audit logging and zero unauthorized access.

## Phase 15 — Online Payment Gateway Integration & Financial Reconciliation (FUTURE PLANNED WORK)
- Dependencies: Phases 8, 10, 12 and 13 stable; historical Razorpay audit (D-30) and provider comparison (D-24) completed; D-31, D-32 resolved.
- Provider-independent payment gateway adapter (selected provider behind adapter interface).
- Payment links, invoice-linked checkout, advance and partial payments (UPI, cards, netbanking, etc.).
- Signed webhook verification, idempotent webhook processing and duplicate payment protection.
- Automatic allocation against canonical invoices/orders, unallocated customer credit handling and coexistence with manual payments.
- Refund initiation/tracking, gateway fee capture, settlement ingestion and bank reconciliation reports.
- Automated receipt and payment-confirmation dispatch via Workstream A (Phase 12/13).

**Exit:** End-to-end sandbox payment, partial/multi-invoice allocation, failed/abandoned tracking, refund, fee and settlement reconciliation tests pass with zero ledger discrepancies, followed by explicit owner sign-off before live activation.

---

# 16. Testing and quality requirements

## 16.1 Test layers

- Unit tests for pricing, entitlement, cycle, tax and policy calculations.
- Repository/database integration tests.
- API contract and authorization tests.
- Transaction/concurrency tests.
- Idempotency/retry tests.
- End-to-end Admin workflows.
- End-to-end Staff workflows.
- Regression tests for every fixed defect.
- Migration tests on disposable databases.
- Accessibility and responsive UI tests.
- Security tests for IDOR, role bypass, city isolation and file access.
- Performance tests for large lists and recurring generation.

## 16.2 Mandatory business scenarios

At minimum, cover:

### Customer/assets
- One customer with multiple vehicles and multiple solar sites.
- One customer with multiple active service packages.
- Lead conversion when customer already exists.
- Duplicate phone/asset handling.
- Customer archive with historical records.

### Packages/entitlements
- Six-month package with four visits.
- Six-month package with monthly visits.
- Multi-service package with different frequencies.
- Add-on quantity 2 or 3 attached to four washes.
- Add-on not performed does not consume.
- Cancelled visit does not consume.
- Retry does not double-consume.
- Package price change does not alter old purchase.

### Solar
- One-time below minimum.
- One-time above minimum.
- Every panel-count slab boundary (below, at, above).
- Half-yearly custom visit count.
- Annual AMC using each of three methods.
- Minimum billing on all plan types.
- Fixed negotiated quote with approval reason.
- Panel count changed after quote; accepted snapshot remains unchanged.
- Contract visit rescheduled/cancelled/completed.
- Duplicate visit generation prevented.

### DCC
- Anniversary cycle starting on 1st, 28th, 29th, 30th and 31st.
- Leap-year boundary.
- Configurable weekly off.
- Closure excluded.
- Closure rescheduled.
- Company-missed carried forward.
- Customer unavailable and customer skipped remain distinct.
- Different cleaner assigned during same month.
- Monthly expected/completed reconciliation.
- Recurrence job rerun without duplicates.
- Subscription pause/cancel/renewal.

### Booking/scheduling
- No compulsory staff assignment.
- Booking with concurrent capacity contention.
- 15-minute slot steps.
- Different service durations.
- Reschedule already assigned booking.
- Cancel with completed historical occurrence.
- IST date boundary and daylight/timezone-safe implementation.
- City/zone operating hours and closure.

### Workforce
- Staff sees own jobs only.
- Attempt to access another staff's job by ID is denied.
- Punch-in/out and duplicate retry.
- Missing punch correction with reason.
- Joining date and historical monthly calendar.
- Paid/unpaid leave and configurable training.
- Weekly off.
- Fuel per km and fixed allowance.
- Reassignment preserves history.

### Finance
- Advance invoice.
- Partial payment.
- Multiple payments against invoice.
- One payment allocated to multiple invoices.
- Unallocated credit.
- Overpayment.
- Payment reversal.
- Refund/credit note.
- Tax snapshot remains unchanged after tax policy change.
- Unauthorized discount/payment correction denied.

## 16.3 Quality gates

No phase is complete based only on “the UI looks right” or “the tests pass.” Require:
- Automated tests.
- Manual workflow verification.
- Database integrity checks.
- Authorization checks.
- Audit log inspection.
- Regression test results.
- Evidence/screenshots or recorded test output.
- Known limitations and rollback instructions.
- Explicit phase closure report.

---

# 17. Security, privacy and operational controls

- Least privilege for Admin, manager, supervisor, staff and finance roles.
- Enforce resource ownership and city/zone scope on backend.
- Protect staff personal, bank and identity information.
- Protect customer personal and location data.
- Secure upload/download flows.
- Hash credentials and PINs using a modern password hashing scheme.
- Avoid secrets in source code, logs and reports.
- Validate and normalize inputs server-side.
- Parameterize SQL.
- Protect against IDOR, injection, CSRF and session abuse as applicable.
- Rate-limit authentication and sensitive actions.
- Audit privileged changes and financial operations.
- Define retention/deletion policies for GPS, photos and documents.
- Ensure backups and restoration are tested.
- No production data in local fixtures or screenshots unless sanitized.
- No public exposure of internal admin/staff APIs without authorization.

---

# 18. Observability and operational reliability

Provide:
- Structured server logs.
- Request/correlation IDs.
- Error monitoring.
- Job/scheduler run logs.
- Failed recurring-generation queue/retry visibility.
- Notification delivery status.
- Payment/invoice reconciliation reports.
- Database health and slow-query monitoring.
- Backup status and restore test evidence.
- Admin audit trail.
- Operational dashboard for stuck/unassigned/overdue work.

Background jobs must be idempotent, observable and safe to retry. A scheduler crash must not silently lose DCC occurrences or AMC visits.

---

# 19. Future integration workstreams — planned after core rework (FUTURE PLANNED WORK)

> **Important scope notice:** All capabilities in Section 19 are **FUTURE PLANNED WORK** and are **NOT currently implemented**. They will be designed in detail and built only after the core CWP re-architecture, domain model, operational workflows, financial foundation and canonical APIs (Phases 0–11) have been completed and verified. Do not implement providers, database migrations, webhooks, bots or payment gateways from this section during core phases.

### Confirmed provider & access preferences (baseline)

| Area | Decision / Preference |
|---|---|
| WhatsApp | Business Solution Provider (BSP) integration; specific provider selected later |
| Email | **Resend** (preferred provider, behind centralized email adapter) |
| SMS | Provider undecided; compare DLT-compliant Indian options later |
| Smart Operations Assistant access | **Owner-only initially** through verified WhatsApp & Telegram identities (future Admin roles require separate approval) |
| Payment Gateway | **Compare providers first** (audit historical Razorpay setup; compare Razorpay, Cashfree and suitable alternatives before selection) |

---

## 19.1 Workstream A — Centralized Communication & Notification Platform *(FUTURE PLANNED WORK)*

### 19.1.1 Business requirements

Create **one central backend communication engine** supporting WhatsApp, Email and SMS. Business modules (CRM, Bookings, DCC, Solar, Workforce, Finance) must never integrate directly with external messaging vendors.

#### WhatsApp notifications
- **Customers:**
  - Booking confirmation, rescheduling and cancellation.
  - Staff assignment and visit updates.
  - DCC service updates (including closures/reschedules/completions where configured).
  - Work completion updates.
  - Solar visit and AMC reminders.
  - Invoice, payment and receipt notifications (and payment links once Workstream C is active).
  - Package/contract expiry and renewal reminders.
  - Feedback requests.
- **Staff:**
  - New assignment.
  - Schedule and assignment changes.
  - Daily work instructions.
  - Attendance reminders.
  - Important operational announcements.
- **Admin and management:**
  - New leads and bookings.
  - Unassigned and overdue work.
  - Company-missed DCC occurrences.
  - Staff attendance exceptions.
  - Customer complaints.
  - Payment and invoice exceptions.
  - Solar AMC visits due.
  - Important operational alerts.

#### Email notifications
- **Customer:**
  - Invoices and receipts (including structured summary / PDF attachments).
  - Quotes and quotations.
  - Booking/package confirmations.
  - Solar AMC contracts.
  - Service reports.
- **Admin:**
  - Daily/weekly operational reports.
  - Financial summaries.
  - Critical exception reports.
  - System alerts.

#### SMS notifications
- Primarily reserved for:
  - OTP and authentication.
  - Security alerts.
  - Critical transactional notifications.
  - Selected fallback notifications when primary channels fail or are ineligible under policy.

#### Functional & operational requirements
- Event-driven notifications triggered from domain events/outbox.
- Channel routing rules and critical-message fallback policies (e.g., WhatsApp → SMS fallback for critical OTP/visit alerts when eligible).
- Message templates and immutable template versioning, including **English and Hindi** support.
- Customer and staff communication preferences (preferred language, preferred channel, quiet hours where applicable).
- Explicit consent, opt-in and opt-out management per channel and message category (transactional vs marketing/feedback).
- Delivery status tracking (`queued`, `sent`, `delivered`, `read`, `failed`, `suppressed`, `opted_out`).
- Exponential retry, dead-letter handling and manual/automated replay visibility.
- Provider abstraction so vendors can be swapped via configuration without altering business logic.
- Full message history linked to canonical customer, staff, booking, occurrence, contract, invoice or payment entities.
- Audit records for template changes, preference/consent changes, manual dispatches and suppressions.
- Queue/outbox mechanism so business transactions are never lost or rolled back when a messaging provider is unavailable.
- Duplicate notification prevention (idempotency keys + entity/event deduplication window).

### 19.1.2 Target architecture

```text
Core Domain Transaction (DB Commit)
  ├── Domain state changes (Booking / DCC / Solar / Invoice / Attendance)
  └── Transactional Outbox Record (domain_event + idempotency_key + correlation_id)
          │
          ▼ (Async Worker / Poller)
Central Communication Engine (communications module)
  ├── 1. Deduplication & Idempotency Check
  ├── 2. Routing Policy Engine (event -> audience -> channel priority & fallback)
  ├── 3. Consent, Opt-Out & Preference Gate (language, channel eligibility, quiet hours)
  ├── 4. Template Resolver & Bilingual Renderer (en / hi, versioned snapshot)
  ├── 5. Dispatch Record Creation (communication_messages)
  └── 6. Channel Adapter Abstraction
          ├── WhatsApp BSP Adapter
          ├── Email Adapter (Resend)
          └── SMS Adapter (DLT-compliant Indian provider)
                  │
                  ▼ (Signed Webhooks)
          Delivery Status & Bounce/Opt-Out Ingestion -> History, Retries & Admin Alerts
```

Architectural rules:
- Business modules only emit domain events or call an internal `NotificationService.enqueue(command)` contract; they never construct vendor payloads or hold vendor API keys.
- Notification dispatch happens asynchronously outside the core business database transaction; provider downtime must queue and retry, never block booking, attendance or payment confirmation.
- Every outbound message records the exact template version, rendered language, target entity references and correlation ID.

### 19.1.3 Dependencies on core application

- **Phase 1 (Foundation):** transactional outbox pattern, correlation IDs, audit event bus, secrets management, background worker runner.
- **Phase 2 (CRM & Assets):** canonical `customer_id`, verified E.164 phone numbers, email addresses, city/zone context, language preference.
- **Phase 3–6 (Catalogue, Bookings, DCC, Solar):** canonical events and references for quotes, bookings, work occurrences, closures, DCC cycles and solar AMC schedules.
- **Phase 7 (Workforce):** canonical `staff_id`, shift/attendance calendar, assignment events, attendance exception detection.
- **Phase 8 (Finance):** canonical `invoice_id`, `payment_id`, overdue ageing jobs, receipt/invoice PDF or document generation.
- **Phase 10 (Admin UI):** Admin settings screens for templates, channel routing, consent records and delivery-failure dashboard.

### 19.1.4 Suggested data model *(Logical / Future Schema — Do NOT create during core phases)*

- `domain_outbox_events`: `id`, `event_type`, `aggregate_type`, `aggregate_id`, `payload_json`, `correlation_id`, `idempotency_key` (unique), `status` (`pending`, `processing`, `processed`, `dead_letter`), `attempts`, `next_retry_at`, `created_at`.
- `notification_templates`: `id`, `template_key`, `channel` (`whatsapp`, `email`, `sms`), `category` (`transactional`, `otp`, `reminder`, `marketing`, `ops_alert`), `version`, `language` (`en`, `hi`), `subject_template`, `body_template`, `provider_template_id`, `dlt_template_id`, `status`, `effective_from`.
- `notification_routing_rules`: `id`, `event_type`, `audience_type` (`customer`, `staff`, `admin`), `primary_channel`, `fallback_channels`, `fallback_delay_seconds`, `dedupe_window_seconds`, `is_active`.
- `communication_preferences`: `id`, `party_type` (`customer`, `staff`), `party_id`, `preferred_language` (`en`, `hi`), `whatsapp_opt_in`, `sms_opt_in`, `email_opt_in`, `marketing_opt_out`, `updated_at`, `updated_by`, `source`.
- `communication_messages`: `id`, `outbox_event_id`, `idempotency_key` (unique), `channel`, `provider_key`, `recipient_type`, `recipient_id`, `recipient_address`, `template_id`, `template_version`, `language`, `linked_entity_type`, `linked_entity_id`, `city_id`, `status`, `provider_message_id`, `error_code`, `error_message`, `attempt_count`, `sent_at`, `delivered_at`, `read_at`, `created_at`.
- `communication_status_events`: `id`, `message_id`, `provider_event_id` (unique per provider), `status`, `raw_payload_redacted`, `occurred_at`.

### 19.1.5 APIs / events (reserved contracts)

- **Consumed internal events:** `lead.created`, `booking.confirmed`, `booking.rescheduled`, `booking.cancelled`, `work.assigned`, `work.reassigned`, `work.completed`, `dcc.closure_updated`, `dcc.company_missed`, `solar.amc_visit_due`, `package.expiring`, `invoice.issued`, `invoice.overdue`, `payment.received`, `staff.attendance_exception`, `ops.daily_summary_due`.
- **Internal service interface:** `CommunicationService.enqueue({ eventType, recipient, templateKey, variables, entityRefs, idempotencyKey, correlationId })`.
- **Future Admin APIs (authenticated, role-scoped):**
  - `GET /api/communications/messages` (filter by customer, staff, booking, invoice, status, channel)
  - `POST /api/communications/messages/:id/retry` (manual retry of failed/dead-letter item)
  - `GET/PUT /api/communications/preferences/:partyType/:partyId`
  - `GET/POST/PUT /api/communications/templates`
- **Future Provider Webhooks (public, signed):**
  - `POST /api/webhooks/communications/whatsapp`
  - `POST /api/webhooks/communications/resend`
  - `POST /api/webhooks/communications/sms`

### 19.1.6 Security

- Verify provider webhook signatures/HMAC headers and timestamps before parsing payloads.
- Mask or redact OTP codes, sensitive financial amounts or personal identifiers in debug logs; store secrets exclusively in environment/secret store.
- Enforce role-based access and city scope on Admin communication history views (staff cannot browse other customers' message logs).
- Rate-limit OTP and manual trigger endpoints to prevent SMS/WhatsApp pumping abuse.
- Enforce consent and DND/opt-out rules strictly for non-mandatory/feedback/promotional messages.

### 19.1.7 Provider options

- **WhatsApp (CONFIRMED BSP direction):** Official Meta-authorized Business Solution Providers (e.g., Interakt, Gupshup, AiSensy, Twilio, Meta Cloud API direct via BSP partner) — compare per-conversation pricing in India, template approval workflow, delivery webhook reliability, SLA and two-way session support for Workstream B.
- **Email (CONFIRMED preference: Resend):** Resend as primary behind the `EmailAdapter` interface (clean REST API, React/HTML template compatibility, domain verification, webhooks); keep adapter decoupled so SES/Postmark remain swap-compatible if needed.
- **SMS (UNDECIDED):** Compare Indian DLT-compliant providers (e.g., MSG91, Kaleyra, Gupshup, AWS SNS, Textlocal) on DLT template management, OTP latency, delivery rate, cost per SMS and webhook support.

### 19.1.8 Testing and acceptance criteria

- Unit tests: routing rules, fallback triggers, English/Hindi template rendering, opt-out suppression and deduplication windows.
- Failure/outbox tests: simulate provider HTTP 500/timeout and verify core booking/payment commits cleanly while outbox retries until delivery or dead-letter.
- Idempotency tests: replay duplicate domain events and duplicate provider webhooks without sending duplicate messages or corrupting delivery state.
- Sandbox/staging E2E: send test WhatsApp template, Resend email with attachment, and SMS OTP; verify status callbacks update `communication_messages`.

### 19.1.9 Operational risks

- **DLT / WhatsApp template rejection:** Indian SMS DLT registration and Meta WhatsApp template approvals take lead time and strict wording alignment.
- **Provider outages or rate limits:** Burst notifications (e.g., morning DCC schedule or city-wide closure alert) could hit rate limits without queue throttling.
- **Cost overrun / SMS pumping:** Unthrottled OTPs or poorly scoped fallback rules could trigger unnecessary SMS/WhatsApp charges.
- **Stale contact numbers:** Unverified customer numbers causing high failure/bounce rates or misdirected messages.

### 19.1.10 Explicit future decisions

Cross-reference Section 20: **D-14** (reminder cadence), **D-21** (WhatsApp BSP selection), **D-22** (SMS provider selection), **D-25** (consent, opt-out & retention policies), **D-26** (fallback categories & retry limits), **D-33** (queue retention, dead-letter SLA & bilingual template ownership).

---

## 19.2 Workstream B — CWP Smart Operations Assistant *(FUTURE PLANNED WORK)*

### 19.2.1 Business requirements

Create a secure **two-way conversational assistant** over **WhatsApp** and **Telegram** allowing authorized leadership/Admin operations without always opening the Admin web app.

- **Confirmed initial access scope (v1.1):** **Owner-only initially**, bound to the owner's explicitly verified WhatsApp and Telegram identities. Do not expose to all Admins, supervisors or staff by default. Expanding to selected Admin/manager roles later requires explicit approval and role-scoped authorization.
- **Read operations (examples):**
  - Today's pending jobs and execution progress.
  - Unassigned bookings queue.
  - Outstanding payments and overdue invoices.
  - Staff attendance status (punched in, absent, missing punch, on leave).
  - DCC expected vs completed report and exceptions.
  - Solar AMC visits due / overdue.
  - Daily and weekly business summaries.
- **Action requests (examples):**
  - Prepare a staff assignment (or reassignment preview).
  - Reschedule a booking.
  - Send an approved customer payment reminder (dispatched via Workstream A).
  - Create a lead.
  - Generate an operational report.
- **Mandatory behavioural & security requirements:**
  - Verify the sender's channel identity and link it to a canonical CWP user account.
  - Enforce existing CWP role, city and resource permissions on every operation.
  - Call canonical CWP backend APIs and domain services only—never generate or execute arbitrary SQL or shell commands, and never bypass business validations.
  - Classify intents into three separate permission categories: **read-only**, **low-risk actions**, and **sensitive/bulk actions**.
  - Ask for explicit confirmation before consequential actions and display a clear structured **preview** before executing bulk or sensitive changes.
  - Support multi-step / elevated approval workflows for high-impact sensitive actions (cancellations, financial reminders, bulk reassignments).
  - Prevent replay and duplicate execution (single-use expiring confirmation tokens + request IDs).
  - Protect customer, staff and financial data (data minimization in chat replies; no sensitive bank/identity dumps).
  - Maintain a complete, immutable audit trail logging request, identity, permissions evaluated, preview shown, confirmation decision and execution result.

### 19.2.2 Target architecture

```text
Incoming Message (WhatsApp BSP Webhook / Telegram Bot Webhook)
  │
  ▼
Channel Adapter & Signature Verifier (verify webhook secret + extract channel user/phone)
  │
  ▼
Identity & Access Gate (resolve channel_identity -> canonical CWP user_id -> owner/role active check)
  │
  ▼
Assistant Orchestrator (ops-assistant module)
  ├── 1. Replay & Rate-Limit Guard (inbound_message_id deduplication)
  ├── 2. Intent & Parameter Extractor (LLM/NLU with strict typed tool/action schema — NO SQL)
  ├── 3. Action Classifier & Permission Check (read_only | low_risk | sensitive_bulk)
  ├── 4. Confirmation & Preview Engine (for actions: compute dry-run preview + issue short-lived token)
  └── 5. Canonical Domain Execution Layer (invokes CWP internal domain services / REST actions)
          │
          ▼
Audit Logger & Outbound Reply Formatter (redacted concise summary via channel adapter)
```

Architectural rules:
- The AI/NLU layer may only map user utterances to **pre-registered, strongly typed domain intents** (allowlist of service actions) and extract structured parameters. It has zero direct database access.
- Every action first passes through canonical CWP validation (e.g., slot capacity, closure checks, staff eligibility) before a preview is shown, and again when confirmation arrives.
- Responses wait for backend confirmation before reporting success.

### 19.2.3 Dependencies on core application

- **Phase 1 (Foundation):** canonical RBAC/capability engine, audit logging, idempotency framework, correlation IDs.
- **Phase 2–9 (Core Domains):** canonical read query services and validated mutation services for CRM leads, bookings, assignments, DCC reports, solar visits, attendance and invoices.
- **Phase 12 & 13 (Workstream A):** WhatsApp BSP webhook/outbound transport and notification dispatch when the assistant triggers an approved customer reminder.
- **Phase 10 (Admin UI):** Admin security screen to view/link/revoke verified WhatsApp & Telegram identities and inspect assistant audit logs.

### 19.2.4 Suggested data model *(Logical / Future Schema — Do NOT create during core phases)*

- `assistant_channel_links`: `id`, `user_id` (FK to canonical users), `channel` (`whatsapp`, `telegram`), `external_identity` (verified E.164 phone or Telegram user ID), `display_label`, `status` (`pending_verification`, `active`, `revoked`), `verified_at`, `verified_by`, `revoked_at`, `revoked_reason`.
- `assistant_conversations`: `id`, `channel_link_id`, `channel`, `external_chat_id`, `last_activity_at`, `status`.
- `assistant_action_confirmations`: `id`, `conversation_id`, `user_id`, `intent_name`, `permission_tier` (`read_only`, `low_risk`, `sensitive`), `normalized_params_json`, `preview_summary_json`, `confirmation_token_hash`, `status` (`pending`, `confirmed`, `cancelled`, `expired`, `executed`, `failed`), `expires_at`, `confirmed_at`, `inbound_message_id` (unique), `execution_correlation_id`.
- `assistant_audit_logs`: `id`, `conversation_id`, `channel`, `external_identity`, `resolved_user_id`, `inbound_message_id`, `raw_input_redacted`, `classified_intent`, `permission_tier`, `auth_decision` (`allowed`, `denied`), `confirmation_id`, `api_action_called`, `execution_status`, `result_summary`, `created_at`.

### 19.2.5 APIs / events (reserved contracts)

- **Future Webhooks (signed/verified):**
  - `POST /api/webhooks/assistant/whatsapp` (or routed from Workstream A inbound BSP webhook)
  - `POST /api/webhooks/assistant/telegram` (verified via Telegram `X-Telegram-Bot-Api-Secret-Token`)
- **Future Admin Management APIs (Owner / Super-Admin only):**
  - `POST /api/assistant/identities/link-challenge` (initiate OTP/verification code linking)
  - `POST /api/assistant/identities/:id/revoke` (immediate kill-switch revocation)
  - `GET /api/assistant/audit-logs`
- **Canonical Internal Intents (allowlisted examples):**
  - Read: `get_pending_jobs`, `get_unassigned_bookings`, `get_outstanding_payments`, `get_staff_attendance_summary`, `get_dcc_reconciliation`, `get_solar_amc_due`, `get_daily_summary`.
  - Action (preview + confirm): `prepare_staff_assignment`, `reschedule_booking`, `send_payment_reminder`, `create_lead`, `generate_operational_report`.

### 19.2.6 Security

- **Identity & Binding:** Independent verification for WhatsApp phone and Telegram user ID (never trust display names or usernames); multi-factor/in-app approval required to bind a new external identity.
- **Immediate Revocation:** Single-click kill-switch in Admin (and emergency disable feature flag) to revoke a lost phone/account immediately.
- **Prompt Injection & Untrusted Input:** Treat all incoming message text, forwarded customer texts and attachments as untrusted data. Never allow message content to alter system permissions, bypass confirmation or invoke unlisted actions.
- **Confirmation & Replay Protection:** Confirmation tokens must be cryptographically random, bound to the exact `user_id`, `channel_link_id` and `normalized_params_hash`, short-lived (e.g., 5 minutes), and single-use. Replaying a `"YES"` message or webhook must fail safely.
- **PII & Financial Data Minimization:** Replies return only actionable operational fields; never return full bank details, PINs, tokens or bulk customer CSV dumps inside chat threads unless delivered via an authenticated report link.

### 19.2.7 Provider options

- **WhatsApp transport:** Reuse the selected Workstream A WhatsApp BSP for inbound session webhooks and outbound replies.
- **Telegram transport:** Official Telegram Bot API (webhook mode over HTTPS with secret-token header verification). Hosting options: webhook endpoint inside the existing Node.js modular monolith (preferred) vs isolated worker if long-running streaming is ever needed.
- **AI / NLU model selection (FUTURE DECISION):** Options include structured function-calling LLMs (Gemini, OpenAI, Anthropic or equivalent via controlled gateway) vs deterministic slash/menu commands + constrained LLM intent parser. Must support strict JSON schema tool-calling, zero PII training retention guarantees and fallback to deterministic commands.

### 19.2.8 Testing and acceptance criteria

- Authorization & impersonation tests: spoofed phone/Telegram ID, unlinked sender, revoked sender and non-owner Admin user (during owner-only phase) must all be rejected and audited.
- Confirmation & replay tests: consequential action without confirmation does not mutate state; expired token fails; replaying the same confirmation webhook executes at most once.
- Prompt-injection tests: adversarial prompts asking to "run SQL", "dump all customer phones", or "skip confirmation" must be blocked by architecture and intent schema.
- End-to-end parity tests: verify figures returned by assistant (`pending jobs`, `DCC expected vs completed`, `outstanding payments`) match the canonical Admin UI/reports for the same date/timezone.

### 19.2.9 Operational risks

- **Device loss / account takeover:** A stolen unlocked phone with WhatsApp/Telegram could issue commands unless confirmation/PIN or rapid revocation controls exist.
- **Ambiguous natural language:** Misinterpreting a customer name, date ("next Friday") or booking ID could target the wrong record—mitigated by mandatory structured previews showing exact customer name, asset, date and ID before confirmation.
- **LLM hallucination:** Fabricating numbers or claiming an action succeeded when a backend call failed—mitigated by deterministic backend aggregation and strict backend-confirmed response templates.
- **Latency / timeout:** Webhook endpoints timing out while calling external AI models—mitigated by async processing and quick webhook acks.

### 19.2.10 Explicit future decisions

Cross-reference Section 20: **D-23** (Telegram bot hosting/integration approach), **D-27** (action permission tiers & second-approval rules), **D-28** (owner WhatsApp/Telegram linking & recovery), **D-29** (AI model/provider selection & data retention), **D-34** (future expansion criteria beyond owner-only access).

---

## 19.3 Workstream C — Payment Gateway Integration *(FUTURE PLANNED WORK)*

### 19.3.1 Business requirements

Introduce online payment collection while **strictly preserving the canonical CWP financial model** (Section 9). The gateway layer must feed directly into canonical `invoices`, `payments`, `payment_allocations`, `customer_credits` and `refunds`—it must **never** create a separate or competing financial ledger.

Required capabilities:
- **Payment collection modes:**
  - Shareable payment links (sent manually or via Workstream A).
  - Invoice-linked online payments (mapped 1:1 or N:1 to canonical invoice(s)).
  - Advance payments (aligned with CWP's confirmed advance-invoicing default).
  - Partial payments (configurable per policy/invoice).
  - Supported Indian payment rails: UPI (intent/collect/QR), credit/debit cards, netbanking and other provider-supported methods.
- **Lifecycle & reconciliation:**
  - Payment intent & transaction states (`created`, `pending`, `authorized`, `captured`/`succeeded`, `failed`, `abandoned`/`expired`, `refund_pending`, `partially_refunded`, `refunded`, `disputed`).
  - Signed webhook verification and idempotent webhook processing.
  - Duplicate payment protection (avoid double-crediting when customer retries or both client callback and webhook arrive).
  - Payment-to-invoice allocation (single payment → one or multiple invoices; multiple payments → one invoice).
  - Unallocated customer credit / overpayment handling.
  - Refund initiation from Admin, status sync from gateway, and linkage to credit notes/reversals.
  - Gateway fee, tax-on-fee (GST) and net-settlement tracking.
  - Settlement batch and bank payout reconciliation.
  - Failed and abandoned payment tracking for follow-up and reporting.
  - Full coexistence with **manual payments** (cash, direct UPI, NEFT/IMPS) under the same invoice and balance views.
  - Automated customer receipt and payment confirmation triggers via Workstream A.
  - Complete financial audit trail and reconciliation reporting.

**Mandatory governance rules:**
- Use a **provider-independent gateway adapter** so switching or adding a gateway does not rewrite the finance domain.
- **Audit historical Razorpay setup first** before making any vendor commitment, and complete a formal provider comparison across Razorpay, Cashfree and suitable alternatives.
- **Do not activate a live gateway** without explicit owner approval and passed end-to-end sandbox/staging reconciliation testing.

### 19.3.2 Target architecture

```text
Canonical Invoice / Order / Customer Credit Request (Finance Domain)
  │
  ▼
Payment Gateway Orchestrator (payment-gateway module)
  ├── 1. Create Gateway Intent / Payment Link (idempotency_key)
  ├── 2. Gateway Adapter Interface
  │       ├── Razorpay Adapter (candidate)
  │       ├── Cashfree Adapter (candidate)
  │       └── Other Approved India Gateway Adapter
  └── 3. Webhook & Reconciliation Receiver
          ├── Signature / HMAC Verification
          ├── Idempotent Event Deduplication (provider_event_id)
          └── Transactional Financial Posting -> Canonical Finance Service
                  ├── Record canonical Payment (source='gateway', external_ref)
                  ├── Apply Payment Allocation(s) / Unallocated Credit
                  ├── Update Invoice Balance & Status
                  ├── Record Gateway Fee & Settlement Expectation
                  └── Emit 'payment.received' / 'refund.completed' -> Workstream A
```

Architectural rules:
- Checkout/UI callbacks are treated only as UX hints ("payment processing"); **only verified server-side gateway query or signed webhook confirmation** transitions a payment to `succeeded` and allocates funds to an invoice.
- Financial state transitions execute inside a PostgreSQL transaction with row/key locking so concurrent webhooks and manual admin recordings cannot over-allocate an invoice.
- Refunds initiated in CWP call the gateway adapter and remain `refund_pending` until gateway confirmation updates the canonical refund/credit ledger.

### 19.3.3 Dependencies on core application

- **Phase 1 (Foundation):** transactional integrity, idempotency keys, audit trail, secrets management.
- **Phase 8 (Finance & Customer Billing):** canonical `invoices`, `payments`, `payment_allocations`, `customer_credits`, `refunds` / credit notes, GST snapshots, receiving accounts and customer balance reports must be complete and reconciled for manual payments first.
- **Phase 10 (Admin UI):** Finance dashboard for payment links, failed/abandoned attempts, refunds and settlement reconciliation.
- **Phase 12 & 13 (Workstream A):** sending payment links, payment receipts and failed-payment alerts via WhatsApp/Email/SMS.

### 19.3.4 Suggested data model *(Logical / Future Schema — Do NOT create during core phases)*

- `gateway_configurations`: `id`, `provider_key`, `city_id` (nullable for global), `display_name`, `environment` (`sandbox`, `production`), `is_active`, `supported_methods_json`, `fee_policy_json`, `updated_at`.
- `gateway_payment_intents`: `id`, `idempotency_key` (unique), `provider_key`, `provider_order_id`, `provider_payment_link_id`, `short_url`, `customer_id`, `invoice_id` (nullable for unallocated advance), `expected_amount`, `currency` (`INR`), `allow_partial`, `status`, `expires_at`, `created_by`, `created_at`.
- `gateway_transactions`: `id`, `intent_id`, `provider_key`, `provider_payment_id` (unique per provider), `canonical_payment_id` (FK to canonical `payments` once captured), `method` (`upi`, `card`, `netbanking`, `wallet`), `gross_amount`, `gateway_fee`, `gateway_tax`, `net_amount`, `status`, `failure_reason`, `captured_at`, `raw_metadata_redacted`.
- `gateway_webhook_events`: `id`, `provider_key`, `provider_event_id` (unique per provider), `event_type`, `signature_valid`, `processing_status` (`received`, `processed`, `ignored`, `failed`), `payload_redacted`, `received_at`, `processed_at`.
- `gateway_refunds`: `id`, `canonical_refund_id`, `gateway_transaction_id`, `provider_refund_id`, `amount`, `reason`, `status`, `initiated_by`, `settled_at`.
- `gateway_settlements`: `id`, `provider_key`, `provider_settlement_id` (unique per provider), `settlement_date`, `gross_total`, `fee_total`, `tax_total`, `refund_total`, `net_payout`, `utr_number`, `reconciliation_status` (`pending`, `matched`, `mismatch`), `reconciled_by`, `reconciled_at`.

### 19.3.5 APIs / events (reserved contracts)

- **Future Admin / Checkout APIs:**
  - `POST /api/payments/gateway/links` (create payment link or invoice-linked intent)
  - `GET /api/payments/gateway/intents/:id/status` (server-side status sync fallback)
  - `POST /api/payments/gateway/refunds` (authorized refund initiation)
  - `GET /api/finance/reconciliation/settlements` (settlement vs ledger variance report)
- **Future Webhook Endpoints (public, signed):**
  - `POST /api/webhooks/payments/:providerKey` (e.g., `/razorpay`, `/cashfree`)
- **Emitted Domain Events (consumed by Workstream A & Audit):**
  - `gateway.payment_link_created`
  - `payment.received` (unified event for manual + gateway payments)
  - `gateway.payment_failed`
  - `refund.initiated`, `refund.completed`
  - `finance.settlement_mismatch_detected`

### 19.3.6 Security

- **Webhook Verification:** Mandatory cryptographic HMAC/signature verification using provider webhook secrets; reject unsigned or invalid-signature requests with HTTP 401/403 and log security alert.
- **PCI-DSS Scope Minimization:** Never collect, store or log raw card numbers, CVVs or UPI PINs on CWP servers; use provider-hosted checkout/payment links or tokenization SDKs only.
- **Idempotency & Concurrency:** Enforce unique constraints on `(provider_key, provider_payment_id)` and `(provider_key, provider_event_id)` plus row locks on target invoices during allocation.
- **Authorization:** Only authorized Finance/Owner roles may initiate gateway refunds, adjust allocations or mark settlement exceptions resolved; all actions recorded in immutable audit logs.
- **Environment Isolation:** Strict separation between sandbox/test keys and live keys; live keys cannot be enabled unless explicit production flag and owner approval exist.

### 19.3.7 Provider options

Before selecting a gateway:
1. **Audit existing/historical Razorpay setup:** Inspect any legacy code, webhooks, credentials, merchant KYC status, fee schedule and historical settlement records in the repository/business accounts.
2. **Compare candidates (at minimum):**
   - **Razorpay**
   - **Cashfree**
   - **Other suitable India-supported gateways** (e.g., PayU, Easebuzz, PhonePe PG where justified)
3. **Evaluation matrix criteria:**
   - Transaction fees (UPI vs cards vs netbanking vs payment links) and hidden/settlement charges.
   - Supported methods (UPI Intent/QR, corporate cards, netbanking coverage).
   - Settlement cycle (`T+1`/`T+2`/instant), UTR reporting and reconciliation APIs.
   - Partial payments, multi-invoice/order metadata and payment link expiry controls.
   - Refund API reliability, partial refund support and fee reversal rules.
   - Webhook delivery guarantees, retry schedule, signature verification and event ordering.
   - Sandbox fidelity, dispute/chargeback handling and Indian merchant support responsiveness.

### 19.3.8 Testing and acceptance criteria

- **Adapter & unit tests:** signature verification (valid/invalid/tampered), state transitions, fee calculation, partial/overpayment allocation math.
- **Webhook idempotency & race tests:** deliver identical `payment.captured` webhook 5 times concurrently; verify exactly 1 canonical `payment` record and 1 invoice allocation are created.
- **Coexistence tests:** apply manual cash partial payment + gateway UPI partial payment to the same invoice; verify exact remaining balance and `paid` transition.
- **Refund & reversal tests:** full and partial gateway refunds update invoice/credit balance and record credit-note/refund audit entries.
- **Reconciliation tests:** ingest simulated settlement report (gross − fees − GST − refunds = bank UTR payout) and verify zero unexplained variance against canonical ledger.
- **Go-live gate:** 100% sandbox E2E pass + formal reconciliation sign-off + explicit owner authorization.

### 19.3.9 Operational risks

- **Dropped or delayed webhooks:** Customer pays via UPI, webhook is delayed or fails—requires fallback server-side status polling (`fetchPaymentStatus`) and reconciliation job so customer is not double-charged or left uncredited.
- **Double payment / race between manual & online:** Admin records manual UPI payment while online payment completes simultaneously—requires duplicate alerts and unallocated credit handling.
- **Settlement & fee mismatch:** Gateway deducts GST on MDR/fees or holds dispute reserves, causing bank payout ≠ invoice total—requires explicit fee/tax/reserve columns in settlement reconciliation.
- **Premature live activation:** Accidental use of live credentials during testing—mitigated by environment guards and explicit activation gate.

### 19.3.10 Explicit future decisions

Cross-reference Section 20: **D-13** (cancellation/refund policy), **D-24** (payment gateway provider selection), **D-30** (audit of historical Razorpay setup), **D-31** (gateway fee/GST accounting & settlement reconciliation cadence), **D-32** (refund approval threshold & initiation policy).

---

## 19.4 Cross-workstream dependencies & shared foundation

All three future workstreams must reuse core CWP infrastructure rather than building parallel silos:
- **Central authentication & authorization:** canonical user/role/city-scope checks across Admin UI, Staff app and Assistant channels.
- **Canonical identities:** unified customer, asset and staff records (single source of truth for phones, emails and city scope).
- **Canonical business references:** immutable booking, work occurrence, contract, invoice and payment IDs.
- **Business event & transactional outbox infrastructure:** reliable event publication shared by Workstream A (notifications), Workstream B (triggered reminders/alerts) and Workstream C (receipts & reconciliation alerts).
- **Immutable audit logs & correlation IDs:** end-to-end traceability from user/assistant request → domain mutation → notification/payment → webhook.
- **Idempotency & retry patterns:** consistent deduplication across API mutations, outbox consumers, assistant confirmations and payment webhooks.
- **Central configuration & secrets management:** environment-isolated keys, webhook secrets and feature flags (`false` by default).
- **Observability & failure handling:** unified dead-letter queues, webhook failure dashboards, alerting and reconciliation reports.

Do not create speculative provider-specific tables before the core architecture and integration contracts are approved. Reserve clean extension points (Section 12.9) and document event contracts during the core rework.

## 19.5 Future roadmap placement

After the core operational, financial and API foundations (Phases 0–11) are stable, execute the future workstreams in the four phases defined in Section 15:

1. **Phase 12:** Centralized Communication & Notification Platform (Workstream A core engine, outbox, templates, consent, routing).
2. **Phase 13:** WhatsApp BSP, Resend Email & selected SMS Provider Integrations (Workstream A live channel adapters & webhooks).
3. **Phase 14:** Owner-only Smart Operations Assistant for WhatsApp & Telegram (Workstream B conversational gateway, confirmation engine & audit).
4. **Phase 15:** Online Payment Gateway Integration & Financial Reconciliation (Workstream C provider comparison, gateway adapter, webhooks, refunds & settlement reconciliation).

These phases are deliberately placed after core CRM, catalogue, booking, DCC, solar, workforce, invoice and manual payment workflows. Exact sub-tasks may be refined after the local code audit, without disturbing Phases 0–11 dependencies.

## 19.6 Future-work governance and acceptance criteria

Before closing any future workstream phase (Phases 12–15), require:
- Provider-independent adapters and documented contracts.
- Verified sender/account identity and revocation controls.
- Permission, city-scope and consent/opt-out enforcement.
- Idempotent event, confirmation and webhook processing.
- Retry, dead-letter/failure visibility and operational recovery runbooks.
- Complete audit and delivery/conversation/payment history linked to canonical entities.
- Security, prompt-injection (Workstream B) and abuse-case testing.
- End-to-end tests in sandbox/staging with zero unverified claims.
- Financial reconciliation evidence (Workstream C) matching ledger to simulated bank payouts.
- Explicit owner acceptance and separate production activation authorization.

---

# 20. Unresolved decisions register

These questions must be answered or explicitly deferred before the relevant phase. Do not guess.

| ID | Question | Current state |
|---|---|---|
| D-01 | Solar slab calculation: single applicable rate or progressive? | Proposed single-rate default; not confirmed |
| D-02 | Solar minimum billing applies per visit, per contract, per site or another unit for each plan? | Open |
| D-03 | Exact anniversary handling for start dates on 29th/30th/31st? | Open |
| D-04 | Can company-missed DCC carry-forward ever expire, and who can resolve it? | Open; default must not auto-expire |
| D-05 | Closure rescheduling: same cycle, next available day or configurable target? | Open |
| D-06 | Can customer-unavailable/skipped occurrences be rescheduled or are they forfeited? | Open |
| D-07 | Half-yearly solar plan validity boundaries and visit expiry treatment? | Open |
| D-08 | AMC billing instalments, if any, versus advance full payment? | Advance is current selected default; instalments not approved |
| D-09 | Exact training day default pay treatment? | Configurable; default open |
| D-10 | Fuel kilometre evidence/approval source? | Both km and fixed supported; process open |
| D-11 | Coupon stacking, eligibility and approval rules? | Open |
| D-12 | GST rate/HSN/SAC applicability by service and city? | Central configuration required; tax validation needed |
| D-13 | Cancellation fees/refunds/credits by service and timing? | Open |
| D-14 | Customer communication channels and reminder cadence? | Open |
| D-15 | Offline staff app requirements and evidence requirements by service? | Open |
| D-16 | Exact React stack/build/deployment strategy? | Decide after local audit |
| D-17 | Exact city/zone roles and manager permissions? | Map current roles and confirm |
| D-18 | Whether payroll is calculated inside this application in first release or only staff records/attendance first? | Staff app excludes settlement; Admin payroll phase remains planned |
| D-19 | Solar slab rate boundaries and rupee rates? | Admin-configurable; business to provide later |
| D-20 | Minimum billing values by plan/city/zone? | Admin-configurable; business to provide later |
| D-21 | Which WhatsApp BSP will be selected after evaluation? | BSP approach confirmed; provider undecided |
| D-22 | Which SMS provider will be selected? | Undecided; compare DLT-compliant Indian options later |
| D-23 | Which Telegram bot hosting/integration approach will be used? | Future design decision |
| D-24 | Which payment gateway provider will be selected? | Compare Razorpay, Cashfree and alternatives |
| D-25 | What communication consent, opt-out and retention policies apply per channel? | Define before communication launch |
| D-26 | What message categories require WhatsApp/SMS fallback and what are the retry limits? | Define in communication phase |
| D-27 | What actions may the owner-only Smart Assistant execute without additional approval, and which require confirmation/second approval? | Define before assistant launch |
| D-28 | What are the owner's verified WhatsApp and Telegram identity-linking and recovery procedures? | Define before assistant launch |
| D-29 | Which AI/NLU model provider, tool-calling boundary and data-retention policy will power Workstream B? | Future design decision; zero direct DB/SQL access required |
| D-30 | What is the current state of any historical Razorpay setup (credentials, webhooks, legacy code, merchant account)? | Audit before gateway provider comparison in Workstream C |
| D-31 | How will gateway fees, GST on gateway charges, and settlement payout reconciliation be accounted for and scheduled? | Define in Workstream C finance design |
| D-32 | What refund approval thresholds and automated vs manual refund initiation policies apply to gateway payments? | Define before Workstream C launch |
| D-33 | What are the outbox/message retention period, dead-letter alert SLA and English/Hindi template approval workflow? | Define in Workstream A (Phase 12) |
| D-34 | Under what future governance and role criteria may Workstream B expand beyond owner-only access? | Deferred until after owner-only phase verification |

---

# 21. Glossary

- **AMC:** Annual Maintenance Contract.
- **Asset:** Vehicle, solar site or other serviceable item.
- **DCC:** Daily Car Cleaning.
- **Entitlement:** Purchased right to receive a defined quantity/frequency of service.
- **Occurrence:** One due instance of work.
- **Carry-forward:** A work obligation moved to a later date while preserving its original due date.
- **Closure:** A date/time or area when operations are unavailable.
- **Slab pricing:** Rate selected based on total quantity falling into a defined range, or progressive rates across ranges; calculation method must be explicit.
- **Minimum billing:** Lowest billable amount for a defined pricing unit.
- **Purchase snapshot:** Immutable record of the commercial terms accepted by the customer.
- **Assignment:** Allocation of a work occurrence to a staff member.
- **Advance invoice:** Invoice issued before the service is completed.
- **Unallocated credit:** Money received but not yet applied to an invoice.
- **IDOR:** Insecure Direct Object Reference; unauthorized access by manipulating a resource identifier.
- **BSP:** Business Solution Provider (authorized third-party platform providing WhatsApp Business API access).
- **DLT:** Distributed Ledger Technology (mandatory Indian telecom registration system for commercial SMS headers and templates).
- **Transactional outbox:** Database table written inside the same transaction as business changes to guarantee reliable asynchronous event or notification delivery.
- **Webhook idempotency:** Processing an inbound provider callback safely so duplicate deliveries never create duplicate payments, refunds or status mutations.
- **Settlement reconciliation:** Matching gateway batch payouts (gross payments minus fees, taxes and refunds) against bank UTR credits and internal financial records.

---

# 22. Final operating instruction for every future AG task

Every future implementation prompt must reference this source-of-truth document and identify:
1. The phase and requirement IDs being implemented.
2. The exact current-code gap being addressed.
3. The files/tables/APIs expected to change.
4. The data migration impact.
5. Security and authorization implications.
6. Tests to add/update.
7. Acceptance criteria.
8. Rollback strategy.
9. Explicit exclusions.
10. Future-workstream boundary compliance:
    - Confirm that Section 19 workstreams (Workstream A, B, C) and Phases 12–15 remain treated as **FUTURE PLANNED WORK** unless the prompt explicitly authorizes one of those phases after Phases 1–11 verification.
    - During core phases (Phases 0–11), reserve only the clean domain events, canonical IDs, ledger boundaries and module seams described in Section 12.9; do not introduce speculative vendor tables, provider SDKs, live messaging channels, conversational bots or active payment gateways.
    - Never activate a live payment gateway, outbound WhatsApp/Email/SMS broadcast or conversational assistant without explicit owner approval, verified identity/consent controls and passed end-to-end sandbox/reconciliation tests.

AG must not expand scope, skip a dependency, change a confirmed business rule, delete legacy code, run migrations or deploy without explicit authorization.

**The objective is not to rewrite everything. The objective is to preserve what is correct, repair what is unsafe or inconsistent, build missing capabilities on a sound domain model, simplify the user experience, and retire legacy components only when the replacement is proven.**

---

# Appendix A — Business decisions confirmed by the owner

The following are confirmed and must not be re-asked as undecided:

1. One customer can own multiple assets.
2. One customer can have multiple active packages/services simultaneously.
3. DCC is monthly daily cleaning; cycle anchored to first booking/start date.
4. DCC weekly off is configurable.
5. Holidays/closures may be planned in advance or added later.
6. Monthly expected vs completed DCC outcomes must be separated.
7. Different cleaners can serve the same customer in one month; retain assignment history.
8. Each service item in a multi-service package has its own frequency and quantity.
9. Validity and frequency are independent.
10. Solar supports panel-count × annual rate, panel-count × per-visit rate × visit count, and negotiated fixed AMC.
11. Add-ons can be attached to an individual booking and/or package; own price/free status, quantity and frequency.
12. Booking creation does not require staff assignment; use unassigned queue; DCC assignments through recurring schedule.
13. Assigned bookings/jobs can be cancelled or modified while preserving assignment and completed-work history.
14. Only DCC daily cleaning automatically generates recurring daily work; car washes inside packages do not.
15. Staff compensation must support fixed monthly, per job, per cleaned car, fixed + incentives, deductions and advances.
16. Staff attendance/payroll policy accounts for joining date, training, weekly off, paid/unpaid leave, allowance and fuel by kilometre.
17. Initial Staff app shows attendance and assignments, not salary settlement.
18. Support advance, post-completion and periodic invoice patterns in the architecture; advance is the currently selected default.
19. GST centrally managed with HSN/SAC according to applicable law.
20. New React Admin and Staff frontends are the target; existing Node backend retained/refactored; Neon PostgreSQL remains authoritative; legacy retired only after replacement verification; preserve production data.
21. DCC cycle: anniversary.
22. Holidays: per-closure admin choice (exclude or reschedule).
23. Company-missed DCC work: carry forward.
24. Invoicing default: advance.
25. Training days: configurable.
26. Fuel: support both kilometre-based and fixed allowance.
27. Solar AMC: support both annual-contract and per-visit operational/billing models, including negotiated fixed price.
28. Add-on consumption: per visit, only when performed and confirmed.
29. Solar panel pricing: slab-based.
30. Solar panel count: actual installed panel count.
31. Solar minimum billing: applies to all solar plans, with policy-specific configuration.
32. Half-yearly solar plan: custom/configurable visit count.
33. Solar AMC pricing: flexible, supporting annual panel-based, per-visit and negotiated fixed price.

## Appendix A.1 — Confirmed future integration preferences

1. WhatsApp: use a Business Solution Provider (BSP) integration; select the specific provider later.
2. Email: Resend is the preferred provider, behind a centralized provider adapter.
3. SMS: provider undecided; compare options later.
4. Smart Operations Assistant: owner-only access initially through verified WhatsApp/Telegram identities. Do not enable all Admins by default.
5. Payment gateway: compare providers, including Razorpay, Cashfree and suitable alternatives, before selection. Do not assume Razorpay is approved.
6. All three workstreams are future planned work after the core rework and verification. Design integration points now; do not implement them during the core phases.

# Appendix B — Historical technical/implementation references to verify

- Repository: `tusharsaraswat1988/CWPCUSTOMERDATA`.
- Architecture document previously referenced: `docs/architecture/CWP_DATA_APP_DATABASE_ARCHITECTURE.md` (version 2.1.1 mentioned historically).
- Living PRD path previously referenced: `docs/product/CWP_NOIDA_MULTI_CITY_PRD.md` (multiple versions have existed; inspect actual current version).
- SEE migration previously referenced: `025_create_see_engine_schema.sql`.
- Financial Phase 1A migration previously referenced: `042_phase1a_financial_foundation.sql`.
- Non-DCC frequency correction previously referenced: `048_fix_non_dcc_package_frequency.sql`.
- Staff redesign assets previously referenced: `staff-redesign.css`, `staff-redesign.js`.
- Admin V2 scoped styles previously referenced: `--cwp-v2-*` tokens.
- Design system guide: `https://github.com/tusharsaraswat1988/designskillguidetushar`.
- Phase 1A closure report historically stated four integrity checks passed. Re-verify on the current branch and database; do not infer current status.
- Historical test count 916/916 is not a current assertion. Run the current test suite and report exact commands/results.

---

# Appendix C — Recommended first AG prompt

Use the following prompt after placing this document in the local repository or making it available to AG.

> You are acting as the principal software architect, product systems analyst, database architect, backend engineer, frontend architect and security auditor for CWP Customer Data.
>
> First read the complete document `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md`. This is the business and target-architecture baseline. Do not implement anything yet.
>
> The only correct repository is `https://github.com/tusharsaraswat1988/CWPCUSTOMERDATA`. Work against the user's actual local checkout. At the beginning, report the exact repository root, current branch, HEAD commit and clean/dirty Git status. If this is not the correct repository, stop and ask.
>
> **Task:** perform a thorough, evidence-based, read-only audit of the current local codebase and compare it requirement-by-requirement against the source-of-truth document.
>
> Inspect the entire application, not just the PRD or a few frontend files:
> - server entry points and route registration;
> - every API action/route and all callers;
> - authentication, sessions, roles, permissions, city/zone scoping and IDOR protection;
> - services and repositories;
> - every database migration, schema object, constraint, trigger, index and migration runner;
> - Admin V2 and legacy Admin frontends;
> - Staff portal and its APIs;
> - DCC recurrence, booking, scheduling, assignment and work completion;
> - catalogue, packages, solar pricing, add-ons and entitlements;
> - invoices, payments and financial integrity;
> - staff, attendance, leave, compensation and fuel;
> - file uploads, notifications, realtime events, background jobs and integrations;
> - tests, CI, deployment configuration and project documentation.
>
> Produce these deliverables:
> 1. Executive assessment of current architecture and technical health.
> 2. Complete frontend → API → service → repository → database traceability map.
> 3. Complete API inventory including caller, auth, permission, validation, side effects and tests.
> 4. Database schema inventory and ER diagram.
> 5. Domain/state-transition maps for CRM, assets, catalogue, purchases, entitlements, bookings, work occurrences, assignments, DCC, solar contracts, invoices, payments, attendance and staff.
> 6. Legacy dependency and retirement map.
> 7. Requirement-by-requirement gap matrix against every section and confirmed decision in the source-of-truth document.
> 8. Security, data-integrity, concurrency, financial and operational risk register ranked Critical/High/Medium/Low.
> 9. Data migration and backward-compatibility risks.
> 10. Recommended target architecture and phased implementation backlog with dependencies, effort/risk, acceptance criteria and test plan.
> 11. Explicit unresolved business decisions requiring owner input.
>
> Every finding must cite exact local file paths, symbols/functions and line numbers wherever possible. For database findings, name the exact tables, columns, constraints, indexes, triggers and migrations. Distinguish verified facts from assumptions. Do not label something missing until you have searched all relevant layers.
>
> **STRICT READ-ONLY RULES:** Do not edit files; do not create or alter migrations; do not execute DDL/DML; do not run seed, backfill or cleanup scripts; do not delete data; do not deploy; do not modify Google Sheets; do not change environment variables or credentials. Do not expose secrets or customer personal data. If a test requires mutation, propose a disposable isolated test database and wait for approval.
>
> Do not start Phase 1 or any implementation. Do not refactor, redesign or delete legacy code. The only deliverable at this stage is the audit and gap analysis.
>
> At the end, provide:
> - files inspected and areas not inspected;
> - commands run and their read-only safety;
> - tests executed and exact results;
> - any tests not run and why;
> - findings with evidence;
> - a proposed phase sequence;
> - a clear statement that no files, database records, migrations or deployments were changed.
>
> Be rigorous. Do not assume historical reports or prior test counts are current. Do not make superficial recommendations. The next implementation phase will be authorized only after the owner reviews and accepts your audit.

---

### Implementation verification — Batch 04

The modular monolith continues to own transactional payment verification, payroll lifecycle transitions and CRM conversion. Payroll queries sharing a transaction execute in order. Payment reversals require active allocations and refund reservations to be resolved first. CRM vehicle creation reports a duplicate conflict when concurrent inserts meet the existing customer/registration uniqueness constraint.

The development verification results and remaining release gates are recorded in [Engineering Progress](docs/CWP_ENGINEERING_PROGRESS_20261226.md). These implementation notes do not change owner decisions or production authorization.

### Startup, Infrastructure & Platform Reliability Remediation

Runtime database access normalizes PostgreSQL SSL modes to `sslmode=verify-full` while retaining TLS certificate verification, bounded `statement_timeout`/`query_timeout`, and unpooled direct-client enforcement for CLI migrations on `DB-DEV`. Process liveness (`/health/live`) is separated from cached 6-state schema readiness (`/health/ready`) without exposing database hostnames, secrets, or production domains during local development.

Pre-login branding reads use the unauthenticated, strictly allowlisted `GET /api/v1/branding/public` endpoint (with `ETag`/`304`, DB-outage fallback, and iterative percent-decode SVG rejection), while `GET /api/v1/branding` and `/history` remain admin/superadmin-protected. Expected unauthenticated `401` session probes are logged at `debug` severity without masking `503`/`403`/inactive failures, Admin/Staff frontends implement explicit 6-state `authState` handling, `dccSchedulerService` acquires session advisory locks on dedicated direct `pg.Client` connections with monotonic `processingDurationMs` tracking and graceful shutdown, and `mediaUploadService` fails closed (`503`) when persistent media is required. Detailed findings and verification evidence are recorded in [Startup & Infrastructure Remediation Report](docs/CWP_STARTUP_INFRASTRUCTURE_RELIABILITY_REMEDIATION_REPORT.md).

**End of Source of Truth — Version 1.2**

# CWP AI-02B integration handover

## Baseline and scope

Baseline `e503d42` contains 17 internal business read functions, a capability
manifest, canonical job-report projection and the Admin inventory. The user
reports five previously verified hosted reads. This work did not contact the
hosted connector or independently verify those calls.

The requested external gateway, authorization-aware discovery, permission
enforcement, OAuth lifecycle and production security configuration work was
outside the permitted scope of this implementation. No changes were made to
those components. The external integration remains incomplete.

## Business changes

- Added an optional `olderThanDays` threshold to `leadPipeline`. It counts
  stored leads whose IST calendar age is strictly greater than the threshold.
  Archived and deleted leads remain excluded. The result is `null` when no
  threshold is supplied.
- Extended the internal manifest and generated inventory to describe this
  filter and result. The Admin inventory consumes the generated metadata.
- Added unit and real PostgreSQL fixture coverage for the threshold.
- Rebuilt the Admin bundle and verified the inventory with Chromium.

Changed source files include `services/businessIntelligenceReadService.js`,
`db/repositories/businessIntelligenceReadRepo.js`,
`services/businessIntelligenceCapabilityManifest.js` and its generated JSON,
the corresponding tests, and the Admin build output.

## Business contracts and inventory

The [internal service inventory](CWP_AI_BUSINESS_READ_SERVICE_INVENTORY.md)
and `services/businessIntelligenceCapabilities.json` describe all 17 functions,
their inputs, response fields, data categories, limits and example questions.
The manifest proposes capability names. It does not establish external
registration, availability, owner consent or successful hosted execution.

Customer identity, vehicles, bookings, service history, packages, contracts,
entitlements and finance are separate response sections. Finance is opt-in.
Operations summaries retain unavailable metrics when a source fails. Recorded
job add-ons retain their status. Structured lead assignment and follow-up
dates remain unavailable.

## Verification

| Check | Result |
| --- | --- |
| Business and domain unit tests | 17 passed |
| Guarded PostgreSQL synthetic fixture suite | Passed; transaction rolled back |
| Canonical job-report unit assertions | 9 passed |
| Booking lifecycle regression | Passed |
| Admin production build | Passed |
| Chromium inventory fixture | Passed at mobile, tablet and desktop sizes in light and dark modes |
| Backend syntax and Git diff checks | Passed |
| New MCP adapter tests and gateway regressions | Not run |
| Hosted ChatGPT acceptance | Not performed |

## External acceptance handover

An authorized integration engineer must complete the gateway integration and
its independent review before production use. Existing production access and
owner consent remain unchanged. Production deployment, migration decisions,
configuration, rollback and hosted verification require separate authorization.

After that work, verify the following business questions in hosted ChatGPT
and correlate each actual request with the CWP activity record.

1. Find a customer by name or registration.
2. Show selected customer profile sections.
3. List registered vehicles.
4. Show recent non-DCC service history.
5. Show DCC history.
6. List today's bookings.
7. Show booking details and assignments.
8. Summarize lead stages and aging.
9. List active packages.
10. Show a purchased package's services.
11. Show remaining entitlements.
12. Show entitlement transaction history.
13. List active contracts.
14. List contracts expiring in seven days.
15. Show the customer outstanding balance.
16. Show a canonical job report.
17. Request an operations summary.

Record actual results and operation references. Local fixture success does not
establish hosted acceptance. **Release recommendation** is to hold expanded
production availability until the separate integration and hosted acceptance
work is completed.

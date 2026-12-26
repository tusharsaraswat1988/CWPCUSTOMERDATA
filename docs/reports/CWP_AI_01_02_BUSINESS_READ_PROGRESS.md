# CWP AI-01 and AI-02 business read progress

## Implemented locally

`services/businessIntelligenceReports.js` supplies IST reporting windows, bounded
in-memory pagination, lead stage and aging summaries, a compact canonical job
report projection, and operations metric presentation. These helpers are not
registered as external tools. Existing connection and authorization behavior is
unchanged.

| Business capability | Status | Source | Verification | Example question |
| --- | --- | --- | --- | --- |
| Lead pipeline presentation | Partial | Already scoped lead records using stored CRM stages | Unit tests | How many leads are in each stage? |
| Job report presentation | Partial | `jobReportService.getJobReport` and its ledger snapshot | Unit tests with a service substitute | What work was completed on this job? |
| Operations summary presentation | Partial | Caller-supplied metric results | Unit tests | Which operational metrics are available? |
| Customer, vehicle and booking reads | Existing integration requires further product verification | Existing domain services and repositories | Not verified in this work | What bookings does this customer have? |
| Package, contract and entitlement reads | Expansion pending | Canonical contract and entitlement services | Not verified | Which contracts expire this month? |

The lead helper expects the complete scoped input for the requested period.
It excludes deleted and archived leads, counts unknown stages separately, and
uses IST calendar days for age. The job projection delegates to the canonical
report and returns evidence counts and recorded ledger results. It does not
calculate consumption independently. Pagination is intended for already bounded
in-memory datasets, not as a substitute for database pagination.

## Response conventions

Reporting windows use inclusive `from` and `to` dates and `Asia/Kolkata`.
Pagination includes `limit`, `offset`, `total` and `hasMore`. Operations metrics
carry a definition and an `available` or `unavailable` status. An unavailable
metric has no numeric value. The caller remains responsible for obtaining
canonical metric results and handling source failures.

## Verification and release

Run `node --test tests/test_business_intelligence_reports.js` for the isolated
product tests. Database verification, external tool integration, UI verification
and hosted verification remain outstanding. No migration or production change
was made for these helpers. This partial implementation is not ready for a
production release. Existing production access and owner authorization must
remain unchanged pending separately authorized review.

# Internal business read service inventory

Create the service with `createBusinessIntelligenceReadService(deps?)` from
`services/businessIntelligenceReadService.js`. Dependencies can be supplied for
isolated tests. No HTTP or MCP routes are registered by this module. The
integration caller must supply its existing authorized business context and
select the business unit. The unit ID is a reporting filter and does not
establish authorization.

All list functions return `{ data, pagination: { limit, offset, hasMore } }`.
Limits are 1–100, default 20. Dates are inclusive IST calendar dates. Invalid
inputs throw `RangeError`, missing customer/detail records return `null`, and
source errors propagate. A missing optional metric is marked unavailable.
The recommended identifiers below are proposals for a future integration.

| Function and input | Source and response | Example question / proposed capability |
| --- | --- | --- |
| `searchCustomers({businessUnitId,name?,reference?,registration?,active?,limit?,offset?})` | Customer and vehicle records, minimized customer identities | Find active customers by registration / `crm.customers.search` |
| `customerProfile({businessUnitId,customerId,sections?})` | Selected customer, vehicle, booking, service-job, package, contract, entitlement or finance sections; first page of each. Finance is opt-in. | Show a customer profile / `crm.customers.detail` |
| `listCustomerVehicles({businessUnitId,customerId,limit?,offset?})` | Vehicle repository; registration, make and model | Which vehicles are registered? / `crm.customers.vehicles` |
| `listCustomerServiceHistory({businessUnitId,customerId,from?,to?,limit?,offset?})` | Non-DCC service-job repository; scheduled and completion information | Show recent detailing work / `ops.jobs.list` |
| `listCustomerDccHistory({businessUnitId,customerId,from,to,limit?,offset?})` | Canonical daily-job query; DCC dates and statuses | Which daily cleans were completed? / `ops.dcc.history` |
| `listBookings({businessUnitId,customerId?,period?,from?,to?,status?,category?,limit?,offset?,now?})` | Booking repository, canonical resolved category. Period is today, tomorrow, current_month or range. Dates select booking start dates. | Which bookings start tomorrow? / `ops.bookings.list` |
| `getBooking({businessUnitId,bookingId})` | Booking and service-job repositories; booking plus up to 20 assigned work records | Who is assigned to this booking? / `ops.bookings.detail` |
| `leadPipeline({businessUnitId,from?,to?,source?,olderThanDays?,now?})` | CRM customer records marked as leads, grouped by stored stage, source and IST age. The optional threshold counts ages strictly greater than the requested days. | How many leads are older than 14 days? / `crm.leads.pipeline` |
| `listCustomerPackages({businessUnitId,customerId,assetId?,now?,limit?,offset?})` | Purchase snapshots with active, currently valid entitlement accounts; package and validity dates | Which packages are active for this vehicle? / `contracts.packages.list` |
| `getCustomerPackage({businessUnitId,customerId,snapshotId,now?,limit?,offset?})` | Purchase snapshot and paginated purchased service accounts | What services remain in this package? / `contracts.packages.detail` |
| `listCustomerEntitlements({businessUnitId,customerId,assetId?,snapshotId?,status?,now?,limit?,offset?})` | Canonical entitlement accounts, purchased, consumed, reserved, available and expiry | What credits remain? / `entitlements.customer.balance` |
| `getEntitlementHistory({businessUnitId,customerId,accountId,limit?,offset?})` | Append-only ledger, event quantity and recorded balance | Which job consumed a credit? / `entitlements.customer.history` |
| `listContracts({businessUnitId,customerId?,status?,from?,to?,limit?,offset?})` | Contract repository; dates filter contract end dates, status defaults to active | Which contracts are active? / `contracts.active.list` |
| `listExpiringContracts({businessUnitId,days?,now?,limit?,offset?})` | Active contracts ending today through the selected window, up to 365 days | Which contracts expire next week? / `contracts.expiring.list` |
| `customerOutstandingBalance({businessUnitId,customerId,now?})` | Canonical finance KPI calculation of open booking dues and issued receivables | What is the outstanding amount? / `finance.dues.view` |
| `jobReport({jobId,scope})` | Existing canonical job report and ledger snapshot, projected without private media locations | What work was recorded for this job? / `ops.jobs.report` |
| `operationsSummary({businessUnitId,period?,from?,to?,expirationDays?,now?})` | CRM, booking, service-job, DCC, entitlement and contract reads, with metric definitions | Give today’s operations briefing / `business.operations.summary` |

## Definitions and limitations

For the AI-02B handover and remaining external integration work, see
[the integration report](CWP_AI_02B_MCP_INTEGRATION_REPORT.md).

- Lead dates select creation dates. Converted counts use the stored converted
  stage. Assigned staff and follow-up dates are unavailable in the inspected
  structured CRM fields. An assigned-staff filter is rejected.
- Package services and balances come from purchased entitlement accounts.
  Remaining quantities are never inferred from booking counts. Account status
  and validity govern active results. Contract expiration provides renewal
  candidates and does not imply owner approval or a renewal decision.
- The canonical job report reads recorded job add-ons from `service_job_addons`.
  The projection reports their recorded status and completion time, along with
  service, timing, evidence availability, ledger results and package accounts.
  A booked add-on is not assumed completed. Raw GPS and media locations are omitted.
- Operations separates DCC and other jobs. DCC workload is a distinct staff
  count. Service-job review flags cover at most 100 completed or verified jobs;
  `hasMoreCandidates` indicates incomplete coverage. Booking counts use start
  dates. Active packages overlap the IST business day.
- `jobReport` retains the existing canonical scope requirement. External
  integration, permission decisions and production configuration remain with
  the authorized integration engineer.

## Verification

Run `node --test tests/test_business_intelligence_reports.js tests/test_business_intelligence_read_service.js`
for isolated tests. Run `node tests/test_business_intelligence_read_pg.js` for
the guarded DB-DEV fixture suite. It checks the approved host before connecting
and rolls back all synthetic records. It exercises actual PostgreSQL customer,
vehicle, booking, DCC, job, lead, contract, finance and entitlement reads.
The canonical job report and projection passed against synthetic DB-DEV rows,
including an assigned job, recorded add-on and linked consumption. The test
uses the existing business context builder and a rollback-only repeatable-read
fixture transaction. It substitutes the report's transaction setup because
the fixture transaction is already open. No production database or external
tool was contacted.

## Internal capability manifest and sections

`services/businessIntelligenceCapabilities.json` contains the machine-readable
inventory, generated from `services/businessIntelligenceCapabilityManifest.js`.
It specifies proposed keys, tool names, input schemas, output fields, categories,
pagination, date semantics, examples and verification status. The manifest test
checks the generated file against the source and exported functions. The
Admin AI Settings inventory displays this metadata separately from live
connection availability.

`customerProfile.sections` accepts `identity`, `vehicles`, `bookings`,
`serviceHistory`, `packages`, `contracts`, `entitlements` and `finance`.
Omitting `sections` loads all except finance. An empty array returns an empty
object for an existing customer. The caller can request finance separately.
Workforce information is limited to operational assignments and workload.

## Historical package test dependency

Commit `95cd1c0` removed `hybridPackageService.js` and
`seeEntitlementService.js` during BRD unification. The historical hybrid test
also references retired migrations 028, 030 and 031. Its original architecture
is no longer present. The historical test is retained for provenance.
`tests/test_business_read_domain_regression.js` exercises the current catalogue,
entitlement and contract behavior in memory.

## Remaining business data limitations

CRM stages and sources are stored on customer records. The inspected CRM and
communication services do not supply a structured lead follow-up date or
lead assignment. Communication conversations and delivery events do not
establish a lead owner or follow-up. A future CRM enhancement can add an
explicit lead assignment and dated follow-up lifecycle. These fields remain
unavailable until then.

## Verification results

The business unit suites, canonical job-report assertions, guarded PostgreSQL
fixture suite, booking regression, admin build and Chromium inventory checks
passed. Chromium used a standalone fixture at mobile, tablet and desktop widths
in light and dark modes. External tool registration and production enablement
remain separate integration work.

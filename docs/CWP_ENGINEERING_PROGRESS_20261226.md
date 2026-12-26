  # Engineering progress — 26 December 2026
  
  ## Baseline
  
  - Local branch `main` and remote `main` both point to `be915e684c62a0e73409fad9a8a783f8fa9b8167`.
  - Two pre-existing untracked customer scripts were preserved.
  - The architecture baseline is `CWP_REARCHITECTURE_SOURCE_OF_TRUTH.md`. No business policy was changed.
  - No database connection, deployment, commit or push was performed.
  
  ## Payment entry and build verification
  
  | Priority | Finding | Result |
  | --- | --- | --- |
  | P2 | A failed customer dues lookup could display the empty-balance message. | Implemented an error state and retry in Record Payment. |
  | P2 | Office payment entry fetched the staff list even when staff collection was not selected. | Fetch the list only when staff collection is selected. |
  | P2 | Payment settings failures could leave the cashier without a recovery message. | Added a settings error banner with retry. |
  | P2 | Staff type declarations lagged the APIs used by the application. | Updated declarations and annotations; runtime behavior is unchanged. |
  
  Changes are in `admin-react/src/modules/RecordPaymentPage.jsx`, `staff-react/src/env.d.ts`, `staff-react/src/components/ui.jsx` and `staff-react/src/lib/attendancePresentation.mjs`, with rebuilt bundles and `tests/test_payment_dues_ui.cjs`.
  
  ### Verification
  
  - Admin and Staff production builds passed.
  - Staff typecheck initially failed with eight diagnostics. It passed after the declaration and annotation updates.
  - Staff translation encoding check passed.
  - `node tests/test_payment_dues_ui.cjs` passed in Chromium at 1440 and 390 pixels using fixture responses. It checks dues failure, retry, empty results and deferred staff loading.
  - Staff sign-in rendered in Chromium at 390, 768 and 1440 pixels using fixture responses.
  - `git diff --check` passed.
  - The Staff build reports that the material symbols font URL is resolved at runtime.
  
  These checks did not exercise live database workflows or production.
  
  ## Remaining backlog
  
  Priorities below are planning estimates pending verification against current code and business rules.
  
  | Priority | Work | Status |
  | --- | --- | --- |
  | P1 | AI Operations Centre integration and owner-led production pairing | Pending. Production and security work was not performed in this batch. |
  | P1 | Finance allocation, reconciliation, adjustments and concurrent updates | Pending detailed business-workflow verification on approved DB-DEV. |
  | P1 | Attendance, roster and payroll consistency across overnight shifts and missing schedules | Pending business-rule and fixture verification. |
  | P2 | Customer and lead lifecycle linkage, search and history | Pending workflow review. |
  | P2 | Admin and Staff design consistency and responsive workflow coverage | Partial. Only the screens listed above were rendered. |
  | P2 | Query performance, caching and real-time update efficiency | Pending measurement. |
  | P2 | Repeatable release checks and migration validation | Pending broader verification. |
  | P2 | Deployment documentation and release status | Pending owner-authorized production work. |
  
  No phase is marked complete. Deployment and production verification remain unperformed.
  
  ## Batch 02 — Business workflows
  
  ### Finance
  
  | Priority | Root cause and impact | Correction |
  | --- | --- | --- |
  | P1 | Manual electronic payments could be confirmed during recording, making unverified funds available for settlement. | The payment endpoint now leaves manual bank, UPI and other non-cash entries pending. Cash retains the existing immediate-confirmation option. |
  | P1 | Requested allocations were discarded while payments awaited verification. | Migration 110 adds storage for requested allocations. Confirmation resolves the saved request, and a balance conflict rolls back the transaction. An explicit allocation override can be supplied at verification. |
  | P1 | Concurrent payment retries could race, and an unspecified verification decision defaulted to confirmation. | Record requests use the existing transactional idempotency helper. Verification now requires an explicit decision. |
  | P1 | Cash mode could be paired with a bank account, giving an incorrect payment classification. | Reject cash/non-cash account mismatches. |
  | P2 | Rapid form edits could overwrite the selected receiving account. | Use functional form updates and show the pending-verification outcome for electronic payments. |
  
  Files include `routes/v1/financeRouter.js`, `services/manualPaymentPolicy.js`, `migrations/110_manual_payment_allocation_requests.sql` and the Admin payment form, dialog and payload helper. The migration extends the verification event types and adds a nullable JSONB column. No existing financial records were changed.
  
  The manual payment policy and HTTP recording fixture passed. The fixture does not exercise PostgreSQL constraints, ledger posting, concurrent database transactions or confirmation. The Admin Chromium fixture passed at 390, 768 and 1440 pixels, including dues retry and UPI submission.
  
  ### Workforce
  
  | Priority | Root cause and impact | Correction |
  | --- | --- | --- |
  | P1 | Pending punch rows could extend a verified interval. Unverified days could also generate an absence deduction. | The classifier flags mixed pending/verified attendance for review when verification is required. Payroll excludes unverified days from automatic absence deductions and blocks approval/finalization while they remain unresolved. |
  
  Files include `services/attendanceDayClassifier.js`, `db/repositories/workforcePayrollPgRepo.js` and `tests/test_payroll_integrity_remediation.js`. Existing calculated runs may require recalculation because the attendance fingerprint now includes unverified dates.
  
  Attendance fixtures passed for mixed verification, missing shifts and overnight work. The payroll fixture suite passed its nine applicable checks. Its live DB lock check was skipped. Staff Today and Work screens rendered in Chromium at 390, 768 and 1440 pixels using fixture responses.
  
  ### CRM
  
  | Priority | Root cause and impact | Correction |
  | --- | --- | --- |
  | P1 | Concurrent conversions could read the same unconverted lead and create duplicate assets or audit events. | Lead conversion and stage transitions now lock the customer row inside the transaction before evaluating its current state. |
  
  Files include `services/crmService.js` and `db/repositories/customersRepo.js`. The concurrent conversion fixture passed with one conversion, one vehicle and one audit event. Actual PostgreSQL locking remains unverified.
  
  ### Verification and dependencies
  
  - Admin and Staff builds, Staff typecheck and `git diff --check` passed.
  - `tests/test_manual_payment_workflow.cjs`, `tests/test_attendance_workflow_fixtures.cjs`, `tests/test_lead_conversion_concurrency.cjs`, `tests/test_payment_dues_ui.cjs` and `tests/test_staff_workflow_ui.cjs` passed.
  - The guarded DB-DEV connection attempt returned `ENOTFOUND`. Migration 110 was not applied. PostgreSQL verification of payment posting, allocation, payroll and lead conversion remains pending.
  - Wider finance, workforce and CRM workflow coverage remains incomplete. No production changes, deployment, commit or push were performed.
  
  ## Batch 03 — Database integration and release stabilization
  
  ### Environment and migration
  
  Windows DNS and Node lookup/IPv4 resolution succeeded for the configured development pooled and direct endpoints during this session. The earlier ENOTFOUND could not be reproduced. Its precise root cause remains unconfirmed. A guarded PostgreSQL connection to the direct host `ep-weathered-frost-bi6gwflo.c-5.ap-southeast-1.aws.neon.tech` succeeded with certificate verification enabled. No production endpoint was used.
  
  The migration runner verified the previously applied checksums and found only 110 pending. Migration 110 was applied to DB-DEV using the unpooled development URL. Schema inspection confirmed the nullable JSONB allocation-request column and the expanded verification-event constraint. The migration is additive for existing payment rows and runs transactionally. No historical migration was edited.
  
  ### PostgreSQL evidence
  
  - `tests/test_batch03_finance_pg.cjs` passed four groups using the actual finance route and PostgreSQL inside a rolled-back transaction. Cash confirmed immediately, UPI and bank remained pending, rejection worked, and pending payments left invoice balances unchanged. Confirmation allocated 40 and 20 against two invoices and left 10 credit. The ledger contained one payment entry and the expected submission/confirmation events. Replay, explicit decisions, account classification, request mismatch and rollback on changed balances passed. The payment queue returned the saved allocation requests.
  - `tests/test_batch03_concurrency_pg.cjs` passed independent-connection tests for payment recording, lead conversion and stage transitions. The second transaction waited for the first to roll back. Conversion and in-transaction replay produced one vehicle and one audit event. Temporary seed records were cleaned up. Committed concurrent verification and committed conversion replay remain unverified.
  - `tests/test_batch03_payroll_pg.cjs` passed against PostgreSQL in a rolled-back transaction. Pending attendance and missing shifts were excluded from automatic deductions, while a genuine absence produced the expected 500 deduction. The fixture also covered overnight work, weekly off, a holiday and approved paid leave. Unresolved attendance blocked approval, changed attendance made the calculation stale, and recalculation followed by submission, approval and finalization succeeded. Finalized recalculation was rejected.
  - Real testing found that recalculation from pending approval failed at the attribution routine. Recalculation now reopens the run within the same transaction and clears prior approval. Finalized records remain immutable. The payroll suite emitted a pg deprecation warning for overlapping queries on one client.
  
  ### Frontend and release checks
  
  Admin now reviews saved payment allocations before confirmation and can retry a conflict by leaving the full payment as customer credit. Rejection requires a note. Payroll exceptions link to attendance review or shift configuration as appropriate. Lead conversion replay displays the existing-customer outcome and refreshes the lead list on errors.
  
  Admin and Staff production builds and Staff typecheck passed. Chromium fixture checks passed at 390, 768 and 1440 pixels with light and dark color schemes. The Admin fixture covered dues retry, UPI recording, allocation review, conflict recovery and confirmation. Staff checks covered Today and Work. These are browser fixtures, not end-to-end live database sessions. Dedicated Chromium coverage for payroll resolution and concurrent CRM conversion remains outstanding.
  
  Manual payment, attendance and lead concurrency fixtures passed. The Phase 6 finance fixture suite passed 10 checks. The payroll integrity fixture suite passed 9 checks and skipped its live lock check. Piece-rate earnings and mixed punches are covered by fixtures, with live PostgreSQL coverage still pending. Concurrent payroll updates and finalization attempted with unresolved attendance have not been independently exercised against PostgreSQL.
  
  ### Remaining release risks
  
  | Priority | Status |
  | --- | --- |
  | P0 | No new P0 identified in the executed checks. Production was not accessed. |
  | P1 | Verify committed concurrent payment confirmation and conversion replay, concurrent payroll updates, and live piece-rate and mixed-punch cases. |
  | P1 | Verify the unresolved-attendance finalization path in PostgreSQL and complete browser coverage of payroll resolution and CRM races. |
  | P2 | Investigate the pg overlapping-query deprecation warning and complete blank-database migration rehearsal if required for release. |
  
  Recommendation — retain this as a local release candidate for further verification. The executed checks support the corrected workflows, but the remaining P1 gates prevent a full release sign-off. No deployment, push or commit was performed.

## Batch 04 — Final business integrity verification

### Repository reconciliation

The workspace is `D:\cwp customer data app`. At entry, local HEAD and remote main were both `6f8fb71b11d731ec12c40dd759f7019d88bf85ec`. Both `be915e684` and `1cc5391` are ancestors. During this work, the repository advanced to `871fe28f0a7ee5a5676f5229479779e522929983`, also the remote main HEAD at the latest check. The intervening commits `3eacf21`, `a6b2ed2` and `871fe28` concern service-job reporting and entitlement processing. They were observed in the shared repository and were not created or pushed by this session.

The working tree contains prior Batch 01–03 changes, generated bundles and other local work. The final inspection found no staged files. Existing changes and unrelated scripts were preserved. Generated Admin and Staff entry-point references resolve after rebuilding. The Staff build retained a runtime reference to /fonts/material-symbols-outlined.woff2, which is present in public/fonts. The service-job report fixture passed nine assertions.

### Database and finance

Only the guarded DB-DEV endpoint was used. Migration discovery found 80 files. Of the 80 applied checksums, 68 matched exactly and 12 matched after line-ending normalization. No migration was pending. The 110 JSONB column, event constraint and application schema preflight passed. The migration runner wraps each migration in a transaction. A blank-database rehearsal was not performed because no separately approved disposable database was available.

`tests/test_batch04_finance_committed.cjs` exercised independent committed transactions for duplicate verification, competing confirmation and rejection, repeated verification, competing allocations against one invoice, allocation override, concurrent unallocated credit and duplicate recording with matching and conflicting payloads. It checked the resulting balances, credit, single confirmation ledger entry and audit event. Pending payments could not be allocated or refunded. A separate rolled-back section exercised discounted invoices, credit notes, refund execution/reversal and compensating ledger entries using test-only policy values. No owner policy or external payout was changed.

Payment reversal now refuses an outstanding refund reservation. The receiving-account fixture matched 197 in confirmed receipts to 197 in posted payment entries. No external bank statement was available for reconciliation. The account comparison was added after the full command run and passed in a separate rerun of the committed finance test. Committed synthetic fixtures were cleaned up through allocation/payment reversals, credit notes and archival. Immutable audit records remain associated with the archived fixture units.

### Payroll and CRM

`tests/test_batch04_payroll_committed.cjs` passed independent-connection calculation, submission, approval and finalization races, recalculation after approval, and finalized immutability. An in-flight attendance update blocked approval until the update committed, after which unresolved attendance prevented approval. The rolled-back payroll tests covered stale fingerprints, finalization blockers, overnight work, weekly offs, holidays, paid and unpaid leave, genuine absence and missing shifts. The piece-rate PostgreSQL fixture preserved 200 in earnings for two completed/verified jobs and excluded an in-progress job. Mixed punch classification remains covered by fixtures because attendance storage has one row per staff/date.

`tests/test_batch04_crm_committed.cjs` passed committed conversion replay, stage transitions, duplicate vehicle creation and rollback after an invalid conversion. The converted customer retained one linked vehicle and one conversion audit event. The vehicle route now maps a concurrent uniqueness collision to the existing duplicate response. Synthetic CRM and payroll fixtures were archived, retaining immutable history.

The pg overlapping-query warning came from concurrent queries sharing a transactional client in payroll and weekly-off resolution. Transactional reads now run in order, with parallel reads retained for the default pool where applicable. The PostgreSQL reruns emitted no overlapping-query warning.

### Browser and release command

Chromium fixture journeys passed at 390, 768 and 1440 pixels in light and dark schemes. Finance covered pending UPI recording, allocation review, conflict recovery, confirmation and rejection. Payroll covered blocked approval, attendance navigation, recalculation, submission, approval and finalization. CRM covered a conflict, retry and existing-customer replay. These browser runs use fixture responses. Live database-backed browser journeys were not run.

Run `npm run verify:release -- --db-dev` to repeat the required gates. The flag authorizes DB-DEV integration tests, including committed synthetic records and audit-preserving cleanup. Without it, live gates are reported blocked and the command exits nonzero. The final full run passed 25 gates with no skipped payroll checks. It included finance, attendance, payroll, CRM, migration checks, both builds, Staff typecheck and translation validation, generated asset checks, Chromium and staged/working-tree diff checks. The first full run exposed a test assertion that depended on the order of two client responses after commit; the corrected assertion passed on rerun.

### Release recommendation

The business verification gates executed above passed. No new P0 was found in those checks. The local candidate is suitable for owner review. Before production release, rehearse a blank migration on an approved isolated database and run live browser journeys if required by the release process. Production was not accessed, and this session performed no deployment, commit or push.

## Batch 05 — Release candidate verification

### Baseline and consolidation

- Fetch of `origin/main` confirmed local and remote main at `871fe28f0a7ee5a5676f5229479779e522929983`. Neither branch was ahead of the other.
- The candidate includes the existing uncommitted Batch 01–04 work. No files were staged. The two unrelated customer audit and preview scripts remain in the workspace and must be excluded when the owner stages the release.
- The recent independent commits include workforce weekly-off and training work (`6f8fb71`), service-job report presentation (`3eacf21`), report API and ledger evidence (`a6b2ed2`), and report build and entitlement execution changes (`871fe28`). The recent committed paths do not overlap the locally modified tracked paths. The job report fixture passed nine assertions.
- Review the complete staged manifest before committing. Include the rebuilt Admin and Staff bundles and the new migration and test files. Exclude `.cwp-customer-audit.cjs` and `.cwp-customer-preview.cjs`. Retain the existing work until the owner selects the release files. No commit, push or deployment was performed.

### Batch 01–05 implementation summary

- Batch 01 covered payment-entry error recovery, deferred staff lookup, payment settings retry and Staff type declarations. Admin and Staff bundles were rebuilt.
- Batch 02 addressed manual electronic payment verification, saved allocation requests, explicit verification decisions, attendance exceptions and concurrent lead conversion. Modules include the finance and CRM routes, payment policy, customer repository, attendance classifier, payroll repository and the Admin payment, payroll and lead screens.
- Batch 03 added PostgreSQL integration coverage, corrected recalculation after submission or approval, and improved allocation conflict recovery and payroll exception navigation.
- Batch 04 added committed synthetic finance, payroll and CRM coverage, piece-rate verification and repeatable release checks. Payment reversal respects refund reservations, and queries on a shared transaction client run in order.
- Batch 05 reconciled Git, repeated the release command, rebuilt both portals, checked generated references and added `scripts/verify-dev-startup.cjs` for guarded startup and responsive portal entry checks. No business policy was introduced.

The working tree also contains previously implemented startup, branding, scheduling and platform reliability changes. Their files remain preserved for owner review alongside the candidate.

### Migration and verification evidence

- `npm run verify:release -- --db-dev` exited 0. All 25 reported gates passed, with no skipped payroll checks. The command exercised finance, attendance, payroll, CRM, job report fixtures, migration checks, PostgreSQL integration, Staff translation validation, both builds, Staff typecheck, generated references, Chromium fixtures and staged/working-tree diff checks.
- DB-DEV was identified by the approved host before database runs. Migration discovery found 80 files and no duplicate numeric versions. DB-DEV reported 80 applied, 68 exact and 12 line-ending-normalized checksum matches, zero pending migrations, and successful schema preflight. Migration 110 adds nullable requested allocations and the admin submission event. Historical migration files were unchanged.
- The committed synthetic tests completed audit-preserving cleanup. Finance covered pending UPI, confirmation, competing decisions, allocation conflicts and replay. Payroll covered lifecycle races, unresolved attendance and finalized immutability. CRM covered conversion replay and duplicate vehicles. Piece-rate earnings passed against PostgreSQL.
- Chromium fixture journeys passed at 390, 768 and 1440 pixels in light and dark schemes. These journeys used simulated responses.
- `node scripts/verify-dev-startup.cjs` passed against DB-DEV using the real local server in test mode with background jobs disabled. Readiness returned HTTP 200 with schema ready and no missing tables or columns. Overall status was degraded because optional media storage was unconfigured. Admin and Staff entry screens rendered at 390, 768 and 1440 pixels.
- A blank-database rehearsal remains blocked because no separately approved isolated disposable database was available. Shared DB-DEV was not reset.
- Authenticated live-browser finance, attendance/payroll and CRM journeys remain blocked. No designated test-account settings were found. Database-backed tests and live entry-screen checks provide separate evidence and do not establish full live-browser coverage.

### Production deployment checklist

The owner or authorized infrastructure operator must complete the following before release.

1. Identify the Railway production service and record the currently deployed commit and deployment ID. Confirm the intended candidate commit after the owner commits it.
2. Confirm the service is bound to the owner-designated production Neon branch and database. Keep production configuration values out of logs and documents.
3. Obtain the production migration history independently. Compare versions and checksums with the candidate, including 110. Stop on unexplained drift or an unexpected pending set. DB-DEV history does not establish production history.
4. Confirm a current recoverable database backup and the recovery point, retention window, restoration owner and recovery procedure. Rehearse on an isolated approved branch if available.
5. Review migration 110 against the production schema and existing event values. Confirm the deployment window and migration ownership. Apply approved migrations before starting code that requires the new column. Avoid editing historical migrations.
6. Deploy the approved commit through the authorized Railway process. Check startup, liveness and readiness, schema status, and expected portal entry points. Have the owner verify critical workflows using approved test records.
7. If application health fails, halt rollout and return to the previously known-good application deployment after checking schema compatibility. Migration 110 is additive, so retain its data unless an approved recovery plan requires otherwise. For data damage, the owner should assess recovery from the verified backup and reconcile intervening transactions before restoration.

### Recommendation

The local candidate passed the 25 release gates and the additional startup and entry-screen checks. Hold production sign-off pending the live authenticated journeys, isolated blank-database rehearsal, production migration-history comparison and owner review of the final release manifest. Production was not accessed. No deployment, commit or push was performed.

## AI business read services continuation

Internal customer, booking, CRM, DCC, service-job, package, contract, entitlement and finance read services were added. The guarded DB-DEV synthetic fixture suite passed with rollback. See [service inventory](reports/CWP_AI_BUSINESS_READ_SERVICE_INVENTORY.md) for signatures, definitions and limitations.

Structured lead follow-ups, assigned staff and additional work remain unavailable. Full canonical job-report database verification and external integration remain pending. No production configuration was changed.

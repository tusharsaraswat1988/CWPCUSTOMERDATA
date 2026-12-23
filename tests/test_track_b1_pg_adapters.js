/**
 * CWP Track B1 — Isolated Mock Test Suite for PostgreSQL Repository Adapters (Migrations 052–056)
 * NOTE: Uses isolated in-process SQL query mocks. Does NOT connect to any live PostgreSQL database
 * and does NOT claim live PostgreSQL execution verification.
 */
'use strict';

const assert = require('assert');
const { createCatalogueEntitlementsPgRepo } = require('../db/repositories/catalogueEntitlementsPgRepo');
const { createBookingCalendarPgRepo, isValidSlotStep } = require('../db/repositories/bookingCalendarPgRepo');
const { createContractsPgRepo } = require('../db/repositories/contractsPgRepo');
const { createFinanceGstPgRepo } = require('../db/repositories/financeGstPgRepo');
const { createWorkforcePayrollPgRepo } = require('../db/repositories/workforcePayrollPgRepo');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    passed++;
    console.log(`  PASS  ${name}`);
  } catch (err) {
    failed++;
    console.error(`  FAIL  ${name}\n        ${err.message}`);
  }
}

function makeMockDb(handler) {
  const queries = [];
  const db = {
    queries,
    async query(sql, params = []) {
      queries.push({ sql: sql.trim(), params });
      if (sql.includes('to_regclass(')) return { rows: [{ ready: true }] };
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
      return handler(sql, params, queries);
    },
  };
  return db;
}

async function run() {
  console.log('\n=== CWP Track B1 PG Repository Adapter Tests (Isolated Mocks) ===\n');

  await test('Zero silent fallback: throws PERSISTENCE_UNAVAILABLE (503) when schema tables are missing', async () => {
    const db = {
      async query(sql) {
        if (sql.includes('to_regclass(')) return { rows: [{ ready: false }] };
        throw new Error('Unexpected query');
      },
    };
    const repo = createCatalogueEntitlementsPgRepo({ db });
    await assert.rejects(
      () => repo.assertReady(),
      (err) => err.code === 'PERSISTENCE_UNAVAILABLE' && err.statusCode === 503
    );
  });

  await test('Workstream B: Entitlement ledger is append-only, idempotent, and rejects overdraw with ROLLBACK', async () => {
    const db = makeMockDb(async (sql, params) => {
      if (sql.includes('FROM public.entitlement_ledger WHERE idempotency_key')) return { rows: [] };
      if (sql.includes('FOR UPDATE')) {
        return {
          rows: [{
            id: 'ea-1',
            purchased_qty: 4,
            adjusted_qty: 0,
            reserved_qty: 0,
            consumed_qty: 3,
            expired_qty: 0,
            refunded_qty: 0,
            remaining_qty: 1,
            status: 'active',
          }],
        };
      }
      if (sql.startsWith('UPDATE public.entitlement_accounts')) return { rows: [{ id: 'ea-1', remaining_qty: 0, status: 'exhausted' }] };
      if (sql.startsWith('INSERT INTO public.entitlement_ledger')) return { rows: [{ id: 'led-1', balance_after: 0, event_type: params[1] }] };
      return { rows: [] };
    });

    const repo = createCatalogueEntitlementsPgRepo({ db });
    const res = await repo.applyEntitlementEvent({
      entitlementAccountId: 'ea-1',
      eventType: 'consume',
      quantity: 1,
      idempotencyKey: 'idem-consume-1',
      actor: 'admin',
    });
    assert.strictEqual(res.idempotentReplay, false);
    assert.strictEqual(res.ledgerEntry.event_type, 'consume');
    assert(db.queries.some((q) => q.sql === 'COMMIT'));
    assert(!db.queries.some((q) => /^(UPDATE|DELETE)\s+public\.entitlement_ledger/i.test(q.sql)), 'Ledger must be append-only');

    // Overdraw must ROLLBACK
    await assert.rejects(
      () => repo.applyEntitlementEvent({ entitlementAccountId: 'ea-1', eventType: 'consume', quantity: 5 }),
      (err) => err.code === 'ENTITLEMENT_OVERDRAWN'
    );
    assert(db.queries.some((q) => q.sql === 'ROLLBACK'));
  });

  await test('Workstream C: 15-min slot step validation, closure conflict, and company_missed-only carry-forward', async () => {
    assert.strictEqual(isValidSlotStep('09:00', 15), true);
    assert.strictEqual(isValidSlotStep('09:15', 15), true);
    assert.strictEqual(isValidSlotStep('09:10', 15), false);

    const db = makeMockDb(async (sql, params) => {
      if (sql.includes('FROM public.operational_closures')) {
        return { rows: [{ id: 'cl-1', start_date: '2026-12-16', end_date: '2026-12-16', status: 'active', closure_type: 'full_day', is_special_working_day: false, reason: 'Holiday' }] };
      }
      if (sql.startsWith('UPDATE public.work_occurrences')) {
        return { rows: [{ id: params[0], booking_id: 'b-1', scheduled_date: '2026-12-16', work_status: params[1] }] };
      }
      if (sql.startsWith('INSERT INTO public.carry_forward_obligations')) {
        return { rows: [{ id: 'cf-1', status: 'pending' }] };
      }
      return { rows: [] };
    });

    const repo = createBookingCalendarPgRepo({ db });
    await assert.rejects(
      () => repo.reserveSlot({ slotDate: '2026-12-16', slotTime: '09:07', expiresAt: '2026-12-16T04:00:00Z' }),
      (err) => err.code === 'INVALID_SLOT_STEP'
    );
    await assert.rejects(
      () => repo.reserveSlot({ cityId: 'c-1', slotDate: '2026-12-16', slotTime: '09:15', expiresAt: '2026-12-16T04:00:00Z' }),
      (err) => err.code === 'CALENDAR_CLOSED'
    );

    const missed = await repo.recordWorkOccurrenceOutcome({ occurrenceId: 'occ-1', workStatus: 'company_missed', createCarryForward: true });
    assert(missed.carryForward && missed.carryForward.id === 'cf-1');

    const custUnavail = await repo.recordWorkOccurrenceOutcome({ occurrenceId: 'occ-2', workStatus: 'customer_unavailable', createCarryForward: true });
    assert.strictEqual(custUnavail.carryForward, null, 'customer_unavailable must NEVER create carry-forward');
  });

  await test('Workstream D: createContract writes append-only contract_events inside transaction', async () => {
    const db = makeMockDb(async (sql) => {
      if (sql.startsWith('INSERT INTO public.contracts')) return { rows: [{ id: 'ctr-1', status: 'draft' }] };
      if (sql.startsWith('INSERT INTO public.contract_events')) return { rows: [{ id: 'ev-1' }] };
      return { rows: [] };
    });
    const repo = createContractsPgRepo({ db });
    const res = await repo.createContract({
      contractNumber: 'CTR-001',
      contractType: 'solar_amc',
      customerId: 'cust-1',
      startDate: '2026-12-16',
      endDate: '2027-12-15',
      actor: 'admin',
    });
    assert.strictEqual(res.contract.id, 'ctr-1');
    assert(db.queries.some((q) => q.sql.startsWith('INSERT INTO public.contract_events')));
    assert(db.queries.some((q) => q.sql === 'COMMIT'));
  });

  await test('Workstream E: refund request rejects pending_verification payment; invoice defaults to advance', async () => {
    const db = makeMockDb(async (sql, params) => {
      if (sql.startsWith('INSERT INTO public.billing_documents')) return { rows: [{ id: 'inv-1', billing_trigger: params[3] }] };
      return { rows: [] };
    });
    const repo = createFinanceGstPgRepo({ db });

    await assert.rejects(
      () => repo.createRefundRequest({
        refundNumber: 'REF-001',
        businessUnitId: 'bu-1',
        customerId: 'c-1',
        paymentId: 'p-1',
        paymentVerificationStatus: 'pending_verification',
        amount: 500,
        reason: 'Test',
        actor: 'finance_admin',
      }),
      (err) => err.code === 'UNVERIFIED_PAYMENT_REJECTED'
    );

    const inv = await repo.issueInvoice({
      header: {
        invoiceNumber: 'INV-001',
        financialYear: '2026-27',
        businessUnitId: 'bu-1',
        customerId: 'c-1',
        totalAmount: 1000,
        issueDate: '2026-12-16',
        dueDate: '2026-12-23',
      },
      lines: [],
    });
    assert.strictEqual(inv.invoice.billing_trigger, 'advance');
  });

  await test('Workstream F: salary settlement rejects non-finalized payroll run and records audit event', async () => {
    let runStatus = 'calculated';
    const db = makeMockDb(async (sql) => {
      if (sql.includes('FROM public.payroll_runs WHERE id')) return { rows: [{ id: 'pr-1', status: runStatus, net_payable: 12000, total_net_payable: 12000 }] };
      if (sql.includes('FROM public.payroll_items')) return { rows: [{ amount: 12000, is_deduction: false }] };
      if (sql.includes('INSERT INTO public.financial_ledger_entries')) return { rows: [{ id: 'fle-1' }] };
      if (sql.includes('INSERT INTO public.salary_settlements')) return { rows: [{ id: 'ss-1' }] };
      if (sql.includes('INSERT INTO public.payroll_audit_events')) return { rows: [{ id: 'pae-1' }] };
      return { rows: [] };
    });
    const repo = createWorkforcePayrollPgRepo({ db });

    await assert.rejects(
      () => repo.recordSalarySettlement({
        payrollRunId: 'pr-1',
        staffId: 'st-1',
        businessUnitId: 'bu-1',
        paymentMethod: 'upi',
        amount: 12000,
        paymentDate: '2026-12-16',
        actor: 'finance_admin',
      }),
      (err) => err.code === 'PAYROLL_NOT_FINALIZED'
    );

    runStatus = 'finalized';
    const settled = await repo.recordSalarySettlement({
      payrollRunId: 'pr-1',
      staffId: 'st-1',
      businessUnitId: 'bu-1',
      paymentMethod: 'upi',
      amount: 12000,
      paymentDate: '2026-12-16',
      actor: 'finance_admin',
    });
    assert.strictEqual(settled.settlement.id, 'ss-1');
    assert(db.queries.some((q) => q.sql.includes('INSERT INTO public.payroll_audit_events')));
  });

  console.log(`\nTrack B1 PG Adapter Tests (Mocked): ${passed} passed, ${failed} failed\n`);
  process.exit(failed > 0 ? 1 : 0);
}

run();

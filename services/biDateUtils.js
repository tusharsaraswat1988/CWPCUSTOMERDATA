'use strict';

const { randomUUID } = require('node:crypto');
const { addDaysIst } = require('./cycleCalendarService');

const BUSINESS_TIMEZONE = 'Asia/Kolkata';
const BUSINESS_CURRENCY = 'INR';
const SCHEMA_VERSION = '1.0';
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function istDate(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (!Number.isFinite(date.getTime())) throw new RangeError('Invalid timestamp');
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: BUSINESS_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const part = (type) => parts.find((p) => p.type === type).value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}

function isValidIsoDate(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const d = new Date(`${value}T00:00:00.000Z`);
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

function daysBetweenIst(fromDate, toDate) {
  if (!isValidIsoDate(fromDate) || !isValidIsoDate(toDate)) return null;
  return Math.round((Date.parse(`${toDate}T00:00:00.000Z`) - Date.parse(`${fromDate}T00:00:00.000Z`)) / 86400000);
}

/**
 * Returns IST start-of-day (inclusive) and end-of-day (exclusive next midnight)
 * as ISO-8601 strings with explicit +05:30 offset for safe TIMESTAMPTZ queries.
 */
function istTimestampBounds(fromDate, toDate) {
  if (!isValidIsoDate(fromDate) || !isValidIsoDate(toDate) || fromDate > toDate) {
    throw new RangeError('Invalid IST date range');
  }
  const endExclusive = addDaysIst(toDate, 1);
  return {
    startAt: `${fromDate}T00:00:00+05:30`,
    endExclusiveAt: `${endExclusive}T00:00:00+05:30`
  };
}

/**
 * Resolves flexible natural-language-friendly period tokens or explicit dates
 * into canonical inclusive IST calendar dates { from, to, period, timezone }.
 */
function resolvePeriod({ period, from, to } = {}, now = new Date(), defaultPeriod = 'today') {
  const today = istDate(now);

  if (from !== undefined || to !== undefined) {
    const start = from ?? to;
    const end = to ?? from;
    if (!isValidIsoDate(start) || !isValidIsoDate(end) || start > end) {
      throw new RangeError('Invalid date range; expected YYYY-MM-DD with from <= to');
    }
    return {
      period: 'custom',
      from: start,
      to: end,
      timezone: BUSINESS_TIMEZONE,
      dayCount: daysBetweenIst(start, end) + 1
    };
  }

  const p = String(period || defaultPeriod).trim().toLowerCase().replace(/[\s-]+/g, '_');
  let start = today;
  let end = today;

  if (p === 'today') {
    start = end = today;
  } else if (p === 'yesterday') {
    start = end = addDaysIst(today, -1);
  } else if (p === 'tomorrow') {
    start = end = addDaysIst(today, 1);
  } else if (p === 'last_3_days' || p === 'last3days') {
    start = addDaysIst(today, -2);
    end = today;
  } else if (p === 'last_7_days' || p === 'last7days') {
    start = addDaysIst(today, -6);
    end = today;
  } else if (p === 'last_14_days' || p === 'last14days') {
    start = addDaysIst(today, -13);
    end = today;
  } else if (p === 'last_30_days' || p === 'last30days') {
    start = addDaysIst(today, -29);
    end = today;
  } else if (p === 'last_90_days' || p === 'last90days' || p === 'last_3_months') {
    start = addDaysIst(today, -89);
    end = today;
  } else if (p === 'this_week' || p === 'current_week') {
    // Monday-anchored ISO week in IST
    const dow = new Date(`${today}T00:00:00.000Z`).getUTCDay(); // 0=Sun..6=Sat
    const mondayOffset = dow === 0 ? -6 : 1 - dow;
    start = addDaysIst(today, mondayOffset);
    end = today;
  } else if (p === 'previous_week' || p === 'last_week') {
    const dow = new Date(`${today}T00:00:00.000Z`).getUTCDay();
    const mondayOffset = dow === 0 ? -6 : 1 - dow;
    const thisMonday = addDaysIst(today, mondayOffset);
    start = addDaysIst(thisMonday, -7);
    end = addDaysIst(thisMonday, -1);
  } else if (p === 'this_month' || p === 'current_month') {
    start = `${today.slice(0, 7)}-01`;
    end = today;
  } else if (p === 'full_current_month') {
    start = `${today.slice(0, 7)}-01`;
    const next = new Date(`${start}T00:00:00.000Z`);
    next.setUTCMonth(next.getUTCMonth() + 1);
    end = addDaysIst(next.toISOString().slice(0, 10), -1);
  } else if (p === 'previous_month' || p === 'last_month') {
    const firstOfThisMonth = `${today.slice(0, 7)}-01`;
    const lastOfPrev = addDaysIst(firstOfThisMonth, -1);
    start = `${lastOfPrev.slice(0, 7)}-01`;
    end = lastOfPrev;
  } else if (p === 'all_time' || p === 'all') {
    start = '2020-01-01';
    end = today;
  } else {
    throw new RangeError(`Unsupported period '${period}'. Use today, yesterday, tomorrow, last_3_days, last_7_days, last_30_days, last_90_days, this_week, previous_week, this_month, previous_month, all_time, or explicit from/to YYYY-MM-DD.`);
  }

  return {
    period: p,
    from: start,
    to: end,
    timezone: BUSINESS_TIMEZONE,
    dayCount: daysBetweenIst(start, end) + 1
  };
}

function formatDateValue(value) {
  if (value === null || value === undefined) return null;
  if (typeof value === 'string') {
    if (DATE_RE.test(value)) return value;
    return value;
  }
  if (value instanceof Date) {
    return istDate(value);
  }
  return String(value);
}

/**
 * Standardized reporting response contract across all BI & MCP read tools.
 */
function buildReportEnvelope({
  reportType,
  reportingPeriod = null,
  summary = {},
  breakdowns = {},
  exceptions = [],
  records = [],
  dataQuality = null,
  pagination = null,
  traceId = null,
  dataAsOf = null,
  meta = null
}) {
  const nowIso = new Date().toISOString();
  const warnings = Array.isArray(dataQuality?.warnings) ? dataQuality.warnings : [];
  const unavailableDomains = Array.isArray(dataQuality?.unavailableDomains) ? dataQuality.unavailableDomains : [];
  return {
    success: true,
    reportType,
    schemaVersion: SCHEMA_VERSION,
    generatedAt: nowIso,
    dataAsOf: dataAsOf || nowIso,
    timezone: BUSINESS_TIMEZONE,
    currency: BUSINESS_CURRENCY,
    reportingPeriod: reportingPeriod || null,
    summary,
    breakdowns,
    exceptions,
    records,
    dataQuality: {
      complete: dataQuality?.complete !== undefined ? Boolean(dataQuality.complete) : unavailableDomains.length === 0,
      warnings,
      unavailableDomains
    },
    ...(pagination ? { pagination } : {}),
    ...(meta ? { meta } : {}),
    traceId: traceId || randomUUID()
  };
}

/**
 * Executes a callback inside a strictly READ-ONLY PostgreSQL transaction
 * with a bounded statement_timeout so reporting queries can never mutate
 * business records or hold runaway locks.
 */
async function withReadOnlyTx(db, fn, { timeoutMs = 8000 } = {}) {
  const safeTimeout = Math.max(1000, Math.min(30000, Math.floor(Number(timeoutMs) || 8000)));
  const runner = async (client) => {
    await client.query('SET TRANSACTION READ ONLY');
    await client.query(`SET LOCAL statement_timeout = '${safeTimeout}'`);
    return fn(client);
  };
  if (typeof db.withTransaction === 'function') {
    return db.withTransaction(runner);
  }
  // Pool/client fallback for isolated test stubs without withTransaction
  if (typeof db.connect === 'function') {
    const client = await db.connect();
    try {
      await client.query('BEGIN READ ONLY');
      await client.query(`SET LOCAL statement_timeout = '${safeTimeout}'`);
      const out = await fn(client);
      await client.query('COMMIT');
      return out;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      throw err;
    } finally {
      client.release();
    }
  }
  throw new Error('Database client does not support transactional read-only execution');
}

function toFiniteNumber(val, fallback = 0) {
  if (val === null || val === undefined || val === '') return fallback;
  const n = Number(val);
  return Number.isFinite(n) ? n : fallback;
}

function roundMoney(val) {
  return Math.round(toFiniteNumber(val, 0) * 100) / 100;
}

module.exports = {
  BUSINESS_TIMEZONE,
  BUSINESS_CURRENCY,
  SCHEMA_VERSION,
  istDate,
  isValidIsoDate,
  daysBetweenIst,
  istTimestampBounds,
  resolvePeriod,
  addDaysIst,
  formatDateValue,
  buildReportEnvelope,
  withReadOnlyTx,
  toFiniteNumber,
  roundMoney
};

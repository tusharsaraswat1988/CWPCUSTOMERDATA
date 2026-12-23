/**
 * Canonical Reports Export Service (WS-B9.7 — Workstream D)
 *
 * Provides bounded, multi-page streaming CSV (and JSON metadata) exports for all
 * 7 Reports Hub categories using strictly allowlisted SQL queries, parameterized
 * filters, SQL-level D-17 BU/City/Zone scope pushdown, IST date formatting,
 * spreadsheet formula neutralization, and safe Content-Disposition filenames.
 */
'use strict';

const defaultDb = require('../db');
const orgScopeService = require('./orgScopeService');
const operationalCalendarService = require('./operationalCalendarService');

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const DEFAULT_PAGE_SIZE = 500;
const MIN_PAGE_SIZE = 50;
const MAX_PAGE_SIZE = 1000;
const DEFAULT_MAX_ROWS = 10000;
const HARD_MAX_ROWS = 25000;

function createExportError(message, statusCode = 400, code = 'EXPORT_ERROR') {
  const err = new Error(message);
  err.statusCode = statusCode;
  err.code = code;
  return err;
}

function sanitizeCsvCell(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  const safe = FORMULA_PREFIX_RE.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

function buildSafeCsvFilename(reportId, dateStr = null) {
  const cleanId = String(reportId || 'report').toLowerCase().replace(/[^a-z0-9_-]/g, '-').slice(0, 64) || 'report';
  const cleanDate = String(dateStr || operationalCalendarService.formatIstDate()).replace(/[^0-9-]/g, '').slice(0, 10) || 'export';
  return `cwp-${cleanId}-${cleanDate}.csv`;
}

function formatIstDateCell(value) {
  if (!value) return '—';
  if (value instanceof Date) {
    return operationalCalendarService.formatIstDate(value);
  }
  const str = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(str)) return str;
  const parsed = new Date(str);
  if (Number.isNaN(parsed.getTime())) return str;
  return operationalCalendarService.formatIstDate(parsed);
}

function formatIstDateTimeCell(value) {
  if (!value) return '—';
  const parsed = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(parsed.getTime())) return String(value);
  try {
    return new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: 'short',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(parsed);
  } catch {
    return operationalCalendarService.formatIstDate(parsed);
  }
}

function buildOrgScopeWhere({ scope, buExpr, cityExpr, zoneExpr = null, businessUnitId = null, cityId = null }) {
  const conditions = [];
  const params = [];

  if (!scope || scope.role === 'unknown') {
    throw createExportError('Invalid or missing actor scope', 403, 'ROLE_DENIED');
  }

  if (!scope.isSuperadmin) {
    const hasBu = scope.businessUnitIds && scope.businessUnitIds.size > 0;
    const hasCity = scope.cityIds && scope.cityIds.size > 0;
    const hasZone = scope.zoneIds && scope.zoneIds.size > 0;
    if (!hasBu && !hasCity && !hasZone) {
      throw createExportError('Forbidden: Organizational scope is required for report export', 403, 'SCOPE_FORBIDDEN');
    }
    if (hasBu && buExpr) {
      params.push(Array.from(scope.businessUnitIds).map(String));
      conditions.push(`${buExpr}::text = ANY($${params.length}::text[])`);
    }
    if (scope.role === 'city_manager') {
      if (!hasCity) {
        throw createExportError('Forbidden: City scope required for city_manager', 403, 'CITY_SCOPE_REQUIRED');
      }
      if (cityExpr) {
        params.push(Array.from(scope.cityIds).map(String));
        conditions.push(`${cityExpr}::text = ANY($${params.length}::text[])`);
      }
    }
    if (scope.role === 'supervisor') {
      if (!hasZone && !hasCity) {
        throw createExportError('Forbidden: Zone or city scope required for supervisor', 403, 'ZONE_SCOPE_REQUIRED');
      }
      if (zoneExpr && hasZone) {
        params.push(Array.from(scope.zoneIds).map(String));
        conditions.push(`${zoneExpr}::text = ANY($${params.length}::text[])`);
      } else if (cityExpr && hasCity) {
        params.push(Array.from(scope.cityIds).map(String));
        conditions.push(`${cityExpr}::text = ANY($${params.length}::text[])`);
      }
    }
  }

  if (businessUnitId) {
    if (!buExpr) {
      throw createExportError('This report does not support businessUnitId filter', 400, 'UNSUPPORTED_FILTER');
    }
    params.push(String(businessUnitId));
    conditions.push(`${buExpr}::text = $${params.length}`);
  }
  if (cityId) {
    if (!cityExpr) {
      throw createExportError('This report does not support cityId filter', 400, 'UNSUPPORTED_FILTER');
    }
    params.push(String(cityId));
    conditions.push(`${cityExpr}::text = $${params.length}`);
  }

  return { conditions, params };
}

const REPORT_EXPORT_SPECS = Object.freeze({
  crm_customers: {
    id: 'crm_customers',
    category: 'CRM & Customers',
    title: 'Customer Directory',
    permission: 'crm.customers.read',
    buExpr: 'c.business_unit_id',
    cityExpr: 'c.city_id',
    zoneExpr: 'c.zone_id',
    dateExpr: null,
    baseFrom: `
      FROM public.customers c
      LEFT JOIN public.cities ct ON ct.id = c.city_id
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS vehicle_count
        FROM public.vehicles v
        WHERE v.customer_id = c.id AND v.deleted_at IS NULL
      ) vc ON TRUE
      LEFT JOIN LATERAL (
        SELECT COUNT(*)::int AS solar_count
        FROM public.solar_installations si
        WHERE si.customer_id = c.id AND si.deleted_at IS NULL
      ) sc ON TRUE
    `,
    baseWhere: ['c.deleted_at IS NULL', 'c.is_lead = FALSE'],
    selectCols: `
      c.id, c.customer_code, c.name, c.phone, COALESCE(c.interested_service, '—') AS service_category, c.is_active, c.created_at,
      ct.name AS city_name,
      (COALESCE(vc.vehicle_count, 0) + COALESCE(sc.solar_count, 0))::int AS asset_count
    `,
    orderBy: 'c.created_at DESC, c.id ASC',
    columns: [
      { key: 'customer_code', label: 'Customer ID', accessor: (r) => r.customer_code || String(r.id || '').slice(0, 8) || '—' },
      { key: 'name', label: 'Name', accessor: (r) => r.name || '—' },
      { key: 'phone', label: 'Phone', accessor: (r) => r.phone || '—' },
      { key: 'city_name', label: 'City', accessor: (r) => r.city_name || '—' },
      { key: 'service_category', label: 'Service', accessor: (r) => r.service_category || '—' },
      { key: 'asset_count', label: 'Assets', accessor: (r) => Number(r.asset_count || 0) },
      { key: 'status', label: 'Status', accessor: (r) => (r.is_active === false ? 'inactive' : 'active') },
      { key: 'created_at', label: 'Created (IST)', accessor: (r) => formatIstDateCell(r.created_at) },
    ],
  },
  crm_leads: {
    id: 'crm_leads',
    category: 'CRM & Customers',
    title: 'Leads Pipeline',
    permission: 'crm.leads.read',
    buExpr: 'c.business_unit_id',
    cityExpr: 'c.city_id',
    zoneExpr: 'c.zone_id',
    dateExpr: null,
    baseFrom: `
      FROM public.customers c
      LEFT JOIN public.cities ct ON ct.id = c.city_id
    `,
    baseWhere: ['c.deleted_at IS NULL', 'c.is_lead = TRUE'],
    selectCols: `c.id, c.name, c.phone, c.lead_stage, c.lead_status, c.interested_service, c.created_at, ct.name AS city_name`,
    orderBy: 'c.created_at DESC, c.id ASC',
    columns: [
      { key: 'name', label: 'Lead Name', accessor: (r) => r.name || '—' },
      { key: 'phone', label: 'Phone', accessor: (r) => r.phone || '—' },
      { key: 'lead_stage', label: 'Stage', accessor: (r) => r.lead_stage || r.lead_status || 'new' },
      { key: 'interested_service', label: 'Service Interest', accessor: (r) => r.interested_service || '—' },
      { key: 'city_name', label: 'City', accessor: (r) => r.city_name || '—' },
      { key: 'created_at', label: 'Created (IST)', accessor: (r) => formatIstDateCell(r.created_at) },
    ],
  },
  bookings_register: {
    id: 'bookings_register',
    category: 'Bookings & Operations',
    title: 'Bookings Register',
    permission: 'ops.bookings.manage',
    buExpr: 'COALESCE(b.business_unit_id, c.business_unit_id)',
    cityExpr: 'c.city_id',
    zoneExpr: 'c.zone_id',
    dateExpr: "(b.created_at AT TIME ZONE 'Asia/Kolkata')::date",
    baseFrom: `
      FROM public.bookings b
      LEFT JOIN public.customers c ON c.id = b.customer_id
      LEFT JOIN public.services s ON s.id = b.service_id
    `,
    baseWhere: ['1=1'],
    selectCols: `b.id, c.name AS customer_name, COALESCE(s.category, b.asset_type, '—') AS service_category, b.status, b.due_amount, b.created_at`,
    orderBy: 'b.created_at DESC, b.id ASC',
    columns: [
      { key: 'id', label: 'Booking ID', accessor: (r) => String(r.id || '').slice(0, 8) },
      { key: 'customer_name', label: 'Customer', accessor: (r) => r.customer_name || '—' },
      { key: 'service_category', label: 'Category', accessor: (r) => r.service_category || '—' },
      { key: 'status', label: 'Status', accessor: (r) => r.status || '—' },
      { key: 'due_amount', label: 'Due (INR)', accessor: (r) => Number(r.due_amount || 0) },
      { key: 'created_at', label: 'Created (IST)', accessor: (r) => formatIstDateCell(r.created_at) },
    ],
  },
  special_jobs: {
    id: 'special_jobs',
    category: 'Bookings & Operations',
    title: 'Special Service Jobs',
    permission: 'ops.work.verify',
    buExpr: 'c.business_unit_id',
    cityExpr: 'c.city_id',
    zoneExpr: 'c.zone_id',
    dateExpr: 'sj.scheduled_date',
    baseFrom: `
      FROM public.service_jobs sj
      LEFT JOIN public.customers c ON c.id = sj.customer_id
    `,
    baseWhere: ['sj.deleted_at IS NULL'],
    selectCols: `sj.id, c.name AS customer_name, COALESCE(sj.service_category, sj.service_category_id, sj.service_type, '—') AS service_category, sj.status, sj.scheduled_date`,
    orderBy: 'sj.scheduled_date DESC NULLS LAST, sj.id ASC',
    columns: [
      { key: 'id', label: 'Job ID', accessor: (r) => String(r.id || '').slice(0, 8) },
      { key: 'customer_name', label: 'Customer', accessor: (r) => r.customer_name || '—' },
      { key: 'service_category', label: 'Category', accessor: (r) => r.service_category || '—' },
      { key: 'status', label: 'Status', accessor: (r) => r.status || '—' },
      { key: 'scheduled_date', label: 'Scheduled (IST)', accessor: (r) => formatIstDateCell(r.scheduled_date) },
    ],
  },
  dcc_daily_reports: {
    id: 'dcc_daily_reports',
    category: 'DCC Contracts & Jobs',
    title: 'DCC Daily Cleaning Reports',
    permission: 'ops.work.verify',
    buExpr: 'c.business_unit_id',
    cityExpr: 'c.city_id',
    zoneExpr: 'c.zone_id',
    dateExpr: 'dj.job_date',
    baseFrom: `
      FROM public.dcc_daily_jobs dj
      LEFT JOIN public.customers c ON c.id = dj.customer_id
      LEFT JOIN public.vehicles v ON v.id = dj.vehicle_id
      LEFT JOIN public.staff st ON st.id = COALESCE(dj.actual_staff_id, dj.assigned_staff_id)
    `,
    baseWhere: ['1=1'],
    selectCols: `dj.id, dj.job_date, c.name AS customer_name, v.registration_no, st.name AS staff_name, dj.status`,
    orderBy: 'dj.job_date DESC, dj.id ASC',
    columns: [
      { key: 'job_date', label: 'Job Date (IST)', accessor: (r) => formatIstDateCell(r.job_date) },
      { key: 'customer_name', label: 'Customer', accessor: (r) => r.customer_name || '—' },
      { key: 'registration_no', label: 'Vehicle', accessor: (r) => r.registration_no || '—' },
      { key: 'staff_name', label: 'Cleaner', accessor: (r) => r.staff_name || '—' },
      { key: 'status', label: 'Status', accessor: (r) => r.status || '—' },
    ],
  },
  dcc_contracts: {
    id: 'dcc_contracts',
    category: 'DCC Contracts & Jobs',
    title: 'DCC Contracts',
    permission: 'ops.contracts.read',
    buExpr: 'ct.business_unit_id',
    cityExpr: 'ct.city_id',
    zoneExpr: 'ct.zone_id',
    dateExpr: 'ct.start_date',
    baseFrom: `
      FROM public.contracts ct
      LEFT JOIN public.customers c ON c.id = ct.customer_id
    `,
    baseWhere: [`ct.contract_type = 'dcc'`],
    selectCols: `ct.id, ct.contract_number, c.name AS customer_name, ct.status, ct.start_date, ct.end_date`,
    orderBy: 'ct.created_at DESC, ct.id ASC',
    columns: [
      { key: 'contract_number', label: 'Contract #', accessor: (r) => r.contract_number || String(r.id || '').slice(0, 8) },
      { key: 'customer_name', label: 'Customer', accessor: (r) => r.customer_name || '—' },
      { key: 'status', label: 'Status', accessor: (r) => r.status || '—' },
      { key: 'start_date', label: 'Start (IST)', accessor: (r) => formatIstDateCell(r.start_date) },
      { key: 'end_date', label: 'End (IST)', accessor: (r) => formatIstDateCell(r.end_date) },
    ],
  },
  solar_contracts: {
    id: 'solar_contracts',
    category: 'Solar Contracts & Visits',
    title: 'Solar AMC Contracts',
    permission: 'ops.contracts.read',
    buExpr: 'ct.business_unit_id',
    cityExpr: 'ct.city_id',
    zoneExpr: 'ct.zone_id',
    dateExpr: 'ct.start_date',
    baseFrom: `
      FROM public.contracts ct
      LEFT JOIN public.customers c ON c.id = ct.customer_id
    `,
    baseWhere: [`ct.contract_type = 'solar_amc'`],
    selectCols: `ct.id, ct.contract_number, c.name AS customer_name, ct.panel_count_snapshot, ct.status, ct.end_date`,
    orderBy: 'ct.created_at DESC, ct.id ASC',
    columns: [
      { key: 'contract_number', label: 'Contract #', accessor: (r) => r.contract_number || String(r.id || '').slice(0, 8) },
      { key: 'customer_name', label: 'Customer', accessor: (r) => r.customer_name || '—' },
      { key: 'panel_count_snapshot', label: 'Panels', accessor: (r) => r.panel_count_snapshot ?? '—' },
      { key: 'status', label: 'Status', accessor: (r) => r.status || '—' },
      { key: 'end_date', label: 'End (IST)', accessor: (r) => formatIstDateCell(r.end_date) },
    ],
  },
  solar_visits: {
    id: 'solar_visits',
    category: 'Solar Contracts & Visits',
    title: 'Solar Scheduled Visits',
    permission: 'ops.contracts.read',
    buExpr: 'wo.business_unit_id',
    cityExpr: 'wo.city_id',
    zoneExpr: 'wo.zone_id',
    dateExpr: 'wo.scheduled_date',
    baseFrom: `
      FROM public.work_occurrences wo
      JOIN public.contracts ct ON ct.id = wo.contract_id
      LEFT JOIN public.customers c ON c.id = wo.customer_id
      LEFT JOIN public.solar_installations si ON si.id = wo.solar_installation_id
    `,
    baseWhere: [`ct.contract_type = 'solar_amc'`],
    selectCols: `wo.id, ct.contract_number, c.name AS customer_name, si.site_label, wo.scheduled_date, wo.work_status`,
    orderBy: 'wo.scheduled_date ASC, wo.contract_visit_number ASC, wo.id ASC',
    columns: [
      { key: 'contract_number', label: 'Contract #', accessor: (r) => r.contract_number || '—' },
      { key: 'customer_name', label: 'Customer', accessor: (r) => r.customer_name || '—' },
      { key: 'site_label', label: 'Site', accessor: (r) => r.site_label || '—' },
      { key: 'scheduled_date', label: 'Scheduled (IST)', accessor: (r) => formatIstDateCell(r.scheduled_date) },
      { key: 'work_status', label: 'Status', accessor: (r) => r.work_status || '—' },
    ],
  },
  workforce_attendance: {
    id: 'workforce_attendance',
    category: 'Workforce & Attendance',
    title: 'Staff Attendance Log',
    permission: 'workforce.staff.read',
    buExpr: 'COALESCE(a.business_unit_id, s.business_unit_id)',
    cityExpr: 'COALESCE(a.city_id, s.city_id)',
    zoneExpr: 's.zone_id',
    dateExpr: 'a.attendance_date',
    baseFrom: `
      FROM public.staff_attendance_logs a
      JOIN public.staff s ON s.id = a.staff_id
    `,
    baseWhere: ['1=1'],
    selectCols: `a.id, a.attendance_date, s.name AS staff_name, a.status, a.checkin_at, a.checkout_at, a.checkin_geofence_status`,
    orderBy: 'a.attendance_date DESC, s.name ASC, a.id ASC',
    columns: [
      { key: 'attendance_date', label: 'Date (IST)', accessor: (r) => formatIstDateCell(r.attendance_date) },
      { key: 'staff_name', label: 'Staff', accessor: (r) => r.staff_name || '—' },
      { key: 'status', label: 'Status', accessor: (r) => r.status || '—' },
      { key: 'checkin_at', label: 'Check-In (IST)', accessor: (r) => formatIstDateTimeCell(r.checkin_at) },
      { key: 'checkout_at', label: 'Check-Out (IST)', accessor: (r) => formatIstDateTimeCell(r.checkout_at) },
      { key: 'checkin_geofence_status', label: 'Geofence', accessor: (r) => r.checkin_geofence_status || '—' },
    ],
  },
  workforce_staff: {
    id: 'workforce_staff',
    category: 'Workforce & Attendance',
    title: 'Staff Roster',
    permission: 'workforce.staff.read',
    buExpr: 's.business_unit_id',
    cityExpr: 's.city_id',
    zoneExpr: 's.zone_id',
    dateExpr: null,
    // Strictly D-18 safe: zero salary, bank, or KYC PII columns
    baseFrom: `FROM public.staff s`,
    baseWhere: ['s.deleted_at IS NULL'],
    selectCols: `s.id, s.staff_code, s.name, s.designation_id, s.employment_status, s.is_active`,
    orderBy: 's.staff_code ASC, s.id ASC',
    columns: [
      { key: 'staff_code', label: 'Code', accessor: (r) => r.staff_code || '—' },
      { key: 'name', label: 'Name', accessor: (r) => r.name || '—' },
      { key: 'designation_id', label: 'Designation', accessor: (r) => r.designation_id || 'cleaner' },
      { key: 'employment_status', label: 'Employment', accessor: (r) => r.employment_status || 'active' },
      { key: 'is_active', label: 'Active', accessor: (r) => (r.is_active === false ? 'No' : 'Yes') },
    ],
  },
  finance_payments: {
    id: 'finance_payments',
    category: 'Finance & Receivables',
    title: 'Payments Register',
    permission: 'finance.ar.view',
    buExpr: 'p.business_unit_id',
    cityExpr: null,
    zoneExpr: null,
    dateExpr: 'p.payment_date',
    baseFrom: `FROM public.payments p`,
    baseWhere: ['1=1'],
    selectCols: `p.id, p.recorded_at, p.amount, p.payment_mode, p.verification_status, p.reference_no`,
    orderBy: 'p.recorded_at DESC, p.id ASC',
    columns: [
      { key: 'recorded_at', label: 'Recorded (IST)', accessor: (r) => formatIstDateTimeCell(r.recorded_at) },
      { key: 'amount', label: 'Amount (INR)', accessor: (r) => Number(r.amount || 0) },
      { key: 'payment_mode', label: 'Mode', accessor: (r) => r.payment_mode || '—' },
      { key: 'verification_status', label: 'Verification', accessor: (r) => r.verification_status || '—' },
      { key: 'reference_no', label: 'Ref #', accessor: (r) => r.reference_no || '—' },
    ],
  },
  finance_invoices: {
    id: 'finance_invoices',
    category: 'Finance & Receivables',
    title: 'GST Invoices & Dues',
    permission: 'finance.ar.view',
    buExpr: 'i.business_unit_id',
    cityExpr: 'i.city_id',
    zoneExpr: null,
    dateExpr: 'i.issue_date',
    baseFrom: `
      FROM public.billing_documents i
      LEFT JOIN public.customers c ON c.id = i.customer_id
    `,
    baseWhere: ['1=1'],
    selectCols: `i.id, i.document_number AS invoice_number, c.name AS customer_name, i.total_amount, i.outstanding_balance, i.allocated_amount, i.document_status AS status, i.due_date`,
    orderBy: 'i.created_at DESC, i.id ASC',
    columns: [
      { key: 'invoice_number', label: 'Invoice #', accessor: (r) => r.invoice_number || String(r.id || '').slice(0, 8) },
      { key: 'customer_name', label: 'Customer', accessor: (r) => r.customer_name || '—' },
      { key: 'total_amount', label: 'Total (INR)', accessor: (r) => Number(r.total_amount || 0) },
      { key: 'outstanding_balance', label: 'Outstanding (INR)', accessor: (r) => Number(r.outstanding_balance || 0) },
      {
        key: 'derived_status',
        label: 'Status',
        accessor: (r) => {
          if (r.status !== 'issued') return r.status || '—';
          const out = Number(r.outstanding_balance || 0);
          const alloc = Number(r.allocated_amount || 0);
          const todayIst = operationalCalendarService.formatIstDate();
          const dueStr = r.due_date ? formatIstDateCell(r.due_date) : '';
          if (out <= 0 && alloc > 0) return 'paid';
          if (out > 0 && dueStr && dueStr !== '—' && dueStr < todayIst) return alloc > 0 ? 'partially_paid_overdue' : 'overdue';
          if (alloc > 0 && out > 0) return 'partially_paid';
          return out > 0 ? 'unpaid' : r.status;
        },
      },
      { key: 'due_date', label: 'Due Date (IST)', accessor: (r) => formatIstDateCell(r.due_date) },
    ],
  },
  finance_receivables: {
    id: 'finance_receivables',
    category: 'Finance & Receivables',
    title: 'Receivables Summary',
    permission: 'finance.ar.view',
    isAggregate: true,
    columns: [
      { key: 'invoiceOutstandingCount', label: 'Open Invoices', accessor: (r) => Number(r.invoiceOutstandingCount || 0) },
      { key: 'invoiceOutstandingTotal', label: 'Invoice Outstanding', accessor: (r) => Number(r.invoiceOutstandingTotal || 0) },
      { key: 'bookingDueCount', label: 'Bookings With Dues', accessor: (r) => Number(r.bookingDueCount || 0) },
      { key: 'bookingDueTotal', label: 'Booking Dues', accessor: (r) => Number(r.bookingDueTotal || 0) },
      { key: 'totalOutstanding', label: 'Total Outstanding', accessor: (r) => Number(r.totalOutstanding || 0) },
    ],
  },
  payroll_runs: {
    id: 'payroll_runs',
    category: 'Payroll (D-18 Restricted)',
    title: 'Payroll Runs Summary',
    permission: 'workforce.payroll.view',
    buExpr: 'pr.business_unit_id',
    cityExpr: 'pr.city_id',
    zoneExpr: null,
    dateExpr: 'pr.start_date',
    baseFrom: `FROM public.payroll_runs pr`,
    baseWhere: ['1=1'],
    selectCols: `pr.id, pr.start_date, pr.end_date, pr.status, pr.total_net_payable`,
    orderBy: 'pr.start_date DESC, pr.id ASC',
    columns: [
      { key: 'id', label: 'Run ID', accessor: (r) => String(r.id || '').slice(0, 8) },
      { key: 'start_date', label: 'Period Start (IST)', accessor: (r) => formatIstDateCell(r.start_date) },
      { key: 'end_date', label: 'Period End (IST)', accessor: (r) => formatIstDateCell(r.end_date) },
      { key: 'status', label: 'Status', accessor: (r) => r.status || '—' },
      { key: 'total_net_payable', label: 'Total Net Pay (INR)', accessor: (r) => Number(r.total_net_payable || 0) },
    ],
  },
});

function validateExportRequest(payload = {}, scope) {
  const reportId = String(payload.reportId || '').trim();
  const spec = REPORT_EXPORT_SPECS[reportId];
  if (!spec) {
    throw createExportError(`Unsupported reportId '${reportId}'`, 400, 'INVALID_REPORT_ID');
  }

  const businessUnitId = payload.businessUnitId ? String(payload.businessUnitId).trim() : null;
  const cityId = payload.cityId ? String(payload.cityId).trim() : null;
  if (businessUnitId && !UUID_RE.test(businessUnitId)) {
    throw createExportError('businessUnitId must be a valid UUID', 400, 'INVALID_FILTER');
  }
  if (cityId && !UUID_RE.test(cityId)) {
    throw createExportError('cityId must be a valid UUID', 400, 'INVALID_FILTER');
  }

  orgScopeService.assertPermission(scope, spec.permission, {
    businessUnitId: businessUnitId || null,
    cityId: cityId || null,
  });
  if (businessUnitId) orgScopeService.assertBusinessUnitAccess(scope, businessUnitId);
  if (cityId) orgScopeService.assertCityAccess(scope, cityId, businessUnitId || null);

  const startDate = payload.startDate ? String(payload.startDate).trim() : null;
  const endDate = payload.endDate ? String(payload.endDate).trim() : null;
  if (startDate && !DATE_RE.test(startDate)) {
    throw createExportError('startDate must be YYYY-MM-DD', 400, 'INVALID_DATE_RANGE');
  }
  if (endDate && !DATE_RE.test(endDate)) {
    throw createExportError('endDate must be YYYY-MM-DD', 400, 'INVALID_DATE_RANGE');
  }
  if (startDate && endDate && startDate > endDate) {
    throw createExportError('startDate cannot be after endDate', 400, 'INVALID_DATE_RANGE');
  }

  const rawFormat = String(payload.format || 'csv').trim().toLowerCase();
  if (rawFormat !== 'csv' && rawFormat !== 'json') {
    throw createExportError('format must be csv or json', 400, 'INVALID_FORMAT');
  }

  const rawPageSize = payload.pageSize !== undefined && payload.pageSize !== null ? Number(payload.pageSize) : DEFAULT_PAGE_SIZE;
  if (!Number.isInteger(rawPageSize) || rawPageSize < MIN_PAGE_SIZE || rawPageSize > MAX_PAGE_SIZE) {
    throw createExportError(`pageSize must be an integer between ${MIN_PAGE_SIZE} and ${MAX_PAGE_SIZE}`, 400, 'INVALID_PAGINATION');
  }

  const rawMaxRows = payload.maxRows !== undefined && payload.maxRows !== null ? Number(payload.maxRows) : DEFAULT_MAX_ROWS;
  if (!Number.isInteger(rawMaxRows) || rawMaxRows < 1 || rawMaxRows > HARD_MAX_ROWS) {
    throw createExportError(`maxRows must be an integer between 1 and ${HARD_MAX_ROWS}`, 400, 'INVALID_PAGINATION');
  }

  return {
    spec,
    reportId,
    businessUnitId,
    cityId,
    startDate,
    endDate,
    format: rawFormat,
    pageSize: rawPageSize,
    maxRows: rawMaxRows,
  };
}

async function fetchAggregateReceivables({ db, scope, businessUnitId }) {
  if (!scope.isSuperadmin && (!scope.businessUnitIds || scope.businessUnitIds.size === 0)) {
    throw createExportError('Forbidden: Business unit scope required for receivables export', 403, 'SCOPE_FORBIDDEN');
  }
  const invConds = [`document_status = 'issued'`];
  const invParams = [];
  const bConds = [`due_amount > 0`];
  const bParams = [];

  if (businessUnitId) {
    invParams.push(businessUnitId);
    invConds.push(`business_unit_id = $${invParams.length}`);
    bParams.push(businessUnitId);
    bConds.push(`business_unit_id = $${bParams.length}`);
  } else if (!scope.isSuperadmin) {
    const buList = Array.from(scope.businessUnitIds);
    invParams.push(buList);
    invConds.push(`business_unit_id = ANY($${invParams.length}::uuid[])`);
    bParams.push(buList);
    bConds.push(`business_unit_id = ANY($${bParams.length}::uuid[])`);
  }

  const [invRes, bRes] = await Promise.all([
    db.query(
      `SELECT COUNT(*) FILTER (WHERE outstanding_balance > 0)::int AS cnt,
              COALESCE(SUM(outstanding_balance), 0)::numeric(12,2) AS total
       FROM public.billing_documents WHERE ${invConds.join(' AND ')}`,
      invParams
    ),
    db.query(
      `SELECT COUNT(*)::int AS cnt,
              COALESCE(SUM(due_amount), 0)::numeric(12,2) AS total
       FROM public.bookings WHERE ${bConds.join(' AND ')}`,
      bParams
    ),
  ]);
  const invOut = Number(invRes.rows[0]?.total || 0);
  const bDue = Number(bRes.rows[0]?.total || 0);
  return [{
    invoiceOutstandingCount: Number(invRes.rows[0]?.cnt || 0),
    invoiceOutstandingTotal: invOut,
    bookingDueCount: Number(bRes.rows[0]?.cnt || 0),
    bookingDueTotal: bDue,
    totalOutstanding: Math.round((invOut + bDue + Number.EPSILON) * 100) / 100,
  }];
}

function buildReportSqlParts(spec, { scope, businessUnitId, cityId, startDate, endDate }) {
  const { conditions: scopeConds, params } = buildOrgScopeWhere({
    scope,
    buExpr: spec.buExpr,
    cityExpr: spec.cityExpr,
    zoneExpr: spec.zoneExpr,
    businessUnitId,
    cityId,
  });

  const conditions = [...(spec.baseWhere || []), ...scopeConds];
  if (startDate && spec.dateExpr) {
    params.push(startDate);
    conditions.push(`${spec.dateExpr} >= $${params.length}::date`);
  }
  if (endDate && spec.dateExpr) {
    params.push(endDate);
    conditions.push(`${spec.dateExpr} <= $${params.length}::date`);
  }

  const whereSql = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  return { whereSql, params };
}

async function streamOrCollectReportExport({ payload = {}, scope, res = null, db = defaultDb } = {}) {
  if (!db || typeof db.isConfigured !== 'function' || !db.isConfigured()) {
    throw createExportError('PostgreSQL database is required for report export', 503, 'PG_REQUIRED');
  }

  const validated = validateExportRequest(payload, scope);
  const { spec, reportId, businessUnitId, cityId, startDate, endDate, format, pageSize, maxRows } = validated;
  const filename = buildSafeCsvFilename(reportId);

  if (spec.isAggregate) {
    const rows = await fetchAggregateReceivables({ db, scope, businessUnitId });
    const rowCount = rows.length;
    const totalMatched = rows.length;
    const pagesFetched = 1;
    const truncated = false;

    if (format === 'json' || !res) {
      return {
        reportId,
        category: spec.category,
        title: spec.title,
        filename,
        rowCount,
        totalMatched,
        pagesFetched,
        truncated,
        maxRows,
        columns: spec.columns.map((c) => ({ key: c.key, label: c.label })),
        rows,
      };
    }

    const headersLine = spec.columns.map((c) => sanitizeCsvCell(c.label)).join(',');
    const bodyLines = rows.map((row) => spec.columns.map((c) => sanitizeCsvCell(c.accessor(row))).join(',')).join('\r\n');
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
      'X-Report-Id': reportId,
      'X-Report-Row-Count': String(rowCount),
      'X-Report-Total-Matched': String(totalMatched),
      'X-Report-Pages-Fetched': String(pagesFetched),
      'X-Report-Truncated': 'false',
      'X-Report-Max-Rows': String(maxRows),
    });
    res.end(`${headersLine}\r\n${bodyLines}`);
    return { streamed: true, reportId, filename, rowCount, totalMatched, pagesFetched, truncated };
  }

  const { whereSql, params } = buildReportSqlParts(spec, { scope, businessUnitId, cityId, startDate, endDate });
  const countRes = await db.query(`SELECT COUNT(*)::int AS total_matched ${spec.baseFrom} ${whereSql}`, params);
  const totalMatched = Number(countRes.rows[0]?.total_matched || 0);
  const expectedExportCount = Math.min(totalMatched, maxRows);
  const truncated = totalMatched > maxRows;
  const expectedPages = expectedExportCount === 0 ? 0 : Math.ceil(expectedExportCount / pageSize);

  if (format === 'csv' && res) {
    res.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
      'Cache-Control': 'no-store',
      'X-Report-Id': reportId,
      'X-Report-Row-Count': String(expectedExportCount),
      'X-Report-Total-Matched': String(totalMatched),
      'X-Report-Pages-Fetched': String(expectedPages),
      'X-Report-Truncated': truncated ? 'true' : 'false',
      'X-Report-Max-Rows': String(maxRows),
    });
    const headerCsv = `${spec.columns.map((c) => sanitizeCsvCell(c.label)).join(',')}\r\n`;
    res.write(headerCsv);
  }

  const collected = [];
  let exportedCount = 0;
  let pagesFetched = 0;
  let offset = 0;

  while (exportedCount < maxRows) {
    const remaining = maxRows - exportedCount;
    const batchLimit = Math.min(pageSize, remaining);
    const batchSql = `
      SELECT ${spec.selectCols}
      ${spec.baseFrom}
      ${whereSql}
      ORDER BY ${spec.orderBy}
      LIMIT $${params.length + 1} OFFSET $${params.length + 2}
    `;
    const batchRes = await db.query(batchSql, [...params, batchLimit, offset]);
    const batchRows = batchRes.rows || [];
    if (batchRows.length === 0) break;

    pagesFetched += 1;
    exportedCount += batchRows.length;
    offset += batchRows.length;

    if (format === 'csv' && res) {
      const chunk = batchRows
        .map((row) => spec.columns.map((c) => sanitizeCsvCell(c.accessor(row))).join(','))
        .join('\r\n');
      res.write(`${chunk}\r\n`);
    } else {
      for (const r of batchRows) {
        collected.push(r);
      }
    }

    if (batchRows.length < batchLimit) break;
  }

  if (format === 'csv' && res) {
    res.end();
    return { streamed: true, reportId, filename, rowCount: exportedCount, totalMatched, pagesFetched, truncated };
  }

  return {
    reportId,
    category: spec.category,
    title: spec.title,
    filename,
    rowCount: exportedCount,
    totalMatched,
    pagesFetched,
    truncated,
    maxRows,
    columns: spec.columns.map((c) => ({ key: c.key, label: c.label })),
    rows: collected,
  };
}

module.exports = {
  REPORT_EXPORT_SPECS,
  DEFAULT_PAGE_SIZE,
  DEFAULT_MAX_ROWS,
  HARD_MAX_ROWS,
  sanitizeCsvCell,
  buildSafeCsvFilename,
  validateExportRequest,
  buildOrgScopeWhere,
  buildReportSqlParts,
  streamOrCollectReportExport,
};

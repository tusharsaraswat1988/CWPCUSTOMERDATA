import React, { useMemo, useState } from 'react';
import {
  Button,
  Card,
  DataTable,
  DatePicker,
  Select,
  StatusBadge,
  useToast,
} from '../components/ui';
import { formatCurrency, formatIstDate, getCsrfToken, restRequest } from '../lib/apiClient';
import { useAuth } from '../lib/authContext';
import { formatIstDateDisplay, formatIstDateTime } from '../lib/dateTime';

const FORMULA_PREFIX_RE = /^[=+\-@\t\r]/;

export function sanitizeCsvCell(value) {
  if (value === null || value === undefined) return '';
  const str = String(value);
  const safe = FORMULA_PREFIX_RE.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildSafeCsvFilename(reportId, dateStr) {
  const cleanId = String(reportId || 'report').toLowerCase().replace(/[^a-z0-9_-]/g, '-');
  const cleanDate = String(dateStr || formatIstDate()).replace(/[^0-9-]/g, '');
  return `cwp-${cleanId}-${cleanDate}.csv`;
}

function fmtDate(val) {
  return formatIstDateDisplay(val, { compact: true }) || '—';
}

function fmtDateTime(val) {
  return formatIstDateTime(val) || '—';
}

export const REPORT_DEFINITIONS = [
  {
    id: 'crm_customers',
    category: 'CRM & Customers',
    title: 'Customer Directory',
    description: 'Scoped customer profiles, service categories, asset counts, and status.',
    permission: 'crm.customers.read',
    endpoint: '/api/v1/crm/customers',
    supportsBu: true,
    supportsCity: true,
    supportsDateRange: false,
    rowLimitNote: 'Server-side paginated (up to 200 rows per fetch)',
    fetchRows: async ({ buId, cityId }) => {
      const sp = new URLSearchParams({ page: '1', limit: '200' });
      if (buId) sp.set('businessUnitId', buId);
      if (cityId) sp.set('cityId', cityId);
      const res = await restRequest(`/api/v1/crm/customers?${sp.toString()}`);
      return Array.isArray(res?.customers) ? res.customers : [];
    },
    columns: [
      { key: 'customerCode', label: 'Customer ID', accessor: (r) => r.customerCode || r.id?.slice(0, 8) || '—' },
      { key: 'customerName', label: 'Name', accessor: (r) => r.customerName || r.name || '—' },
      { key: 'phone', label: 'Phone', accessor: (r) => r.phone || r.customerNumber || '—' },
      { key: 'cityName', label: 'City', accessor: (r) => r.cityName || '—' },
      { key: 'serviceCategory', label: 'Service', accessor: (r) => r.serviceCategory || '—' },
      { key: 'assetCount', label: 'Assets', accessor: (r) => Number(r.assetCount || 0) },
      { key: 'status', label: 'Status', accessor: (r) => (r.isActive === false ? 'inactive' : 'active') },
      { key: 'createdAt', label: 'Created (IST)', accessor: (r) => fmtDate(r.createdAt) },
    ],
  },
  {
    id: 'crm_leads',
    category: 'CRM & Customers',
    title: 'Leads Pipeline',
    description: 'Active leads, stage progression, source, and interested service.',
    permission: 'crm.leads.read',
    endpoint: '/api/v1/crm/leads',
    supportsBu: true,
    supportsCity: true,
    supportsDateRange: false,
    rowLimitNote: 'Scoped by BU & City on server',
    fetchRows: async ({ buId, cityId }) => {
      const sp = new URLSearchParams();
      if (buId) sp.set('businessUnitId', buId);
      if (cityId) sp.set('cityId', cityId);
      const qs = sp.toString();
      const res = await restRequest(`/api/v1/crm/leads${qs ? `?${qs}` : ''}`);
      return Array.isArray(res?.leads) ? res.leads : [];
    },
    columns: [
      { key: 'name', label: 'Lead Name', accessor: (r) => r.customerName || r.name || '—' },
      { key: 'phone', label: 'Phone', accessor: (r) => r.phone || '—' },
      { key: 'leadStage', label: 'Stage', accessor: (r) => r.leadStage || r.stage || 'new' },
      { key: 'interestedService', label: 'Service Interest', accessor: (r) => r.interestedService || '—' },
      { key: 'cityName', label: 'City', accessor: (r) => r.cityName || '—' },
      { key: 'createdAt', label: 'Created (IST)', accessor: (r) => fmtDate(r.createdAt) },
    ],
  },
  {
    id: 'bookings_register',
    category: 'Bookings & Operations',
    title: 'Bookings Register',
    description: 'Customer bookings with service category, schedule, and due amounts.',
    permission: 'ops.bookings.manage',
    endpoint: '/api/v1/bookings',
    supportsBu: false,
    supportsCity: false,
    supportsDateRange: false,
    rowLimitNote: 'Up to 250 recent bookings (server-scoped)',
    fetchRows: async () => {
      const res = await restRequest('/api/v1/bookings?limit=250');
      return Array.isArray(res?.bookings) ? res.bookings : [];
    },
    columns: [
      { key: 'id', label: 'Booking ID', accessor: (r) => String(r.id || '').slice(0, 8) },
      { key: 'customer_name', label: 'Customer', accessor: (r) => r.customer_name || '—' },
      { key: 'service_category', label: 'Category', accessor: (r) => r.service_category || '—' },
      { key: 'status', label: 'Status', accessor: (r) => r.status || '—' },
      { key: 'due_amount', label: 'Due (INR)', accessor: (r) => Number(r.due_amount || 0) },
      { key: 'created_at', label: 'Created (IST)', accessor: (r) => fmtDate(r.created_at) },
    ],
  },
  {
    id: 'special_jobs',
    category: 'Bookings & Operations',
    title: 'Special Service Jobs',
    description: 'One-time Car Wash, Detailing, and Solar execution jobs.',
    permission: 'ops.work.verify',
    endpoint: '/api/v1/bookings/special-jobs',
    supportsBu: false,
    supportsCity: false,
    supportsDateRange: false,
    rowLimitNote: 'Server-scoped special jobs',
    fetchRows: async () => {
      const res = await restRequest('/api/v1/bookings/special-jobs');
      return Array.isArray(res?.jobs) ? res.jobs : (Array.isArray(res?.records) ? res.records : []);
    },
    columns: [
      { key: 'id', label: 'Job ID', accessor: (r) => String(r.id || '').slice(0, 8) },
      { key: 'customerName', label: 'Customer', accessor: (r) => r.customer_name || r.customerName || '—' },
      { key: 'serviceCategory', label: 'Category', accessor: (r) => r.service_category || r.serviceCategory || '—' },
      { key: 'status', label: 'Status', accessor: (r) => r.status || '—' },
      { key: 'scheduledDate', label: 'Scheduled (IST)', accessor: (r) => fmtDate(r.scheduled_date || r.scheduledDate) },
    ],
  },
  {
    id: 'dcc_daily_reports',
    category: 'DCC Contracts & Jobs',
    title: 'DCC Daily Cleaning Reports',
    description: 'Daily car cleaning execution logs filtered by IST date range.',
    permission: 'ops.work.verify',
    endpoint: '/api/v1/ops/dcc/reports',
    supportsBu: false,
    supportsCity: false,
    supportsDateRange: true,
    rowLimitNote: 'Up to 500 rows per query (server-scoped)',
    fetchRows: async ({ startDate, endDate }) => {
      const sp = new URLSearchParams({ limit: '500' });
      if (startDate) sp.set('startDate', startDate);
      if (endDate) sp.set('endDate', endDate);
      const res = await restRequest(`/api/v1/ops/dcc/reports?${sp.toString()}`);
      return Array.isArray(res?.records) ? res.records : [];
    },
    columns: [
      { key: 'jobDate', label: 'Job Date (IST)', accessor: (r) => fmtDate(r.job_date || r.jobDate) },
      { key: 'customerName', label: 'Customer', accessor: (r) => r.customer_name || r.customerName || '—' },
      { key: 'vehicleNo', label: 'Vehicle', accessor: (r) => r.registration_no || r.vehicle_no || '—' },
      { key: 'staffName', label: 'Cleaner', accessor: (r) => r.staff_name || r.staffName || '—' },
      { key: 'status', label: 'Status', accessor: (r) => r.status || '—' },
    ],
  },
  {
    id: 'dcc_contracts',
    category: 'DCC Contracts & Jobs',
    title: 'DCC Contracts',
    description: 'Active and historical Daily Car Cleaning contracts.',
    permission: 'ops.contracts.read',
    endpoint: '/api/v1/contracts?contractType=dcc',
    supportsBu: false,
    supportsCity: true,
    supportsDateRange: false,
    rowLimitNote: 'Server-scoped DCC contracts',
    fetchRows: async ({ cityId }) => {
      const rows = [];
      let page = 1;
      for (;;) {
        const sp = new URLSearchParams({ contractType: 'dcc', page: String(page), limit: '500' });
        if (cityId) sp.set('cityId', cityId);
        const res = await restRequest(`/api/v1/contracts?${sp.toString()}`);
        const batch = Array.isArray(res?.contracts) ? res.contracts : [];
        rows.push(...batch);
        if (!res?.pagination?.hasMore || batch.length === 0 || page >= 20) break;
        page += 1;
      }
      return rows;
    },
    columns: [
      { key: 'contract_number', label: 'Contract #', accessor: (r) => r.contract_number || r.id?.slice(0, 8) },
      { key: 'customer_name', label: 'Customer', accessor: (r) => r.customer_name || '—' },
      { key: 'status', label: 'Status', accessor: (r) => r.status || '—' },
      { key: 'start_date', label: 'Start (IST)', accessor: (r) => fmtDate(r.start_date) },
      { key: 'end_date', label: 'End (IST)', accessor: (r) => fmtDate(r.end_date) },
    ],
  },
  {
    id: 'solar_contracts',
    category: 'Solar Contracts & Visits',
    title: 'Solar AMC Contracts',
    description: 'Solar half-yearly and annual maintenance contracts.',
    permission: 'ops.contracts.read',
    endpoint: '/api/v1/contracts?contractType=solar_amc',
    supportsBu: false,
    supportsCity: true,
    supportsDateRange: false,
    rowLimitNote: 'Server-scoped Solar AMC contracts',
    fetchRows: async ({ cityId }) => {
      const rows = [];
      let page = 1;
      for (;;) {
        const sp = new URLSearchParams({ contractType: 'solar_amc', page: String(page), limit: '500' });
        if (cityId) sp.set('cityId', cityId);
        const res = await restRequest(`/api/v1/contracts?${sp.toString()}`);
        const batch = Array.isArray(res?.contracts) ? res.contracts : [];
        rows.push(...batch);
        if (!res?.pagination?.hasMore || batch.length === 0 || page >= 20) break;
        page += 1;
      }
      return rows;
    },
    columns: [
      { key: 'contract_number', label: 'Contract #', accessor: (r) => r.contract_number || r.id?.slice(0, 8) },
      { key: 'customer_name', label: 'Customer', accessor: (r) => r.customer_name || '—' },
      { key: 'panel_count_snapshot', label: 'Panels', accessor: (r) => r.panel_count_snapshot ?? '—' },
      { key: 'status', label: 'Status', accessor: (r) => r.status || '—' },
      { key: 'end_date', label: 'End (IST)', accessor: (r) => fmtDate(r.end_date) },
    ],
  },
  {
    id: 'solar_visits',
    category: 'Solar Contracts & Visits',
    title: 'Solar Scheduled Visits',
    description: 'Scheduled Solar AMC inspection and cleaning visits.',
    permission: 'ops.contracts.read',
    endpoint: '/api/v1/contracts/solar/visits',
    supportsBu: false,
    supportsCity: false,
    supportsDateRange: false,
    rowLimitNote: 'Up to 200 visits (server-scoped)',
    fetchRows: async () => {
      const res = await restRequest('/api/v1/contracts/solar/visits');
      return Array.isArray(res?.visits) ? res.visits : [];
    },
    columns: [
      { key: 'contract_number', label: 'Contract #', accessor: (r) => r.contract_number || '—' },
      { key: 'customer_name', label: 'Customer', accessor: (r) => r.customer_name || '—' },
      { key: 'site_label', label: 'Site', accessor: (r) => r.site_label || '—' },
      { key: 'scheduled_date', label: 'Scheduled (IST)', accessor: (r) => fmtDate(r.scheduled_date) },
      { key: 'work_status', label: 'Status', accessor: (r) => r.work_status || '—' },
    ],
  },
  {
    id: 'workforce_attendance',
    category: 'Workforce & Attendance',
    title: 'Staff Attendance Log',
    description: 'Check-in/out punches, geofence compliance, and attendance status.',
    permission: 'workforce.staff.read',
    endpoint: '/api/v1/workforce/attendance',
    supportsBu: true,
    supportsCity: false,
    supportsDateRange: true,
    rowLimitNote: 'Server-scoped attendance records',
    fetchRows: async ({ buId, startDate, endDate }) => {
      const sp = new URLSearchParams();
      if (buId) sp.set('businessUnitId', buId);
      if (startDate) sp.set('startDate', startDate);
      if (endDate) sp.set('endDate', endDate);
      const qs = sp.toString();
      const res = await restRequest(`/api/v1/workforce/attendance${qs ? `?${qs}` : ''}`);
      return Array.isArray(res?.records) ? res.records : [];
    },
    columns: [
      { key: 'attendance_date', label: 'Date (IST)', accessor: (r) => fmtDate(r.attendance_date || r.attendanceDate) },
      { key: 'staff_name', label: 'Staff', accessor: (r) => r.staff_name || r.staffName || '—' },
      { key: 'status', label: 'Status', accessor: (r) => r.status || '—' },
      { key: 'checkin_at', label: 'Check-In (IST)', accessor: (r) => fmtDateTime(r.checkin_at || r.checkinAt) },
      { key: 'checkout_at', label: 'Check-Out (IST)', accessor: (r) => fmtDateTime(r.checkout_at || r.checkoutAt) },
      { key: 'checkin_geofence_status', label: 'Geofence', accessor: (r) => r.checkinGeofenceStatus || r.checkin_geofence_status || '—' },
    ],
  },
  {
    id: 'workforce_staff',
    category: 'Workforce & Attendance',
    title: 'Staff Roster',
    description: 'Active workforce roster, designations, and employment status (non-payroll).',
    permission: 'workforce.staff.read',
    endpoint: '/api/v1/workforce/staff',
    supportsBu: false,
    supportsCity: false,
    supportsDateRange: false,
    rowLimitNote: 'Up to 250 staff profiles (non-payroll)',
    fetchRows: async () => {
      const res = await restRequest('/api/v1/workforce/staff');
      return Array.isArray(res?.staff) ? res.staff : [];
    },
    columns: [
      { key: 'staff_code', label: 'Code', accessor: (r) => r.staff_code || r.staffCode || '—' },
      { key: 'name', label: 'Name', accessor: (r) => r.name || '—' },
      { key: 'designation', label: 'Designation', accessor: (r) => r.designation || r.role || '—' },
      { key: 'employment_status', label: 'Employment', accessor: (r) => r.employment_status || 'active' },
      { key: 'is_active', label: 'Active', accessor: (r) => (r.is_active === false ? 'No' : 'Yes') },
    ],
  },
  {
    id: 'finance_payments',
    category: 'Finance & Receivables',
    title: 'Payments Register',
    description: 'Recorded payments, verification statuses, and payment modes.',
    permission: 'finance.ar.view',
    endpoint: '/api/v1/finance/payments',
    supportsBu: true,
    supportsCity: false,
    supportsDateRange: false,
    rowLimitNote: 'Up to 250 recent payments (BU-scoped)',
    fetchRows: async ({ buId }) => {
      const sp = new URLSearchParams();
      if (buId) sp.set('businessUnitId', buId);
      const qs = sp.toString();
      const res = await restRequest(`/api/v1/finance/payments${qs ? `?${qs}` : ''}`);
      return Array.isArray(res?.payments) ? res.payments : [];
    },
    columns: [
      { key: 'recorded_at', label: 'Recorded (IST)', accessor: (r) => fmtDateTime(r.recorded_at) },
      { key: 'amount', label: 'Amount (INR)', accessor: (r) => Number(r.amount || 0) },
      { key: 'payment_mode', label: 'Mode', accessor: (r) => r.payment_mode || '—' },
      { key: 'verification_status', label: 'Verification', accessor: (r) => r.verification_status || '—' },
      { key: 'reference_number', label: 'Ref #', accessor: (r) => r.reference_no || r.reference_number || '—' },
    ],
  },
  {
    id: 'finance_invoices',
    category: 'Finance & Receivables',
    title: 'GST Invoices & Dues',
    description: 'Issued invoices, due dates, outstanding balances, and derived ageing status.',
    permission: 'finance.ar.view',
    endpoint: '/api/v1/finance/invoices',
    supportsBu: true,
    supportsCity: false,
    supportsDateRange: false,
    rowLimitNote: 'Up to 250 recent invoices (BU-scoped)',
    fetchRows: async ({ buId }) => {
      const sp = new URLSearchParams();
      if (buId) sp.set('businessUnitId', buId);
      const qs = sp.toString();
      const res = await restRequest(`/api/v1/finance/invoices${qs ? `?${qs}` : ''}`);
      return Array.isArray(res?.invoices) ? res.invoices : [];
    },
    columns: [
      { key: 'invoice_number', label: 'Invoice #', accessor: (r) => r.invoice_number || r.id?.slice(0, 8) },
      { key: 'customer_name', label: 'Customer', accessor: (r) => r.customer_name || '—' },
      { key: 'total_amount', label: 'Total (INR)', accessor: (r) => Number(r.total_amount || 0) },
      { key: 'outstanding_balance', label: 'Outstanding (INR)', accessor: (r) => Number(r.outstanding_balance || 0) },
      { key: 'derived_status', label: 'Status', accessor: (r) => r.derived_status || r.status || '—' },
      { key: 'due_date', label: 'Due Date (IST)', accessor: (r) => fmtDate(r.due_date) },
    ],
  },
  {
    id: 'finance_receivables',
    category: 'Finance & Receivables',
    title: 'Receivables Summary',
    description: 'Consolidated outstanding invoice and active booking dues.',
    permission: 'finance.ar.view',
    endpoint: '/api/v1/finance/receivables',
    supportsBu: true,
    supportsCity: false,
    supportsDateRange: false,
    rowLimitNote: 'Branch-scoped receivables summary',
    fetchRows: async ({ buId }) => {
      const sp = new URLSearchParams();
      if (buId) sp.set('businessUnitId', buId);
      const qs = sp.toString();
      const res = await restRequest(`/api/v1/finance/receivables${qs ? `?${qs}` : ''}`);
      return res ? [res] : [];
    },
    columns: [
      { key: 'invoiceOutstandingCount', label: 'Open Invoices', accessor: (r) => Number(r.invoiceOutstandingCount || 0) },
      { key: 'invoiceOutstandingTotal', label: 'Invoice Outstanding', accessor: (r) => formatCurrency(r.invoiceOutstandingTotal || 0) },
      { key: 'bookingDueCount', label: 'Bookings With Dues', accessor: (r) => Number(r.bookingDueCount || 0) },
      { key: 'bookingDueTotal', label: 'Booking Dues', accessor: (r) => formatCurrency(r.bookingDueTotal || 0) },
      { key: 'totalOutstanding', label: 'Total Outstanding', accessor: (r) => formatCurrency(r.totalOutstanding || 0) },
    ],
  },
  {
    id: 'payroll_runs',
    category: 'Payroll (Restricted)',
    title: 'Payroll Runs Summary',
    description: 'Payroll calculation runs & settlement status.',
    permission: 'workforce.payroll.view',
    endpoint: '/api/v1/payroll/runs',
    supportsBu: true,
    supportsCity: false,
    supportsDateRange: false,
    rowLimitNote: 'Restricted to authorized payroll roles',
    fetchRows: async ({ buId }) => {
      const sp = new URLSearchParams();
      if (buId) sp.set('businessUnitId', buId);
      const qs = sp.toString();
      const res = await restRequest(`/api/v1/payroll/runs${qs ? `?${qs}` : ''}`);
      return Array.isArray(res?.runs) ? res.runs : [];
    },
    columns: [
      { key: 'id', label: 'Run ID', accessor: (r) => String(r.id || '').slice(0, 8) },
      { key: 'period_start', label: 'Period Start (IST)', accessor: (r) => fmtDate(r.period_start || r.start_date) },
      { key: 'period_end', label: 'Period End (IST)', accessor: (r) => fmtDate(r.period_end || r.end_date) },
      { key: 'status', label: 'Status', accessor: (r) => r.status || '—' },
      { key: 'total_net_pay', label: 'Total Net Pay (INR)', accessor: (r) => Number(r.total_net_pay || 0) },
    ],
  },
];

export default function ReportsPage() {
  const toast = useToast();
  const { hasPermission } = useAuth();
  const todayIst = formatIstDate();

  const authorizedReports = useMemo(
    () => REPORT_DEFINITIONS.filter((r) => hasPermission(r.permission)),
    [hasPermission]
  );

  const [selectedReportId, setSelectedReportId] = useState(() => authorizedReports[0]?.id || '');
  const [buId, setBuId] = useState('');
  const [cityId, setCityId] = useState('');
  const [startDate, setStartDate] = useState(todayIst);
  const [endDate, setEndDate] = useState(todayIst);
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [exportMeta, setExportMeta] = useState(null);
  const [error, setError] = useState('');
  const [lastFetchedAt, setLastFetchedAt] = useState('');
  const [orgLoaded, setOrgLoaded] = useState(false);
  const [businessUnits, setBusinessUnits] = useState([]);
  const [cities, setCities] = useState([]);

  React.useEffect(() => {
    if (orgLoaded) return;
    setOrgLoaded(true);
    Promise.all([
      restRequest('/api/v1/org/business-units').catch(() => ({ businessUnits: [] })),
      restRequest('/api/v1/org/cities').catch(() => ({ cities: [] })),
    ]).then(([buRes, cityRes]) => {
      setBusinessUnits(Array.isArray(buRes?.businessUnits) ? buRes.businessUnits : []);
      setCities(Array.isArray(cityRes?.cities) ? cityRes.cities : []);
    });
  }, [orgLoaded]);

  const activeReport = useMemo(
    () => authorizedReports.find((r) => r.id === selectedReportId) || authorizedReports[0] || null,
    [authorizedReports, selectedReportId]
  );

  const runReport = async () => {
    if (!activeReport) return;
    setLoading(true);
    setError('');
    try {
      const data = await activeReport.fetchRows({ buId, cityId, startDate, endDate });
      setRows(data);
      setLastFetchedAt(formatIstDateTime(new Date()));
      toast.success(`Loaded ${data.length} row(s) for ${activeReport.title}`);
    } catch (err) {
      setError(err?.message || 'Failed to load report data.');
      setRows([]);
    } finally {
      setLoading(false);
    }
  };

  const exportCsv = async () => {
    if (!activeReport || exporting) return;
    setExporting(true);
    setError('');
    try {
      const headers = { 'Content-Type': 'application/json' };
      const csrf = getCsrfToken();
      if (csrf) headers['X-CSRF-Token'] = csrf;

      const body = {
        reportId: activeReport.id,
        format: 'csv',
        ...(activeReport.supportsBu && buId ? { businessUnitId: buId } : {}),
        ...(activeReport.supportsCity && cityId ? { cityId } : {}),
        ...(activeReport.supportsDateRange && startDate ? { startDate } : {}),
        ...(activeReport.supportsDateRange && endDate ? { endDate } : {}),
      };

      const res = await fetch('/api/v1/reports/export', {
        method: 'POST',
        credentials: 'same-origin',
        headers,
        body: JSON.stringify(body),
      });

      if (!res.ok) {
        let errMsg = `Export failed (${res.status})`;
        try {
          const errJson = await res.json();
          errMsg = errJson?.error?.message || errJson?.error || errMsg;
        } catch { /* ignore */ }
        throw new Error(errMsg);
      }

      const rowCount = Number(res.headers.get('X-Report-Row-Count') || 0);
      const totalMatched = Number(res.headers.get('X-Report-Total-Matched') || rowCount);
      const pagesFetched = Number(res.headers.get('X-Report-Pages-Fetched') || 0);
      const truncated = res.headers.get('X-Report-Truncated') === 'true';
      const maxRows = Number(res.headers.get('X-Report-Max-Rows') || 10000);

      const disposition = res.headers.get('Content-Disposition') || '';
      const fnMatch = disposition.match(/filename="([^"]+)"/i);
      const safeFilename = fnMatch ? fnMatch[1] : buildSafeCsvFilename(activeReport.id, todayIst);

      const csvText = await res.text();
      const blob = new Blob([csvText], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = safeFilename;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      URL.revokeObjectURL(url);

      setExportMeta({ rowCount, totalMatched, pagesFetched, truncated, maxRows, filename: safeFilename });
      if (truncated) {
        toast.info(`Exported ${rowCount} of ${totalMatched} rows (bounded cap ${maxRows} reached).`);
      } else {
        toast.success(`Exported complete CSV (${rowCount} row(s) across ${pagesFetched || 1} page(s)).`);
      }
    } catch (err) {
      const msg = err?.message || 'Failed to export CSV.';
      setError(msg);
      toast.error(msg);
    } finally {
      setExporting(false);
    }
  };

  if (authorizedReports.length === 0) {
    return (
      <Card title="Reports & Exports" subtitle="Permission Required">
        <p className="text-sm text-slate-600">
          Your current role does not have permission to view operational or financial reports.
        </p>
      </Card>
    );
  }

  const tableColumns = (activeReport?.columns || []).map((c) => ({
    key: c.key,
    label: c.label,
    render: (row) => <span className="text-xs text-slate-800">{String(c.accessor(row))}</span>,
  }));

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-end gap-2">
        <Button variant="secondary" icon="play_arrow" onClick={runReport} loading={loading}>
          Preview Report
        </Button>
        <Button variant="primary" icon="download" onClick={exportCsv} loading={exporting} disabled={loading || !activeReport}>
          Export CSV
        </Button>
      </div>

      {/* Report Selector & Scope Filters */}
      <Card padding="p-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
          <Select
            label="Report"
            value={activeReport?.id || ''}
            onChange={(e) => {
              setSelectedReportId(e.target.value);
              setRows([]);
              setExportMeta(null);
              setError('');
            }}
            className="lg:col-span-2"
          >
            {authorizedReports.map((rep) => (
              <option key={rep.id} value={rep.id}>
                {rep.category} — {rep.title}
              </option>
            ))}
          </Select>

          {activeReport?.supportsBu && (
            <Select label="Business Unit" value={buId} onChange={(e) => { setBuId(e.target.value); setCityId(''); }}>
              <option value="">All Authorized BUs</option>
              {businessUnits.map((bu) => (
                <option key={bu.id} value={bu.id}>{bu.name}</option>
              ))}
            </Select>
          )}

          {activeReport?.supportsCity && (
            <Select label="City" value={cityId} onChange={(e) => setCityId(e.target.value)}>
              <option value="">All Authorized Cities</option>
              {cities
                .filter((c) => !buId || String(c.business_unit_id) === String(buId))
                .map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
            </Select>
          )}

          {activeReport?.supportsDateRange && (
            <>
              <DatePicker label="Start Date (IST)" value={startDate} onChange={(v) => setStartDate(v || todayIst)} clearable={false} />
              <DatePicker label="End Date (IST)" value={endDate} onChange={(v) => setEndDate(v || todayIst)} clearable={false} />
            </>
          )}
        </div>

        {activeReport && (
          <div className="mt-3 pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <div className="flex flex-wrap items-center gap-2">
              <StatusBadge label={activeReport.category} tone="info" />
              <span>{activeReport.description}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span>Preview: {activeReport.rowLimitNote} · CSV Export: up to 10,000 rows</span>
              {lastFetchedAt && <span>· Loaded {lastFetchedAt}</span>}
            </div>
          </div>
        )}
        {exportMeta && (
          <div className="mt-2 pt-2 border-t border-slate-100 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
            <span>
              Last export: <strong>{exportMeta.filename}</strong> ({exportMeta.rowCount} of {exportMeta.totalMatched} matched row(s))
            </span>
            {exportMeta.truncated && (
              <StatusBadge label={`Capped at ${exportMeta.maxRows} rows`} tone="warning" />
            )}
          </div>
        )}
      </Card>

      {/* Report Preview Table */}
      <Card padding="p-0">
        <DataTable
          key={activeReport?.id || 'report'}
          columns={tableColumns}
          rows={rows}
          keyField={(_, idx) => String(idx)}
          loading={loading}
          error={error}
          onRetry={runReport}
          emptyTitle="No report rows loaded"
          emptyDescription="Select your filters and click Preview Report to view rows here, or click Export CSV to download."
          ariaLabel={activeReport?.title || 'Report Preview'}
        />
      </Card>
    </div>
  );
}

/**
 * Canonical domain-aware business-language & status registry for CWP Admin UI.
 * Keeps raw enum identifiers, DB table names, and technical diagnostics out of
 * ordinary operational screens while strictly preserving domain distinctions
 * (payment verification != allocation != settlement != job completion).
 */

export const BUSINESS_STATUS_LABELS = Object.freeze({
  active: 'Active',
  inactive: 'Inactive',
  paused: 'Paused',
  draft: 'Draft',
  void_draft: 'Cancelled Draft',
  issued: 'Issued',
  paid: 'Paid',
  partial: 'Partially Paid',
  partially_paid: 'Partially Paid',
  partially_paid_overdue: 'Partially Paid (Overdue)',
  unpaid: 'Unpaid',
  overpaid: 'Overpaid',
  overdue: 'Overdue',
  written_off: 'Written Off',
  cancelled: 'Cancelled',
  expired: 'Expired',
  pending: 'Pending',
  pending_verification: 'Awaiting Verification',
  confirmed: 'Verified',
  verified: 'Verified',
  approved: 'Approved',
  rejected: 'Rejected',
  reversed: 'Reversed',
  calculated: 'Calculated (Review)',
  pending_approval: 'Pending Approval',
  submitted: 'Submitted',
  finalized: 'Finalized',
  settled: 'Paid & Settled',
  open: 'Open',
  partially_used: 'Partially Used',
  exhausted: 'Fully Used',
  refunded: 'Refunded',
  completed: 'Completed',
  in_progress: 'In Progress',
  scheduled: 'Scheduled',
  assigned: 'Assigned',
  unassigned: 'Awaiting Assignment',
  enrolled: 'Accepted',
  auto_generated: 'Pending Cleaning',
  car_not_available: 'Customer Unavailable',
  car_not_present: 'Customer Unavailable',
  customer_skipped: 'Customer Skipped',
  customer_unavailable: 'Customer Unavailable',
  skipped: 'Customer Skipped',
  company_missed: 'Company Missed',
  missed: 'Company Missed',
  legacy_unverified: 'Payment Records Need Review',
  unallocated: 'Not Linked to Invoice',
  resolved: 'Resolved',
  unresolved: 'Requires Attention',
  new: 'New',
  contacted: 'Contacted',
  qualified: 'Qualified',
  quoted: 'Quote Shared',
  followup: 'Follow-up Scheduled',
  follow_up: 'Follow-up Scheduled',
  won: 'Won',
  lost: 'Closed / Lost',
  converted: 'Converted to Customer',
  present: 'Present',
  absent: 'Absent',
  leave: 'On Leave',
  on_leave: 'On Leave',
  weekly_off: 'Weekly Off',
  holiday: 'Holiday',
  training: 'Training',
  half_day: 'Half Day',
  overridden: 'Adjusted',
  retired: 'Retired',
});

/**
 * Domain-specific overrides so distinct operational and accounting concepts
 * never collapse into ambiguous shared labels.
 */
export const DOMAIN_STATUS_META = Object.freeze({
  payment: {
    unpaid: { label: 'Due', tone: 'danger' },
    partial: { label: 'Partially Paid', tone: 'warning' },
    partially_paid: { label: 'Partially Paid', tone: 'warning' },
    paid: { label: 'Paid', tone: 'success' },
    overpaid: { label: 'Overpaid', tone: 'info' },
    pending_verification: { label: 'Awaiting Verification', tone: 'warning' },
    pending: { label: 'Awaiting Verification', tone: 'warning' },
    confirmed: { label: 'Verified', tone: 'success' },
    verified: { label: 'Verified', tone: 'success' },
    rejected: { label: 'Rejected', tone: 'danger' },
    reversed: { label: 'Reversed', tone: 'danger' },
    unallocated: { label: 'Unallocated Credit', tone: 'warning' },
    legacy_unverified: { label: 'Needs Review', tone: 'info' },
  },
  invoice: {
    draft: { label: 'Draft', tone: 'warning' },
    void_draft: { label: 'Cancelled Draft', tone: 'neutral' },
    issued: { label: 'Issued', tone: 'info' },
    paid: { label: 'Paid', tone: 'success' },
    partially_paid: { label: 'Partially Paid', tone: 'warning' },
    partially_paid_overdue: { label: 'Overdue (Partial)', tone: 'danger' },
    overdue: { label: 'Overdue', tone: 'danger' },
    written_off: { label: 'Written Off', tone: 'neutral' },
    cancelled: { label: 'Cancelled', tone: 'neutral' },
  },
  job: {
    scheduled: { label: 'Scheduled', tone: 'info' },
    unassigned: { label: 'Awaiting Assignment', tone: 'warning' },
    assigned: { label: 'Staff Assigned', tone: 'info' },
    enrolled: { label: 'Accepted', tone: 'info' },
    in_progress: { label: 'In Progress', tone: 'info' },
    completed: { label: 'Awaiting Verification', tone: 'warning' },
    verified: { label: 'Verified', tone: 'success' },
    cancelled: { label: 'Cancelled', tone: 'neutral' },
    failed: { label: 'Failed', tone: 'danger' },
  },
  dcc: {
    auto_generated: { label: 'Pending Cleaning', tone: 'warning' },
    completed: { label: 'Completed', tone: 'success' },
    car_not_available: { label: 'Customer Unavailable', tone: 'warning' },
    car_not_present: { label: 'Customer Unavailable', tone: 'warning' },
    customer_unavailable: { label: 'Customer Unavailable', tone: 'warning' },
    customer_skipped: { label: 'Customer Skipped', tone: 'info' },
    skipped: { label: 'Customer Skipped', tone: 'info' },
    missed: { label: 'Company Missed', tone: 'danger' },
    company_missed: { label: 'Company Missed', tone: 'danger' },
    cancelled: { label: 'Cancelled', tone: 'neutral' },
  },
  entitlement: {
    pending: { label: 'Pending', tone: 'warning' },
    active: { label: 'Active', tone: 'success' },
    partially_used: { label: 'Partially Used', tone: 'warning' },
    exhausted: { label: 'Fully Used', tone: 'neutral' },
    expired: { label: 'Expired', tone: 'neutral' },
    suspended: { label: 'Suspended', tone: 'danger' },
    cancelled: { label: 'Cancelled', tone: 'neutral' },
  },
  payroll: {
    draft: { label: 'Draft', tone: 'info' },
    calculated: { label: 'Calculated (Review)', tone: 'warning' },
    pending_approval: { label: 'Pending Approval', tone: 'warning' },
    submitted: { label: 'Submitted', tone: 'warning' },
    approved: { label: 'Approved', tone: 'success' },
    finalized: { label: 'Finalized', tone: 'success' },
    settled: { label: 'Paid & Settled', tone: 'success' },
    rejected: { label: 'Rejected', tone: 'danger' },
    reversed: { label: 'Reversed', tone: 'danger' },
  },
  lead: {
    open: { label: 'New', tone: 'info' },
    new: { label: 'New', tone: 'info' },
    contacted: { label: 'Contacted', tone: 'warning' },
    qualified: { label: 'Qualified', tone: 'info' },
    quoted: { label: 'Quote Shared', tone: 'info' },
    quote_sent: { label: 'Quote Shared', tone: 'info' },
    followup: { label: 'Follow-up Scheduled', tone: 'warning' },
    negotiating: { label: 'Negotiating', tone: 'warning' },
    won: { label: 'Won', tone: 'success' },
    converted: { label: 'Converted', tone: 'success' },
    lost: { label: 'Closed / Lost', tone: 'danger' },
  },
  booking: {
    active: { label: 'Active', tone: 'success' },
    paused: { label: 'Paused', tone: 'warning' },
    completed: { label: 'Completed', tone: 'success' },
    cancelled: { label: 'Cancelled', tone: 'neutral' },
    expired: { label: 'Expired', tone: 'neutral' },
  },
  contract: {
    draft: { label: 'Draft', tone: 'warning' },
    active: { label: 'Active', tone: 'success' },
    visits_due: { label: 'Visits Due', tone: 'warning' },
    suspended: { label: 'Suspended', tone: 'danger' },
    expired: { label: 'Expired', tone: 'neutral' },
    cancelled: { label: 'Cancelled', tone: 'neutral' },
  },
});

export function defaultStatusTone(status) {
  const s = String(status || '').toLowerCase().trim().replace(/[\s-]+/g, '_');
  if (['active', 'completed', 'converted', 'paid', 'verified', 'won', 'installed', 'confirmed', 'approved', 'settled', 'finalized', 'resolved', 'present'].includes(s)) return 'success';
  if (['pending', 'pending_verification', 'contacted', 'followup', 'follow_up', 'draft', 'in_progress', 'paused', 'partially_paid', 'partial', 'partially_used', 'calculated', 'pending_approval', 'submitted', 'auto_generated', 'car_not_available', 'car_not_present', 'customer_unavailable', 'leave', 'on_leave', 'half_day'].includes(s)) return 'warning';
  if (['cancelled', 'void_draft', 'inactive', 'stopped', 'lost', 'retired', 'failed', 'overdue', 'rejected', 'reversed', 'written_off', 'unresolved', 'missed', 'company_missed', 'absent', 'unpaid', 'suspended'].includes(s)) return 'danger';
  if (['new', 'quoted', 'qualified', 'scheduled', 'assigned', 'open', 'issued', 'enrolled', 'active_work', 'customer_skipped', 'skipped', 'training', 'overpaid'].includes(s)) return 'info';
  return 'neutral';
}

export function getDomainStatusMeta(raw, domain = 'generic', fallback = 'Unknown') {
  if (raw === null || raw === undefined || String(raw).trim() === '') {
    return { label: fallback, tone: 'neutral', code: '' };
  }
  const key = String(raw).trim().toLowerCase().replace(/[\s-]+/g, '_');
  const domainMap = domain && DOMAIN_STATUS_META[domain];
  if (domainMap && domainMap[key]) {
    return { ...domainMap[key], code: key };
  }
  return {
    label: formatBusinessStatus(raw, fallback),
    tone: defaultStatusTone(key),
    code: key,
  };
}

export function formatBusinessStatus(raw, fallback = 'Unknown') {
  if (raw === null || raw === undefined || String(raw).trim() === '') return fallback;
  const key = String(raw).trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (BUSINESS_STATUS_LABELS[key]) return BUSINESS_STATUS_LABELS[key];
  return String(raw)
    .trim()
    .replace(/_/g, ' ')
    .replace(/\b\w/g, (m) => m.toUpperCase());
}

export function sanitizeBusinessText(text) {
  if (!text) return '';
  return String(text)
    .replace(/public\.[a-z0-9_]+|v_payments_effective|dcc_daily_jobs|service_jobs|work_occurrences|work_assignments|carry_forward_obligations|route_stops|billing_documents|entitlement_accounts|entitlement_ledger_events/gi, 'service records')
    .replace(/\bPostgreSQL\b|\bpostgres\b|\bSQLSTATE\s*\w+/gi, 'database')
    .replace(/\bD-(?:0[1-9]|1\d|20)\b/gi, 'company policy')
    .replace(/\bOD-ATT-\d+\b/gi, 'attendance policy')
    .replace(/\bentitlement\s+account(?:s)?\b/gi, (m) => (m.endsWith('s') ? 'available services' : 'available service balance'))
    .replace(/\bledger\s+event(?:s)?\b/gi, 'service usage history')
    .replace(/\bwork\s+occurrence(?:s)?\b/gi, (m) => (m.endsWith('s') ? 'service visits' : 'service visit'))
    .replace(/\bprovider\s+transport\s+status\b/gi, 'message delivery status')
    .replace(/\bvoid\s+draft\b/gi, 'cancelled draft invoice')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

export function sanitizeBusinessError(err, fallback = 'Changes could not be saved. Please review and try again.') {
  const raw = typeof err === 'string' ? err : err?.message || '';
  if (!raw) return fallback;
  if (/stack|sql|postgres|relation\s+"|syntax\s+error|column\s+".*"\s+does not exist|ECONN|ETIMEDOUT/i.test(raw)) {
    return fallback;
  }
  return sanitizeBusinessText(raw) || fallback;
}

/**
 * Canonical Billing & Finance document type registry.
 * Shared across Bills, Create Bill, Billing Settings, Credits & Refunds, and Payment Matching.
 */
export const BILLING_DOC_TYPE_META = Object.freeze({
  standard_service_bill: {
    label: 'Service Bill (Non-GST)',
    shortLabel: 'Service Bill',
    category: 'Non-GST',
    description: 'Regular service bill without GST tax.',
  },
  commercial_adjustment_note: {
    label: 'Bill Adjustment Note (Non-GST)',
    shortLabel: 'Adjustment Note',
    category: 'Non-GST',
    description: 'Adjusts an issued regular service bill amount up or down.',
  },
  tax_invoice: {
    label: 'GST Tax Invoice',
    shortLabel: 'GST Tax Invoice',
    category: 'GST',
    description: 'Official tax invoice with GST breakdown (requires our company GSTIN).',
  },
  bill_of_supply: {
    label: 'Bill of Supply (GST-Exempt)',
    shortLabel: 'Bill of Supply',
    category: 'GST',
    description: 'Official bill for GST-exempt or composition sales (requires our company GSTIN).',
  },
  credit_note: {
    label: 'GST Credit Note',
    shortLabel: 'GST Credit Note',
    category: 'GST',
    description: 'Reduces the amount on an issued GST Tax Invoice.',
  },
  debit_note: {
    label: 'GST Debit Note',
    shortLabel: 'GST Debit Note',
    category: 'GST',
    description: 'Adds charges to an issued GST Tax Invoice.',
  },
  payment_receipt: {
    label: 'Payment Receipt',
    shortLabel: 'Payment Receipt',
    category: 'Receipt',
    description: 'Proof of confirmed payment received from the customer.',
  },
  gst_receipt_voucher: {
    label: 'GST Advance Receipt',
    shortLabel: 'GST Advance Receipt',
    category: 'GST',
    description: 'Official receipt for a GST advance payment.',
  },
  gst_refund_voucher: {
    label: 'GST Refund Voucher',
    shortLabel: 'GST Refund Voucher',
    category: 'GST',
    description: 'Official voucher for a refunded GST advance payment.',
  },
});

export function getDocTypeMeta(raw) {
  const key = String(raw || '').trim().toLowerCase();
  if (BILLING_DOC_TYPE_META[key]) return { code: key, ...BILLING_DOC_TYPE_META[key] };
  return {
    code: key,
    label: formatBusinessStatus(raw, 'Document'),
    shortLabel: formatBusinessStatus(raw, 'Document'),
    category: 'Other',
    description: '',
  };
}

export function formatDocTypeLabel(raw, { short = false } = {}) {
  const meta = getDocTypeMeta(raw);
  return short ? meta.shortLabel : meta.label;
}

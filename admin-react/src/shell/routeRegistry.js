import React from 'react';
import { isChunkLoadError } from '../components/ui/ErrorBoundary';

const CHUNK_RELOAD_KEY = 'cwp_admin_chunk_reload_at';

/**
 * Wraps React.lazy with automatic one-shot reload recovery when a deployment
 * replaces hashed JS chunks while an older index.html is open in the browser.
 */
function lazyWithRetry(importer) {
  const LazyComp = React.lazy(async () => {
    try {
      return await importer();
    } catch (err) {
      if (isChunkLoadError(err) && typeof window !== 'undefined') {
        const lastReload = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY) || 0);
        if (Date.now() - lastReload > 30_000) {
          window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()));
          window.location.reload();
          return new Promise(() => {});
        }
      }
      throw err;
    }
  });
  LazyComp.preload = importer;
  return LazyComp;
}

export const DashboardPage = lazyWithRetry(() => import('../modules/DashboardPage'));
export const CommunicationsPage = lazyWithRetry(() => import('../modules/CommunicationsPage'));
export const ReportsPage = lazyWithRetry(() => import('../modules/ReportsPage'));
export const CustomersPage = lazyWithRetry(() => import('../modules/CustomersPage'));
export const LeadsPage = lazyWithRetry(() => import('../modules/LeadsPage'));
export const CataloguePage = lazyWithRetry(() => import('../modules/CataloguePage'));
export const PricingPackagesPage = lazyWithRetry(() => import('../modules/PricingPackagesPage'));
export const SolarWorkspacePage = lazyWithRetry(() => import('../modules/SolarWorkspacePage'));
export const BookingsPage = lazyWithRetry(() => import('../modules/BookingsPage'));
export const RoutesPage = lazyWithRetry(() => import('../modules/RoutesPage'));
export const OperationsPage = lazyWithRetry(() => import('../modules/OperationsPage'));
export const AssetVerificationPage = lazyWithRetry(() => import('../modules/AssetVerificationPage'));
export const ContractsPage = lazyWithRetry(() => import('../modules/ContractsPage'));
export const StaffPage = lazyWithRetry(() => import('../modules/StaffPage'));
export const StaffTrackingPage = lazyWithRetry(() => import('../modules/StaffTrackingPage'));
export const FinancePage = lazyWithRetry(() => import('../modules/FinancePage'));
export const RecordPaymentPage = lazyWithRetry(() => import('../modules/RecordPaymentPage'));
export const PayrollPage = lazyWithRetry(() => import('../modules/PayrollPage'));
export const CwpSettingsPage = lazyWithRetry(() => import('../modules/CwpSettingsPage'));
export const SecuritySettingsPage = lazyWithRetry(() => import('../modules/SecuritySettingsPage'));
export const AiProductIntelligencePage = lazyWithRetry(() => import('../modules/AiProductIntelligencePage'));

const PRELOAD_PATH_ALIASES = {
  '/': '/dashboard',
  '/command-centre': '/dashboard',
  '/analytics': '/reports',
  '/services': '/catalogue',
  '/enquiries': '/leads',
  '/workforce': '/staff',
};

export function preloadRouteModule(pathname) {
  try {
    const raw = String(pathname || '/dashboard').replace(/^\/admin(?=\/|$)/i, '') || '/';
    const resolved = PRELOAD_PATH_ALIASES[raw] || raw;
    const match = ROUTE_REGISTRY.find((r) => resolved === r.path || resolved.startsWith(`${r.path}/`));
    if (match?.component?.preload) {
      match.component.preload().catch(() => {});
    }
  } catch {
    // ignore preload errors
  }
}

/**
 * Reorganized Information Architecture by Business Priority & Operational Proximity:
 *   1. Command Centre — daily operational command & exceptions
 *   2. Customers & Engagement — customer records, everyday customer communications & leads
 *   3. Bookings & Operations — daily bookings, execution & route planning
 *   4. Workforce — staff directory, attendance & dispatch
 *   5. Services & Contracts — active contracts, solar cleaning & service catalogue setup
 *   6. Finance & Reporting — billing, payroll & periodic exports
 *   7. System Administration — advanced security, users & organization setup
 *
 * Every permission declaration MUST match canonical keys in
 * services/orgScopeService.js D17_ROLE_PERMISSIONS.
 */
export const ROUTE_REGISTRY = [
  {
    id: 'dashboard',
    path: '/dashboard',
    group: 'Command Centre',
    title: 'Command Centre',
    subtitle: 'Daily operational overview, exceptions & manager action alerts',
    icon: 'dashboard',
    permission: 'org.read',
    component: DashboardPage,
  },
  {
    id: 'customers',
    path: '/customers',
    group: 'Customers & Engagement',
    title: 'Customers & Assets',
    subtitle: 'Customer profiles, vehicles, solar sites & service locations',
    icon: 'folder_shared',
    permission: 'crm.customers.read',
    component: CustomersPage,
  },
  {
    id: 'communications',
    path: '/communications',
    group: 'Customers & Engagement',
    title: 'Communication Center',
    subtitle: 'Customer conversations, delivery tracking & communication preferences',
    icon: 'notifications_active',
    permission: ['comm.dashboard.read', 'comm.routing.read', 'comm.logs.read', 'comm.inbox.read'],
    component: CommunicationsPage,
  },
  {
    id: 'leads',
    path: '/leads',
    group: 'Customers & Engagement',
    title: 'Leads & Pipeline',
    subtitle: 'Incoming inquiries, follow-ups & customer conversion pipeline',
    icon: 'contact_mail',
    permission: 'crm.leads.read',
    component: LeadsPage,
  },
  {
    id: 'bookings',
    path: '/bookings',
    group: 'Bookings & Operations',
    title: 'Bookings & Calendar',
    subtitle: 'Create bookings, manage customer plans & assign staff',
    icon: 'assignment_turned_in',
    permission: 'ops.bookings.manage',
    component: BookingsPage,
  },
  {
    id: 'asset-verification',
    path: '/asset-verification',
    group: 'Bookings & Operations',
    title: 'Asset Verification',
    subtitle: 'On-site vehicle plate & solar panel count verification queue',
    icon: 'fact_check',
    permission: ['ops.work.verify', 'ops.bookings.manage'],
    component: AssetVerificationPage,
  },
  {
    id: 'operations',
    path: '/operations',
    group: 'Bookings & Operations',
    title: 'Operations & Execution',
    subtitle: 'Daily cleaning status, special jobs & live staff tracking',
    icon: 'directions_car',
    permission: ['ops.work.verify', 'ops.routes.manage'],
    component: OperationsPage,
  },
  {
    id: 'routes',
    path: '/routes',
    group: 'Bookings & Operations',
    title: 'Route Planning',
    subtitle: 'DCC recurring routes, staff assignments & vehicle stop sequencing',
    icon: 'alt_route',
    permission: ['ops.routes.manage', 'ops.work.verify'],
    component: RoutesPage,
  },
  {
    id: 'staff',
    path: '/staff',
    group: 'Workforce',
    title: 'Staff & Workforce',
    subtitle: 'Employee directory, daily attendance, staff schedules, and work dispatch',
    icon: 'badge',
    permission: [
      'workforce.staff.read',
      'staff.manage',
      'ops.attendance.manage',
      'workforce.attendance.verify',
      'workforce.leave.approve',
    ],
    component: StaffPage,
  },
  {
    id: 'tracking',
    path: '/tracking',
    group: 'Workforce',
    title: 'Staff Live Operations',
    subtitle: 'Live staff locations, current jobs, daily routes & stoppages',
    icon: 'pin_drop',
    permission: [
      'workforce.staff.read',
      'ops.work.verify',
      'ops.routes.manage',
      'ops.staff.progress.view',
    ],
    component: StaffTrackingPage,
  },
  {
    id: 'contracts',
    path: '/contracts',
    group: 'Services & Contracts',
    title: 'Contracts & Entitlements',
    subtitle: 'DCC & Solar contract lifecycle, renewals & entitlement ledger',
    icon: 'description',
    permission: 'ops.contracts.read',
    component: ContractsPage,
  },
  {
    id: 'solar',
    path: '/solar',
    group: 'Services & Contracts',
    title: 'Solar Cleaning',
    subtitle: 'Solar services, rate card, AMC plans, quotations, contracts & visits',
    icon: 'solar_power',
    permission: 'ops.bookings.manage',
    component: SolarWorkspacePage,
  },
  {
    id: 'catalogue',
    path: '/catalogue',
    group: 'Services & Contracts',
    title: 'Services & Add-ons',
    subtitle: 'Service definitions, add-ons & city availability',
    icon: 'cleaning_services',
    permission: 'ops.bookings.manage',
    component: CataloguePage,
  },
  {
    id: 'pricing',
    path: '/pricing',
    group: 'Services & Contracts',
    title: 'Pricing & Packages',
    subtitle: 'Service packages, pricing & quote calculator',
    icon: 'inventory_2',
    permission: 'ops.bookings.manage',
    component: PricingPackagesPage,
  },
  {
    id: 'record-payment',
    path: '/record-payment',
    group: 'Finance & Reporting',
    title: 'Record Payment',
    subtitle: 'Fast cashier entry for Cash, UPI, Bank Transfer & Staff Collections',
    icon: 'payments',
    permission: 'finance.payment.record',
    component: RecordPaymentPage,
  },
  {
    id: 'finance',
    path: '/finance',
    group: 'Finance & Reporting',
    title: 'Finance & Billing',
    subtitle: 'Verification queue, payments ledger, bills, documents & reconciliation',
    icon: 'receipt_long',
    permission: [
      'finance.ar.view',
      'finance.payment.record',
      'finance.allocation.reverse',
      'finance.refund.approve',
      'finance.gst.policy.manage',
    ],
    component: FinancePage,
  },
  {
    id: 'payroll',
    path: '/payroll',
    group: 'Finance & Reporting',
    title: 'Monthly Salaries',
    subtitle: 'Prepare, calculate, review, approve, and settle monthly staff salaries',
    icon: 'engineering',
    permission: 'workforce.payroll.view',
    component: PayrollPage,
  },
  {
    id: 'reports',
    path: '/reports',
    group: 'Finance & Reporting',
    title: 'Reports & Exports',
    subtitle: 'Operational, customer, finance & payroll reports with CSV export',
    icon: 'analytics',
    permission: [
      'crm.customers.read',
      'ops.work.verify',
      'ops.contracts.read',
      'workforce.staff.read',
      'finance.ar.view',
      'workforce.payroll.view',
    ],
    component: ReportsPage,
  },
  {
    id: 'ai-intelligence',
    path: '/ai-intelligence',
    group: 'System Administration',
    title: 'AI & Product Intelligence',
    subtitle: 'AI Operations Centre, approvals, ChatGPT connections, capabilities & owner security',
    icon: 'smart_toy',
    permission: 'admin.users.manage',
    component: AiProductIntelligencePage,
  },
  {
    id: 'settings',
    path: '/settings',
    group: 'System Administration',
    title: 'CWP Settings',
    subtitle: 'Business, calendar, staff, billing, catalogue & communication configuration',
    icon: 'settings',
    permission: [
      'admin.users.manage',
      'org.bu.manage',
      'org.city.manage',
      'org.zone.manage',
      'ops.attendance.manage',
      'finance.gst.policy.manage',
      'finance.ar.view',
    ],
    component: CwpSettingsPage,
  },
  {
    id: 'security',
    path: '/security',
    group: 'System Administration',
    title: 'System Administration',
    subtitle: 'Admin security center, trusted devices, active sessions & org settings',
    icon: 'shield',
    permission: ['admin.users.manage', 'org.bu.manage'],
    component: SecuritySettingsPage,
  },
];

export const NAV_GROUPS = [
  'Command Centre',
  'Customers & Engagement',
  'Bookings & Operations',
  'Workforce',
  'Services & Contracts',
  'Finance & Reporting',
  'System Administration',
];

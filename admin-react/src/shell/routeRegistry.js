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
export const ContractsPage = lazyWithRetry(() => import('../modules/ContractsPage'));
export const StaffPage = lazyWithRetry(() => import('../modules/StaffPage'));
export const FinancePage = lazyWithRetry(() => import('../modules/FinancePage'));
export const PayrollPage = lazyWithRetry(() => import('../modules/PayrollPage'));
export const SecuritySettingsPage = lazyWithRetry(() => import('../modules/SecuritySettingsPage'));

const PRELOAD_PATH_ALIASES = {
  '/': '/dashboard',
  '/command-centre': '/dashboard',
  '/analytics': '/reports',
  '/services': '/catalogue',
  '/enquiries': '/leads',
  '/workforce': '/staff',
  '/settings': '/security',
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
 * Approved Information Architecture (SOT §11.2 / Stage 10.1):
 *   1. Command Centre
 *   2. Customers & Assets
 *   3. Sales & Catalogue
 *   4. Bookings & Operations
 *   5. Workforce
 *   6. Finance
 *   7. Security & Settings — authorized administrative roles only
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
    id: 'communications',
    path: '/communications',
    group: 'Command Centre',
    title: 'Communication Center',
    subtitle: 'Parallel routing, delivery logs, templates, consent, inbox & OTP security',
    icon: 'notifications_active',
    permission: ['comm.dashboard.read', 'comm.routing.read', 'comm.logs.read', 'comm.inbox.read'],
    component: CommunicationsPage,
  },
  {
    id: 'reports',
    path: '/reports',
    group: 'Command Centre',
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
    id: 'customers',
    path: '/customers',
    group: 'Customers & Assets',
    title: 'Customers & Assets',
    subtitle: 'Customer profiles, vehicles, solar sites & service locations',
    icon: 'folder_shared',
    permission: 'crm.customers.read',
    component: CustomersPage,
  },
  {
    id: 'leads',
    path: '/leads',
    group: 'Sales & Catalogue',
    title: 'Leads & Pipeline',
    subtitle: 'Incoming inquiries, follow-ups & customer conversion pipeline',
    icon: 'contact_mail',
    permission: 'crm.leads.read',
    component: LeadsPage,
  },
  {
    id: 'catalogue',
    path: '/catalogue',
    group: 'Sales & Catalogue',
    title: 'Services & Add-ons',
    subtitle: 'Service definitions, add-ons & city availability',
    icon: 'cleaning_services',
    permission: 'ops.bookings.manage',
    component: CataloguePage,
  },
  {
    id: 'pricing',
    path: '/pricing',
    group: 'Sales & Catalogue',
    title: 'Pricing & Packages',
    subtitle: 'Service packages, pricing & quote calculator',
    icon: 'inventory_2',
    permission: 'ops.bookings.manage',
    component: PricingPackagesPage,
  },
  {
    id: 'solar',
    path: '/solar',
    group: 'Sales & Catalogue',
    title: 'Solar Cleaning',
    subtitle: 'Solar services, rate card, AMC plans, quotations, contracts & visits',
    icon: 'solar_power',
    permission: 'ops.bookings.manage',
    component: SolarWorkspacePage,
  },
  {
    id: 'contracts',
    path: '/contracts',
    group: 'Sales & Catalogue',
    title: 'Contracts & Entitlements',
    subtitle: 'DCC & Solar contract lifecycle, renewals & entitlement ledger',
    icon: 'description',
    permission: 'ops.contracts.read',
    component: ContractsPage,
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
    id: 'finance',
    path: '/finance',
    group: 'Finance',
    title: 'Finance & Billing',
    subtitle: 'Payments, verification queue, GST invoices, receivables & reconciliation',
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
    group: 'Finance',
    title: 'Payroll',
    subtitle: 'Compensation rules, payroll runs & salary settlement',
    icon: 'engineering',
    permission: 'workforce.payroll.view',
    component: PayrollPage,
  },
  {
    id: 'security',
    path: '/security',
    group: 'Security & Settings',
    title: 'Security & Settings',
    subtitle: 'Admin security center, trusted devices, active sessions & org settings',
    icon: 'shield',
    permission: ['admin.users.manage', 'org.bu.manage'],
    component: SecuritySettingsPage,
  },
];

export const NAV_GROUPS = [
  'Command Centre',
  'Customers & Assets',
  'Sales & Catalogue',
  'Bookings & Operations',
  'Workforce',
  'Finance',
  'Security & Settings',
];

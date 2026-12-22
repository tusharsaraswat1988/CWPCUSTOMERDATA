import React from 'react';

export const DashboardPage = React.lazy(() => import('../modules/DashboardPage'));
export const ReportsPage = React.lazy(() => import('../modules/ReportsPage'));
export const CustomersPage = React.lazy(() => import('../modules/CustomersPage'));
export const LeadsPage = React.lazy(() => import('../modules/LeadsPage'));
export const CataloguePage = React.lazy(() => import('../modules/CataloguePage'));
export const PricingPackagesPage = React.lazy(() => import('../modules/PricingPackagesPage'));
export const BookingsPage = React.lazy(() => import('../modules/BookingsPage'));
export const RoutesPage = React.lazy(() => import('../modules/RoutesPage'));
export const OperationsPage = React.lazy(() => import('../modules/OperationsPage'));
export const ContractsPage = React.lazy(() => import('../modules/ContractsPage'));
export const StaffPage = React.lazy(() => import('../modules/StaffPage'));
export const FinancePage = React.lazy(() => import('../modules/FinancePage'));
export const PayrollPage = React.lazy(() => import('../modules/PayrollPage'));
export const SecuritySettingsPage = React.lazy(() => import('../modules/SecuritySettingsPage'));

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
    subtitle: 'Operational overview, exceptions & manager action alerts (Asia/Kolkata)',
    icon: 'dashboard',
    permission: 'org.read',
    component: DashboardPage,
  },
  {
    id: 'reports',
    path: '/reports',
    group: 'Command Centre',
    title: 'Reports & Exports',
    subtitle: 'Scoped operational, CRM, finance & D-18 payroll reports',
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
    subtitle: 'Customer CRM, vehicles, solar installations & service locations',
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
    subtitle: 'Canonical SEE service definitions, add-ons & compatibility rules',
    icon: 'cleaning_services',
    permission: 'ops.bookings.manage',
    component: CataloguePage,
  },
  {
    id: 'pricing',
    path: '/pricing',
    group: 'Sales & Catalogue',
    title: 'Pricing & Packages',
    subtitle: 'Canonical package definitions, pricing rules & live quote simulator',
    icon: 'inventory_2',
    permission: 'ops.bookings.manage',
    component: PricingPackagesPage,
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
    title: 'Staff & Attendance',
    subtitle: 'Staff roster, designations, shifts & workforce attendance',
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

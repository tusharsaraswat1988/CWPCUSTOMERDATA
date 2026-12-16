import React from 'react';

export const DashboardPage = React.lazy(() => import('../modules/DashboardPage'));
export const CustomersPage = React.lazy(() => import('../modules/CustomersPage'));
export const LeadsPage = React.lazy(() => import('../modules/LeadsPage'));
export const CataloguePage = React.lazy(() => import('../modules/CataloguePage'));
export const PricingPackagesPage = React.lazy(() => import('../modules/PricingPackagesPage'));
export const BookingsPage = React.lazy(() => import('../modules/BookingsPage'));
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
    engine: 'react',
    vanillaTab: 'dashboard',
    permission: 'org.read',
    component: DashboardPage,
  },
  {
    id: 'customers',
    path: '/customers',
    group: 'Customers & Assets',
    title: 'Customers & Assets',
    subtitle: 'Customer CRM, vehicles, solar installations & service locations',
    icon: 'folder_shared',
    engine: 'react',
    vanillaTab: 'records',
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
    engine: 'react',
    vanillaTab: 'leads',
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
    engine: 'react',
    vanillaTab: 'seeServices',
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
    engine: 'react',
    vanillaTab: 'seePackages',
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
    engine: 'react',
    vanillaTab: 'contracts',
    permission: 'ops.contracts.read',
    component: ContractsPage,
    quickLinks: [{ label: 'Open Contracts Suite', tab: 'contracts' }],
  },
  {
    id: 'bookings',
    path: '/bookings',
    group: 'Bookings & Operations',
    title: 'Bookings & Calendar',
    subtitle: 'Create bookings, manage customer plans & assign staff',
    icon: 'assignment_turned_in',
    engine: 'react',
    vanillaTab: 'serviceAssign',
    permission: 'ops.bookings.manage',
    component: BookingsPage,
    quickLinks: [
      { label: 'Bookings & Calendar', tab: 'serviceAssign' },
      { label: 'DCC Schedule Assignments', tab: 'jobAssignment' },
      { label: 'DCC Route Plan', tab: 'sequence' },
    ],
  },
  {
    id: 'operations',
    path: '/operations',
    group: 'Bookings & Operations',
    title: 'Operations & Execution',
    subtitle: 'Daily cleaning status, special jobs & live staff tracking',
    icon: 'directions_car',
    engine: 'react',
    vanillaTab: 'cleanReports',
    permission: ['ops.work.verify', 'ops.routes.manage'],
    component: OperationsPage,
    quickLinks: [
      { label: 'Daily Cleaning Status', tab: 'cleanReports' },
      { label: 'Other Cleaning Status', tab: 'specialJobs' },
      { label: 'Track Staff', tab: 'staffTracking' },
    ],
  },
  {
    id: 'staff',
    path: '/staff',
    group: 'Workforce',
    title: 'Staff & Attendance',
    subtitle: 'Staff roster, designations, shifts & workforce attendance',
    icon: 'badge',
    engine: 'react',
    vanillaTab: 'staff',
    permission: [
      'workforce.staff.read',
      'staff.manage',
      'ops.attendance.manage',
      'workforce.attendance.verify',
      'workforce.leave.approve',
    ],
    component: StaffPage,
    quickLinks: [
      { label: 'Staff Roster', tab: 'staff' },
      { label: 'Workforce & Attendance', tab: 'workforcePayroll' },
    ],
  },
  {
    id: 'finance',
    path: '/finance',
    group: 'Finance',
    title: 'Finance & Billing',
    subtitle: 'Payments, verification queue, GST invoices, receivables & reconciliation',
    icon: 'receipt_long',
    engine: 'react',
    vanillaTab: 'financeSuite',
    permission: [
      'finance.ar.view',
      'finance.payment.record',
      'finance.allocation.reverse',
      'finance.refund.approve',
      'finance.gst.policy.manage',
    ],
    component: FinancePage,
    quickLinks: [
      { label: 'Payments & Credit', tab: 'payments' },
      { label: 'GST Invoices & AR', tab: 'financeSuite' },
    ],
  },
  {
    id: 'payroll',
    path: '/payroll',
    group: 'Finance',
    title: 'Payroll',
    subtitle: 'Compensation rules, payroll runs & salary settlement',
    icon: 'engineering',
    engine: 'react',
    vanillaTab: 'workforcePayroll',
    permission: 'workforce.payroll.view',
    component: PayrollPage,
    quickLinks: [{ label: 'Open Workforce & Payroll', tab: 'workforcePayroll' }],
  },
  {
    id: 'security',
    path: '/security',
    group: 'Security & Settings',
    title: 'Security & Settings',
    subtitle: 'Admin security center, trusted devices, active sessions & org settings',
    icon: 'shield',
    engine: 'react',
    vanillaTab: 'security',
    permission: ['admin.users.manage', 'org.bu.manage'],
    component: SecuritySettingsPage,
    quickLinks: [{ label: 'Security & Devices', tab: 'security' }],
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

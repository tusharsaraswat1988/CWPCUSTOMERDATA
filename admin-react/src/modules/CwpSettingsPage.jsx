import AppBrandingPanel from './AppBrandingPanel';
import ServiceCoveragePanel from './ServiceCoveragePanel';
import React, { Suspense, lazy, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useSearch } from 'wouter';
import { restRequest } from '../lib/apiClient';
import { useAuth } from '../lib/authContext';
import { useTheme } from '../lib/themeContext';
import { AppIcon, Button, Card, Input, LoadingState, Select, StatusBadge, useToast } from '../components/ui';
import { DependencyErrorBanner } from '../components/OperationalStatePanel';

const PayrollPage = lazy(() => import('./PayrollPage'));
const BillingSettingsTab = lazy(() => import('./billing/BillingSettingsTab').then((m) => ({ default: m.BillingSettingsTab })));
const ReceivingAccountsTab = lazy(() => import('./billing/ReceivingAccountsTab').then((m) => ({ default: m.ReceivingAccountsTab })));
const ShiftDefinitionsPanel = lazy(() => import('./ShiftDefinitionsPanel'));
const GeofenceConfigTab = lazy(() => import('./GeofenceConfigTab'));
const CalendarSettingsPanel = lazy(() => import('./CalendarSettingsPanel').then((m) => ({ default: m.CalendarSettingsPanel })));

const SETTINGS_GROUPS = [
 {group:'Application',items:[{id:'branding',label:'App Branding',icon:'image',summary:'Application logos and icons',keywords:'logo icon branding',permission:['admin.users.manage']}]},
  {
    group: 'Organization & People',
    items: [
      {
        id: 'business',
        label: 'Business & Branches',
        icon: 'domain',
        summary: 'Business units, cities, zones & teams',
        keywords: 'business unit branch city zone team org hierarchy',
        permission: ['org.read', 'org.bu.manage', 'org.city.manage', 'org.zone.manage', 'admin.users.manage'],
      },
      {
        id: 'customers',
        label: 'Customer Settings',
        icon: 'folder_shared',
        summary: 'Identity, categories, assets & archive rules',
        keywords: 'customer phone identity duplicate merge archive vehicle solar site',
        permission: ['crm.customers.read', 'org.bu.manage', 'admin.users.manage'],
      },
      {
        id: 'staff',
        label: 'Staff & Workforce',
        icon: 'badge',
        summary: 'Designations, capabilities & KYC standards',
        keywords: 'staff designation supervisor cleaner capability kyc pin privacy',
        permission: ['workforce.staff.read', 'org.bu.manage', 'admin.users.manage'],
      },
      {
        id: 'attendance',
        label: 'Attendance & Shifts',
        icon: 'schedule',
        summary: 'Shift definitions, weekly-off & geofences',
        keywords: 'shift weekly off attendance geofence location grace rounding',
        permission: ['ops.attendance.manage', 'org.bu.manage', 'admin.users.manage'],
      },
      {
        id: 'salary',
        label: 'Salary & Compensation',
        icon: 'payments',
        summary: 'Effective-dated pay rules, fuel & deductions',
        keywords: 'salary compensation payroll deduction advance fuel d-10 incentive',
        permission: ['workforce.payroll.view', 'org.bu.manage', 'admin.users.manage'],
      },
      {
        id: 'training',
        label: 'Training',
        icon: 'school',
        summary: 'Training pay treatments & eligibility',
        keywords: 'training stipend paid unpaid half d-09 onboarding',
        permission: ['workforce.payroll.view', 'workforce.staff.read', 'admin.users.manage'],
      },
    ],
  },
  {
    group: 'Finance & Operations',
    items: [
      {
        id: 'billing',
        label: 'Billing & Invoicing',
        icon: 'receipt_long',
        summary: 'Branding, numbering series & GST profiles',
        keywords: 'billing invoice numbering series fy branding gst supplier tax',
        permission: ['finance.gst.policy.manage', 'finance.ar.view', 'admin.users.manage'],
      },
      {
        id: 'payments',
        label: 'Payments & Accounts',
        icon: 'account_balance',
        summary: 'Cash, bank & UPI receiving accounts',
        keywords: 'payment receiving account bank upi cash default mask',
        permission: ['finance.gst.policy.manage', 'finance.ar.view', 'admin.users.manage'],
      },
      {
        id: 'operations',
        label: 'Booking & Operations',
        icon: 'event_available',
        summary: 'Hours, slot capacity, holidays & auto-verify',
        keywords: 'booking operating hours slot capacity holiday closure auto verify',
        permission: ['ops.bookings.manage', 'org.bu.manage', 'admin.users.manage'],
      },
      {
        id: 'communications',
        label: 'Communications',
        icon: 'notifications_active',
        summary: 'Channels, templates, routing & consent',
        keywords: 'whatsapp sms email template routing consent otp provider',
        permission: ['comm.dashboard.read', 'comm.routing.read', 'comm.logs.read'],
      },
      {
        id: 'catalogue',
        label: 'Services & Packages',
        icon: 'inventory_2',
        summary: 'Canonical catalogue, versions & solar slabs',
        keywords: 'service addon package version publish solar slab dcc amc',
        permission: ['ops.bookings.manage'],
      },
    ],
  },
];

const ALL_ITEMS = SETTINGS_GROUPS.flatMap((g) => g.items);

function SummaryRow({ label, value, tone = 'neutral', hint }) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-2 py-2.5 border-b border-slate-100 last:border-0 text-xs">
      <div className="min-w-0">
        <div className="font-medium text-slate-900">{label}</div>
        {hint ? <div className="text-[11px] text-slate-500 mt-0.5">{hint}</div> : null}
      </div>
      <div className="shrink-0">
        {typeof value === 'string' && tone !== 'plain' ? (
          <StatusBadge label={value} tone={tone} />
        ) : (
          <span className="font-semibold text-slate-800">{value}</span>
        )}
      </div>
    </div>
  );
}

export default function CwpSettingsPage() {
  const { hasPermission, user } = useAuth();
  const { mode: themeMode, systemTheme, setMode: setThemeMode } = useTheme();
  const canSee = item => item.id === "branding" ? user?.isSuperadmin === true : hasPermission(item.permission);
  const queryClient = useQueryClient();
  const toast = useToast();

  const [search, setSearch] = useState('');
  const [businessUnitId, setBusinessUnitId] = useState('all');
  const [autoVerifyDraft, setAutoVerifyDraft] = useState('');

  const visibleItems = useMemo(
    () => ALL_ITEMS.filter(canSee),
    [hasPermission,user]
  );

  const wouterSearch = useSearch();
  const [activeSection, setActiveSection] = useState(() => {
    const raw = new URLSearchParams(wouterSearch || '').get('section') || '';
    if (raw === 'access') return 'business';
    if (raw && ALL_ITEMS.some((i) => i.id === raw)) return raw;
    return 'business';
  });
  useEffect(() => {
    const raw = new URLSearchParams(wouterSearch || '').get('section') || '';
    if (raw === 'access') setActiveSection('business');
    else if (raw && ALL_ITEMS.some((i) => i.id === raw)) setActiveSection(raw);
  }, [wouterSearch]);

  const effectiveSection = useMemo(() => {
    if (visibleItems.some((i) => i.id === activeSection)) return activeSection;
    return visibleItems[0]?.id || '';
  }, [visibleItems, activeSection]);

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    return SETTINGS_GROUPS.map((g) => ({
      ...g,
      items: g.items.filter(
        (item) =>
          canSee(item) &&
          (!q || `${item.label} ${item.summary} ${item.keywords}`.toLowerCase().includes(q))
      ),
    })).filter((g) => g.items.length > 0);
  }, [hasPermission, user?.isSuperadmin, search]);

  const canManageGst = hasPermission('finance.gst.policy.manage');
  const canViewBilling = canManageGst || hasPermission('finance.ar.view');
  const canManageOrg = hasPermission(['org.bu.manage', 'org.city.manage', 'org.zone.manage', 'admin.users.manage']);
  const canManageAttendance = hasPermission(['ops.attendance.manage', 'org.bu.manage', 'admin.users.manage']);
  const canViewPayroll = hasPermission('workforce.payroll.view');
  const canViewSecurity = hasPermission(['admin.users.manage', 'org.bu.manage']);

  const buQuery = useQuery({
    queryKey: ['cwp-settings-business-units'],
    queryFn: () => restRequest('/api/v1/org/business-units'),
    enabled: ['business', 'billing', 'payments'].includes(effectiveSection),
    staleTime: 60_000,
  });
  const orgSummaryQuery = useQuery({
    queryKey: ['cwp-settings-org-summary'],
    queryFn: async () => {
      const [citiesRes, zonesRes, teamsRes] = await Promise.all([
        restRequest('/api/v1/org/cities'),
        restRequest('/api/v1/org/zones'),
        restRequest('/api/v1/org/teams'),
      ]);
      return {
        cities: citiesRes?.cities || [],
        zones: zonesRes?.zones || [],
        teams: teamsRes?.teams || [],
      };
    },
    enabled: effectiveSection === 'business',
    staleTime: 60_000,
  });
  const orgSettingsQuery = useQuery({
    queryKey: ['admin-settings'],
    queryFn: () => restRequest('/api/v1/org/settings'),
    enabled: ['operations', 'customers'].includes(effectiveSection),
    staleTime: 60_000,
  });
  useEffect(() => {
    const h = orgSettingsQuery.data?.settings?.auto_verify_hours;
    if (h !== undefined && h !== null) setAutoVerifyDraft(String(h));
  }, [orgSettingsQuery.data]);

  const saveAutoVerifyMutation = useMutation({
    mutationFn: (hours) =>
      restRequest('/api/v1/org/settings', {
        method: 'PUT',
        body: { auto_verify_hours: Number(hours) },
      }),
    onSuccess: () => {
      toast.success('Auto-verification window updated.');
      queryClient.invalidateQueries({ queryKey: ['admin-settings'] });
    },
    onError: (err) => toast.error(err?.message || 'Failed to update setting.'),
  });

  const payrollPolicyQuery = useQuery({
    queryKey: ['cwp-settings-payroll-policy'],
    queryFn: async () => {
      const [rulesRes, attRes, fuelRes] = await Promise.all([
        restRequest('/api/v1/payroll/compensation-rules'),
        restRequest('/api/v1/payroll/attendance-policy'),
        restRequest('/api/v1/payroll/fuel-claims'),
      ]);
      return {
        rules: rulesRes?.rules || [],
        attendancePolicy: attRes?.policy || {},
        fuelConfigured: Boolean(fuelRes?.d10PolicyConfigured),
        pendingFuelCount: (fuelRes?.claims || []).filter((c) => c.status === 'pending').length,
      };
    },
    enabled: canViewPayroll && ['salary', 'training'].includes(effectiveSection),
    staleTime: 60_000,
  });

  const catalogueSummaryQuery = useQuery({
    queryKey: ['cwp-settings-catalogue-summary'],
    queryFn: async () => {
      const [svcRes, pkgRes] = await Promise.all([
        restRequest('/api/v1/catalogue/services?includeInactive=true'),
        restRequest('/api/v1/catalogue/packages?includeInactive=true'),
      ]);
      return {
        services: svcRes?.services || [],
        packages: pkgRes?.packages || [],
      };
    },
    enabled: effectiveSection === 'catalogue',
    staleTime: 60_000,
  });

  const businessUnits = useMemo(() => buQuery.data?.businessUnits || [], [buQuery.data]);

  const selectSection = (id) => {
    setActiveSection(id);
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      url.searchParams.set('section', id);
      window.history.replaceState({}, '', url.toString());
    }
  };

  if (visibleItems.length === 0) {
    return (
      <Card title="CWP Settings" subtitle="Permission Required">
        <div className="p-4 rounded-xl bg-rose-50 border border-rose-200 text-sm text-rose-900">
          Your current role does not have access to CWP configuration sections.
        </div>
      </Card>
    );
  }

  const rules = payrollPolicyQuery.data?.rules || [];
  const trainingRulesCount = rules.filter((r) => ['fixed_stipend', 'paid'].includes(r.trainingPayMode)).length;
  const activeAttPolicy = payrollPolicyQuery.data?.attendancePolicy || {};
  const activeServicesCount = (catalogueSummaryQuery.data?.services || []).filter((s) => s.is_active !== false).length;
  const activePackagesCount = (catalogueSummaryQuery.data?.packages || []).filter((p) => p.status === 'active' || p.is_active !== false).length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-slate-600">
          One canonical place for reusable business rules. Daily transactions stay in their operational workspaces.
        </p>
        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <div className="flex-1 min-w-[180px] sm:w-60 sm:flex-none">
            <Input
              leadingIcon="search"
              placeholder="Search settings..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              aria-label="Search settings"
            />
          </div>
          {canViewSecurity ? (
            <Link
              href="/security"
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
            >
              <AppIcon name="shield" size={15} />
              Security Center
            </Link>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Categorized Settings Navigation */}
        <div className="lg:hidden min-w-0"><label htmlFor="mobile-settings-section" className="block text-xs font-semibold text-slate-600 mb-1">Settings category</label><select id="mobile-settings-section" value={effectiveSection} onChange={e=>selectSection(e.target.value)} className="w-full min-h-11 rounded-lg border border-slate-300 bg-white px-3 text-sm text-slate-900">{filteredGroups.map(group=><optgroup key={group.group} label={group.group}>{group.items.map(item=><option key={item.id} value={item.id}>{item.label}</option>)}</optgroup>)}</select></div>
        <nav aria-label="Settings categories" className="hidden lg:block lg:col-span-3 space-y-4">
          {filteredGroups.length === 0 ? (
            <div className="rounded-xl border border-slate-200 bg-white p-3 text-xs text-slate-500">
              No settings match &ldquo;{search.trim()}&rdquo;.
            </div>
          ) : (
            filteredGroups.map((group) => (
              <div key={group.group} className="space-y-1">
                <div className="px-2 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                  {group.group}
                </div>
                {group.items.map((item) => {
                  const active = item.id === effectiveSection;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => selectSection(item.id)}
                      className={`w-full text-left flex items-start gap-2.5 rounded-xl border px-3 py-2 transition cursor-pointer ${
                        active
                          ? 'border-[#0E141B] bg-[#0E141B] text-white'
                          : 'border-transparent bg-white text-slate-800 hover:border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      <AppIcon
                        name={item.icon}
                        size={17}
                        className={`mt-0.5 shrink-0 ${active ? 'text-[#05EAF5]' : 'text-slate-500'}`}
                      />
                      <div className="min-w-0">
                        <div className="text-xs font-semibold truncate">{item.label}</div>
                        <div className={`text-[11px] leading-snug ${active ? 'text-slate-300' : 'text-slate-500'}`}>
                          {item.summary}
                        </div>
                      </div>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </nav>

        {/* Focused Active Configuration Pane */}
        <div className="lg:col-span-9 space-y-4 min-w-0">
          {buQuery.isError && ['business', 'billing', 'payments'].includes(effectiveSection) ? (
            <DependencyErrorBanner
              title="Business units could not be loaded"
              message={buQuery.error?.message || 'Unable to load authorized business units.'}
              onRetry={() => buQuery.refetch()}
            />
          ) : null}

          {/* 1. Branding & Appearance */}
          {effectiveSection === 'branding' ? (
            <div className="space-y-4">
              <Card
                title="Portal Appearance"
                subtitle="Choose Light, Dark, or follow your device color preference"
              >
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="text-xs text-slate-600">
                    Current appearance:{' '}
                    <strong className="text-[var(--cwp-ink)]">
                      {themeMode === 'system'
                        ? `Automatic (${systemTheme === 'dark' ? 'Dark' : 'Light'})`
                        : themeMode === 'dark'
                          ? 'Dark'
                          : 'Light'}
                    </strong>
                  </div>
                  <div
                    role="group"
                    aria-label="Admin Portal Appearance"
                    className="inline-flex p-1 rounded-xl border border-[var(--cwp-border)] bg-[var(--cwp-surface-elevated)] gap-1"
                  >
                    {[
                      { id: 'system', label: 'System' },
                      { id: 'light', label: 'Light' },
                      { id: 'dark', label: 'Dark' },
                    ].map((opt) => {
                      const active = themeMode === opt.id;
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          aria-pressed={active}
                          onClick={() => setThemeMode(opt.id)}
                          className={`min-h-[36px] px-3 rounded-lg text-xs font-semibold cursor-pointer transition-colors ${
                            active
                              ? 'bg-[#05EAF5] text-[#0E141B]'
                              : 'text-slate-600 hover:text-[var(--cwp-ink)]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </Card>
              <AppBrandingPanel />
              <ServiceCoveragePanel />
            </div>
          ) : null}
          {effectiveSection === 'business' ? (
            <Card
              title="Business & Branches"
              subtitle="Legal entities, operational cities, zones, and teams"
              actions={
                canManageOrg ? (
                  <Link
                    href="/security?tab=org"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0E141B] px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                  >
                    <AppIcon name="open_in_new" size={14} />
                    Manage Organization
                  </Link>
                ) : null
              }
            >
              {orgSummaryQuery.isError ? (
                <DependencyErrorBanner
                  title="Organization summary unavailable"
                  message={orgSummaryQuery.error?.message || 'Unable to load cities, zones, or teams.'}
                  onRetry={() => orgSummaryQuery.refetch()}
                />
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="text-[11px] text-slate-500">Business Units</div>
                    <div className="text-xl font-bold text-slate-900 mt-0.5 tabular-nums">
                      {buQuery.isLoading ? '—' : businessUnits.filter((b) => b.is_active !== false).length}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="text-[11px] text-slate-500">Cities</div>
                    <div className="text-xl font-bold text-slate-900 mt-0.5 tabular-nums">
                      {orgSummaryQuery.isLoading ? '—' : (orgSummaryQuery.data?.cities || []).length}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="text-[11px] text-slate-500">Zones</div>
                    <div className="text-xl font-bold text-slate-900 mt-0.5 tabular-nums">
                      {orgSummaryQuery.isLoading ? '—' : (orgSummaryQuery.data?.zones || []).length}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="text-[11px] text-slate-500">Teams</div>
                    <div className="text-xl font-bold text-slate-900 mt-0.5 tabular-nums">
                      {orgSummaryQuery.isLoading ? '—' : (orgSummaryQuery.data?.teams || []).length}
                    </div>
                  </div>
                </div>
              )}
              <div className="mt-4 pt-3 border-t border-slate-100 text-xs text-slate-600">
                Structural changes (creating or deactivating business units, cities, zones, and teams) are audit-logged and executed inside the restricted Organization Manager.
              </div>
            </Card>
          ) : null}

          {/* 2. Customer Settings */}
          {effectiveSection === 'customers' ? (
            <Card title="Customer Settings" subtitle="Identity rules, asset types, and archive policies">
              <div className="divide-y divide-slate-100">
                <SummaryRow
                  label="Customer Phone Identity"
                  hint="Permanent normalized 10-digit Indian mobile identity"
                  value="Permanent & Unique"
                  tone="success"
                />
                <SummaryRow
                  label="Duplicate Customer Merge"
                  hint="Retired to preserve customer history"
                  value="Retired (Archive Instead)"
                  tone="neutral"
                />
                <SummaryRow
                  label="Supported Asset Types"
                  hint="Vehicles (car/hatchback/sedan/SUV) and Solar panel installations"
                  value="Vehicles & Solar Sites"
                  tone="info"
                />
                <SummaryRow
                  label="Location & Map Picker"
                  hint="Structured address fields with optional coordinates (migrations 083–084)"
                  value="Enabled"
                  tone="success"
                />
              </div>
            </Card>
          ) : null}

          {/* 3. Staff & Workforce */}
          {effectiveSection === 'staff' ? (
            <Card
              title="Staff & Workforce Policies"
              subtitle="Designations, service capabilities, PIN privacy & payroll isolation"
              actions={
                <Link
                  href="/staff"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0E141B] px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                >
                  Open Staff Directory
                </Link>
              }
            >
              <div className="divide-y divide-slate-100">
                <SummaryRow
                  label="Service Capabilities"
                  hint="Assigned explicitly per staff member (fail-closed if unset)"
                  value="DCC · Car Wash · Solar · Detailing"
                  tone="info"
                />
                <SummaryRow
                  label="Staff PIN Security"
                  hint="Stored hashed with scrypt; plaintext display PIN retired"
                  value="Hashed (scrypt)"
                  tone="success"
                />
                <SummaryRow
                  label="Staff App Payroll Isolation"
                  hint="Field staff never see salary, compensation, or payroll endpoints"
                  value="Enforced Server-Side"
                  tone="success"
                />
                <SummaryRow
                  label="KYC Documents"
                  hint="Aadhaar, PAN, and Driving License restricted to authorized roles"
                  value="Permission-Gated"
                  tone="info"
                />
              </div>
            </Card>
          ) : null}

          {/* 4. Attendance & Shifts */}
          {effectiveSection === 'attendance' ? (
            canManageAttendance ? (
              <div className="space-y-4">
                <Suspense fallback={<LoadingState rows={3} label="Loading shift definitions..." />}><ShiftDefinitionsPanel /></Suspense>
                <Suspense fallback={<LoadingState rows={3} label="Loading geofence rules..." />}><GeofenceConfigTab /></Suspense>
              </div>
            ) : (
              <Card title="Attendance & Shifts" subtitle="Restricted">
                <p className="text-xs text-slate-600">You do not have permission to edit shifts or attendance geofence settings.</p>
              </Card>
            )
          ) : null}

          {/* 5. Salary & Compensation */}
          {effectiveSection === 'salary' ? (
            canViewPayroll ? (
              <Card
                title="Salary & Compensation Policy"
                subtitle="Canonical rules governing monthly salary runs (individual staff assignments live in Staff 360)"
              >
                {payrollPolicyQuery.isError ? (
                  <DependencyErrorBanner
                    title="Compensation policy unavailable"
                    message={payrollPolicyQuery.error?.message || 'Unable to verify active salary policies.'}
                    onRetry={() => payrollPolicyQuery.refetch()}
                  />
                ) : payrollPolicyQuery.isLoading ? (
                  <div className="text-xs text-slate-500">Loading policy configuration...</div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    <SummaryRow
                      label="Active Compensation Rules"
                      hint="Effective-dated fixed monthly, per-job, or hybrid structures"
                      value={`${rules.length} rule(s)`}
                      tone={rules.length > 0 ? 'success' : 'warning'}
                    />
                    <SummaryRow
                      label="Missing Shift Handling"
                      hint="Days without configured shifts fail closed and never auto-deduct"
                      value="Flagged for Review (0.0)"
                      tone="info"
                    />
                    <SummaryRow
                      label="Attendance Policy Configuration"
                      hint="Grace minutes, half-day ratio, rounding, and hourly proration"
                      value={activeAttPolicy.isConfigured ? 'Configured' : 'Pending Owner Setup'}
                      tone={activeAttPolicy.isConfigured ? 'success' : 'warning'}
                    />
                    <SummaryRow
                      label="Fuel Allowance Policy"
                      hint={`${payrollPolicyQuery.data?.pendingFuelCount || 0} claim(s) awaiting review`}
                      value={payrollPolicyQuery.data?.fuelConfigured ? 'Configured' : 'Pending Approval'}
                      tone={payrollPolicyQuery.data?.fuelConfigured ? 'success' : 'warning'}
                    />
                  </div>
                )}
              </Card>
            ) : (
              <Card title="Salary & Compensation" subtitle="Restricted">
                <p className="text-xs text-slate-600">Compensation policy requires payroll viewing permission.</p>
              </Card>
            )
          ) : null}

          {effectiveSection === 'salary' && canViewPayroll ? <Suspense fallback={<LoadingState rows={4} label="Loading compensation policy..." />}><PayrollPage settingsMode /></Suspense> : null}

          {/* 6. Training */}
          {effectiveSection === 'training' ? (
            <Card
              title="Training Pay Policy"
              subtitle="Configurable pay treatments for verified onboarding and training days"
              actions={
                <Link
                  href="/staff?tab=schedule"
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  View Training Events
                </Link>
              }
            >
              {payrollPolicyQuery.isError && canViewPayroll ? (
                <DependencyErrorBanner
                  title="Training pay rules unavailable"
                  message={payrollPolicyQuery.error?.message || 'Unable to verify training pay rules.'}
                  onRetry={() => payrollPolicyQuery.refetch()}
                />
              ) : (
                <div className="divide-y divide-slate-100">
                  <SummaryRow
                    label="Supported Treatments"
                    hint="Applied only when training attendance is marked verified"
                    value="Paid Full · Half · Unpaid · Stipend"
                    tone="info"
                  />
                  <SummaryRow
                    label="Configured Paid/Stipend Rules"
                    hint="Owner-approved policy governs stipends and eligibility"
                    value={canViewPayroll ? `${trainingRulesCount} active` : 'Restricted'}
                    tone={canViewPayroll ? (trainingRulesCount > 0 ? 'success' : 'warning') : 'neutral'}
                  />
                </div>
              )}
            </Card>
          ) : null}

          {/* 7. Billing & Invoicing */}
          {effectiveSection === 'billing' ? (
            canViewBilling ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
                  <div className="flex items-center gap-2 text-xs text-slate-700">
                    <StatusBadge label={canManageGst ? 'Edit Enabled' : 'Read Only'} tone={canManageGst ? 'success' : 'neutral'} dot />
                    <span>Canonical owner for document branding, series, and GST registrations.</span>
                  </div>
                  <div className="w-56">
                    <Select
                      aria-label="Filter by Business Unit"
                      value={businessUnitId}
                      onChange={(e) => setBusinessUnitId(e.target.value)}
                      options={[
                        { value: 'all', label: 'All Authorized BUs' },
                        ...businessUnits.map((bu) => ({ value: bu.id, label: bu.name || bu.code || bu.id })),
                      ]}
                    />
                  </div>
                </div>
                <Suspense fallback={<LoadingState rows={4} label="Loading billing settings..." />}>
                <BillingSettingsTab businessUnitId={businessUnitId} businessUnits={businessUnits} />
                </Suspense>
              </div>
            ) : (
              <Card title="Billing & Invoicing" subtitle="Restricted">
                <p className="text-xs text-slate-600">You do not have permission to view billing settings.</p>
              </Card>
            )
          ) : null}

          {/* 8. Payments & Receiving Accounts */}
          {effectiveSection === 'payments' ? (
            canViewBilling ? (
              <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-white px-3.5 py-2.5">
                  <div className="flex items-center gap-2 text-xs text-slate-700">
                    <StatusBadge label={canManageGst ? 'Edit Enabled' : 'Read Only'} tone={canManageGst ? 'success' : 'neutral'} dot />
                    <span>Canonical owner for cash drawers, bank accounts, and UPI receiving accounts.</span>
                  </div>
                  <div className="w-56">
                    <Select
                      aria-label="Filter by Business Unit"
                      value={businessUnitId}
                      onChange={(e) => setBusinessUnitId(e.target.value)}
                      options={[
                        { value: 'all', label: 'All Authorized BUs' },
                        ...businessUnits.map((bu) => ({ value: bu.id, label: bu.name || bu.code || bu.id })),
                      ]}
                    />
                  </div>
                </div>
                <Suspense fallback={<LoadingState rows={4} label="Loading receiving accounts..." />}>
                <ReceivingAccountsTab
                  businessUnitId={businessUnitId}
                  businessUnits={businessUnits}
                  canManage={canManageGst}
                />
                </Suspense>
              </div>
            ) : (
              <Card title="Payments & Accounts" subtitle="Restricted">
                <p className="text-xs text-slate-600">You do not have permission to manage receiving accounts.</p>
              </Card>
            )
          ) : null}

          {/* 9. Booking & Operations */}
          {effectiveSection === 'operations' ? (
            <div className="space-y-4">
              <Suspense fallback={<LoadingState rows={4} label="Loading calendar settings..." />}><CalendarSettingsPanel /></Suspense>
              <Card
                title="Operational Auto-Verification"
                subtitle="Hours after job completion before eligible items enter auto-review"
              >
                {orgSettingsQuery.isError ? (
                  <DependencyErrorBanner
                    title="Operational settings unavailable"
                    message={orgSettingsQuery.error?.message || 'Unable to load organization settings.'}
                    onRetry={() => orgSettingsQuery.refetch()}
                  />
                ) : (
                  <div className="flex flex-wrap items-end gap-3">
                    <div className="w-48">
                      <Input
                        label="Auto-Verify Window (hours)"
                        type="number"
                        min="1"
                        max="168"
                        value={autoVerifyDraft}
                        onChange={(e) => setAutoVerifyDraft(e.target.value)}
                      />
                    </div>
                    <Button
                      size="sm"
                      variant="primary"
                      loading={saveAutoVerifyMutation.isPending}
                      disabled={!canManageOrg || !autoVerifyDraft || Number(autoVerifyDraft) <= 0}
                      onClick={() => saveAutoVerifyMutation.mutate(autoVerifyDraft)}
                    >
                      Save Window
                    </Button>
                    {!canManageOrg ? (
                      <span className="text-[11px] text-slate-500">Requires org management permission to edit.</span>
                    ) : null}
                  </div>
                )}
              </Card>
            </div>
          ) : null}

          {/* 10. Communications */}
          {effectiveSection === 'communications' ? (
            <Card
              title="Communications Configuration"
              subtitle="Templates, routing rules, consent policies, and channel providers"
              actions={
                <Link
                  href="/communications"
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[#0E141B] px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800"
                >
                  Open Communication Center
                </Link>
              }
            >
              <div className="divide-y divide-slate-100">
                <SummaryRow
                  label="Transactional Delivery"
                  hint="Invoice issued, payment received, and operational notifications honor routing matrix"
                  value="WhatsApp · Email · SMS"
                  tone="info"
                />
                <SummaryRow
                  label="Consent & Opt-Out Isolation"
                  hint="Marketing opt-outs never suppress transactional bills or receipts"
                  value="Protected"
                  tone="success"
                />
                <SummaryRow
                  label="OTP Security Policy"
                  hint="Zero automatic retries on security-critical OTP messages"
                  value="Fail-Closed"
                  tone="success"
                />
              </div>
            </Card>
          ) : null}

          {/* 11. Services & Packages */}
          {effectiveSection === 'catalogue' ? (
            <Card
              title="Services & Packages Governance"
              subtitle="One canonical catalogue with immutable published versions"
              actions={
                <div className="flex items-center gap-2">
                  <Link href="/catalogue" className="inline-flex items-center rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50">
                    Services &amp; Add-ons
                  </Link>
                  <Link href="/pricing" className="inline-flex items-center rounded-lg bg-[#0E141B] px-3 py-1.5 text-xs font-medium text-white hover:bg-slate-800">
                    Pricing &amp; Packages
                  </Link>
                </div>
              }
            >
              {catalogueSummaryQuery.isError ? (
                <DependencyErrorBanner
                  title="Catalogue summary unavailable"
                  message={catalogueSummaryQuery.error?.message || 'Unable to load services or packages.'}
                  onRetry={() => catalogueSummaryQuery.refetch()}
                />
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="text-[11px] text-slate-500">Active Services</div>
                    <div className="text-xl font-bold text-slate-900 mt-0.5 tabular-nums">
                      {catalogueSummaryQuery.isLoading ? '—' : activeServicesCount}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="text-[11px] text-slate-500">Active Packages</div>
                    <div className="text-xl font-bold text-slate-900 mt-0.5 tabular-nums">
                      {catalogueSummaryQuery.isLoading ? '—' : activePackagesCount}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-50 p-3">
                    <div className="text-[11px] text-slate-500">Version Policy</div>
                    <div className="text-sm font-semibold text-emerald-700 mt-1">Published Immutable</div>
                  </div>
                </div>
              )}
              <div className="mt-4 pt-3 border-t border-slate-100 text-xs text-slate-600 flex flex-wrap items-center justify-between gap-2">
                <span>Solar slab rates and AMC plans are governed inside the Solar Rate Card tab.</span>
                <Link href="/pricing" className="font-semibold text-blue-700 hover:underline">
                  Open Solar Price Book →
                </Link>
              </div>
            </Card>
          ) : null}
        </div>
      </div>
    </div>
  );
}
